// 専用ファイル（.ishk）の書き出しと読み込み。
//
// 中身は ZIP。行は表示順に並べ直して書く（消した行の跡は残さない）。
//   manifest.json                 形式のバージョンと、テーブル・列の定義（人が読めるテキスト）
//   columns/<テーブル>/<列>.bin    値。型付き配列をそのまま（リトルエンディアン）。テキストの辞書列は辞書の番号（Uint32）
//   columns/<テーブル>/<列>.null   空値のビット配列（1 = 空値。行 r は r/8 バイト目の r%8 ビット目）
//   columns/<テーブル>/<列>.dict   テキストの辞書列の値の一覧（JSON の文字列の配列）
//   columns/<テーブル>/<列>.strings テキストの値をそのまま持つ列の値（JSON の文字列の配列）
// ブックの定数は値が1つずつなので、manifest.json の constants に値ごと書く（ないブックでは書かない）

import {
  CHOICE_COLORS,
  COLUMN_TYPES,
  CURRENCIES,
  isKnownDatePattern,
  isKnownDatetimePattern,
  upgradeFormat,
  DEFAULT_FORMAT,
  MAX_CHOICES,
  MAX_COLUMNS,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  SUMMARY_KINDS,
  type ColumnFormat,
  type ColumnMeta,
  type ChoiceOption,
  type SummaryKind,
} from "../../shared/schema";
import { TextColumn, TypedColumn, createColumn, storageFor, type Column, type Storage } from "../store/column";
import { Table } from "../store/table";
import type { Workbook } from "../workbook";
import { CONSTANT_TYPES, type ConstantType } from "../../shared/protocol";
import { makeConstant, MAX_CONSTANT_MEMO, type BookConstant } from "../store/constant";
import { ZipError, ZipReader, writeZip, type ZipEntryInput, type ZipProgress } from "./zip";

export const FILE_FORMAT = "inoshika";
export const FILE_VERSION = 1;
export const FILE_EXTENSION = ".ishk";
export const MANIFEST_NAME = "manifest.json";

/** 列の値の持ち方。計算列（formula）は値を書かず、開いたときに計算する */
export type ColumnEncoding = Exclude<Storage, "text"> | "dict" | "strings" | "formula";

export type FileColumn = ColumnMeta & { encoding: ColumnEncoding };

export type FileTable = {
  id: string;
  name: string;
  rowCount: number;
  frozenColumns: number;
  /** 縞模様（オンのときだけ書く） */
  rowStripes?: boolean;
  columnStripes?: boolean;
  /** 前の版で書いていた「集計行を出すか」。集計行はいつも出すようになったので、読み飛ばす（2026-12-09） */
  summaryRow?: boolean;
  /** 読み取り専用（オンのときだけ書く） */
  readOnly?: boolean;
  nextColumnId: number;
  columns: FileColumn[];
};

/** 定数。value は型の値（テキストは文字、真偽値は 1・0、日付は日数、日時は秒数）。空なら null */
export type FileConstant = { id: string; name: string; type: ConstantType; format: ColumnFormat; memo?: string; value: number | string | null };

export type FileManifest = {
  format: typeof FILE_FORMAT;
  version: number;
  byteOrder: "little";
  tables: FileTable[];
  /** ブックの定数（ないときは書かない） */
  constants?: FileConstant[];
};

/** ファイルが読めない理由（そのまま画面に出す） */
export class FileFormatError extends Error {}

const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
const MAX_TABLES = 1000;

const path = (t: string, c: string, ext: string) => `columns/${t}/${c}.${ext}`;

const encoder = new TextEncoder();
const json = (value: unknown) => encoder.encode(JSON.stringify(value));

function nullBitmap(table: Table, data: Column): Uint8Array {
  const bits = new Uint8Array((table.rowCount + 7) >>> 3);
  for (let r = 0; r < table.rowCount; r++) if (data.isNull(table.slot(r))) bits[r >>> 3]! |= 1 << (r & 7);
  return bits;
}

/** 1列を、表示順に並べた値として書き出す */
function encodeColumn(table: Table, meta: ColumnMeta, data: Column, out: ZipEntryInput[]): ColumnEncoding {
  // 計算列は式だけを書く（値は開いたときに計算する。値と式が食い違わず、ファイルも小さい）
  if (meta.formula !== undefined) return "formula";
  const n = table.rowCount;
  out.push({ name: path(table.id, meta.id, "null"), data: nullBitmap(table, data) });
  if (data instanceof TypedColumn) {
    const values = TypedColumn.allocate(data.storage, n);
    const source = data.values;
    for (let r = 0; r < n; r++) values[r] = data.isNull(table.slot(r)) ? 0 : source[table.slot(r)]!;
    out.push({ name: path(table.id, meta.id, "bin"), data: new Uint8Array(values.buffer) });
    return data.storage;
  }
  const text = data as TextColumn;
  if (text.encoding === "plain") {
    const strings = new Array<string>(n);
    for (let r = 0; r < n; r++) strings[r] = text.isNull(table.slot(r)) ? "" : text.get(table.slot(r));
    out.push({ name: path(table.id, meta.id, "strings"), data: json(strings) });
    return "strings";
  }
  // 辞書：使っている値だけを、出てくる順に番号を振り直して書く（消した値をファイルに残さない）
  const dict = text.dictionary();
  const remap = new Int32Array(dict.length).fill(-1);
  const used: string[] = [];
  const codes = new Uint32Array(n);
  for (let r = 0; r < n; r++) {
    const slot = table.slot(r);
    if (text.isNull(slot)) continue;
    const old = text.code(slot);
    let code = remap[old]!;
    if (code < 0) {
      code = used.length;
      remap[old] = code;
      used.push(dict[old]!);
    }
    codes[r] = code;
  }
  if (used.length === 0) used.push("");
  out.push({ name: path(table.id, meta.id, "dict"), data: json(used) });
  out.push({ name: path(table.id, meta.id, "bin"), data: new Uint8Array(codes.buffer) });
  return "dict";
}

/** ワークブックを .ishk の中身（ZIP）にする */
export async function writeIshk(
  wb: Pick<Workbook, "tables"> & { constants?: readonly BookConstant[] },
  options: { now?: Date; onProgress?: ZipProgress } = {},
): Promise<Blob> {
  if (!LITTLE_ENDIAN) throw new FileFormatError("この環境ではファイルに保存できません（バイトの並びが違います）");
  const data: ZipEntryInput[] = [];
  const tables: FileTable[] = wb.tables.map((t) => ({
    id: t.id,
    name: t.name,
    rowCount: t.rowCount,
    frozenColumns: t.frozenColumns,
    ...(t.rowStripes && { rowStripes: true }),
    ...(t.columnStripes && { columnStripes: true }),
    ...(t.readOnly && { readOnly: true }),
    nextColumnId: t.nextColumnId,
    columns: t.columns.map(({ meta, data: column }) => ({ ...meta, encoding: encodeColumn(t, meta, column, data) })),
  }));
  const constants: FileConstant[] = (wb.constants ?? []).map((c) => ({
    id: c.meta.id,
    name: c.meta.name,
    type: c.meta.type as ConstantType,
    format: c.meta.format,
    ...(c.memo !== "" && { memo: c.memo }),
    value: c.data.isNull(0) ? null : c.data.get(0),
  }));
  const manifest: FileManifest = { format: FILE_FORMAT, version: FILE_VERSION, byteOrder: "little", tables, ...(constants.length > 0 && { constants }) };
  // manifest を先頭に置く（ZIP を開いたときに最初に見える）
  return writeZip([{ name: MANIFEST_NAME, data: encoder.encode(JSON.stringify(manifest, null, 2)) }, ...data], options);
}

// ---- 読み込み ----

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

function checkFormat(raw: unknown, where: string): ColumnFormat {
  const f = isObject(raw) ? raw : {};
  const format: ColumnFormat = { ...DEFAULT_FORMAT };
  if ("decimals" in f) {
    if (f.decimals !== null && !isInt(f.decimals, 0, 10)) throw new FileFormatError(`${where}の小数の桁数が正しくありません`);
    format.decimals = f.decimals as number | null;
  }
  if ("thousands" in f) {
    if (typeof f.thousands !== "boolean") throw new FileFormatError(`${where}の桁区切りの設定が正しくありません`);
    format.thousands = f.thousands;
  }
  if ("percent" in f) {
    if (typeof f.percent !== "boolean") throw new FileFormatError(`${where}の % の表示の設定が正しくありません`);
    if (f.percent) format.percent = true;
  }
  if ("bar" in f) {
    if (typeof f.bar !== "boolean") throw new FileFormatError(`${where}のバーの設定が正しくありません`);
    if (f.bar) format.bar = true;
  }
  if ("currency" in f) {
    if (typeof f.currency !== "string" || !(f.currency in CURRENCIES)) throw new FileFormatError(`${where}の通貨が正しくありません`);
    format.currency = f.currency as ColumnFormat["currency"];
  }
  if ("datePattern" in f) {
    if (!isKnownDatePattern(f.datePattern)) {
      throw new FileFormatError(`${where}の日付の形式が正しくありません`);
    }
    format.datePattern = f.datePattern as ColumnFormat["datePattern"];
  }
  if ("datetimePattern" in f) {
    if (!isKnownDatetimePattern(f.datetimePattern)) {
      throw new FileFormatError(`${where}の日時の形式が正しくありません`);
    }
    format.datetimePattern = f.datetimePattern as NonNullable<ColumnFormat["datetimePattern"]>;
  }
  return upgradeFormat(format);
}

function checkOptions(raw: unknown, where: string): ChoiceOption[] {
  if (!Array.isArray(raw) || raw.length > MAX_CHOICES) throw new FileFormatError(`${where}の選択肢が正しくありません`);
  const ids = new Set<number>();
  const labels = new Set<string>();
  return raw.map((o) => {
    if (!isObject(o) || !isInt(o.id, 1, 0xffff) || ids.has(o.id)) throw new FileFormatError(`${where}の選択肢の番号が正しくありません`);
    if (typeof o.label !== "string" || o.label.trim() === "" || labels.has(o.label)) {
      throw new FileFormatError(`${where}の選択肢の名前が空か、重なっています`);
    }
    if (typeof o.color !== "string" || !(o.color in CHOICE_COLORS)) throw new FileFormatError(`${where}の選択肢の色が正しくありません`);
    ids.add(o.id);
    labels.add(o.label);
    return { id: o.id, label: o.label, color: o.color as ChoiceOption["color"] };
  });
}

function checkColumn(raw: unknown, tableName: string, index: number): FileColumn {
  const where = `テーブル「${tableName}」の${index + 1}列目`;
  if (!isObject(raw)) throw new FileFormatError(`${where}の定義が正しくありません`);
  if (typeof raw.id !== "string" || !ID_PATTERN.test(raw.id)) throw new FileFormatError(`${where}の ID が正しくありません`);
  if (typeof raw.name !== "string" || raw.name.trim() === "") throw new FileFormatError(`${where}の列名が空です`);
  const named = `テーブル「${tableName}」の列「${raw.name}」`;
  if (!COLUMN_TYPES.includes(raw.type as ColumnMeta["type"])) throw new FileFormatError(`${named}の型が正しくありません`);
  const type = raw.type as ColumnMeta["type"];
  const storage = storageFor(type);
  const encoding = raw.encoding as ColumnEncoding;
  if (raw.formula !== undefined && (typeof raw.formula !== "string" || raw.formula.trim() === "" || raw.formula.length > 10_000)) {
    throw new FileFormatError(`${named}の数式が正しくありません`);
  }
  const encodingOk =
    raw.formula !== undefined
      ? encoding === "formula" && type !== "choice"
      : storage === "text"
        ? encoding === "dict" || encoding === "strings"
        : encoding === storage;
  if (!encodingOk) throw new FileFormatError(`${named}の値の持ち方が型と合いません`);
  if (typeof raw.width !== "number" || !Number.isFinite(raw.width)) throw new FileFormatError(`${named}の列幅が正しくありません`);
  if (raw.hideRepeats !== undefined && typeof raw.hideRepeats !== "boolean") throw new FileFormatError(`${named}の設定が正しくありません`);
  if (raw.autoType !== undefined && typeof raw.autoType !== "boolean") throw new FileFormatError(`${named}の設定が正しくありません`);
  if (raw.summary !== undefined && !SUMMARY_KINDS.includes(raw.summary as SummaryKind)) throw new FileFormatError(`${named}の集計が正しくありません`);
  if (
    raw.summaryFormula !== undefined &&
    (typeof raw.summaryFormula !== "string" || raw.summaryFormula.trim() === "" || raw.summaryFormula.length > 10_000 || raw.summary !== undefined)
  ) {
    throw new FileFormatError(`${named}の集計の式が正しくありません`);
  }
  const meta: FileColumn = {
    id: raw.id,
    name: raw.name,
    type,
    format: checkFormat(raw.format, named),
    options: type === "choice" ? checkOptions(raw.options, named) : [],
    width: Math.round(Math.max(MIN_COLUMN_WIDTH, Math.min(MAX_COLUMN_WIDTH, raw.width))),
    encoding,
  };
  if (raw.autoType === true) meta.autoType = true;
  if (raw.hideRepeats === true) meta.hideRepeats = true;
  if (typeof raw.formula === "string") meta.formula = raw.formula;
  if (raw.summary !== undefined) meta.summary = raw.summary as SummaryKind;
  if (typeof raw.summaryFormula === "string") meta.summaryFormula = raw.summaryFormula;
  return meta;
}

function checkManifest(raw: unknown): FileManifest {
  if (!isObject(raw) || raw.format !== FILE_FORMAT) throw new FileFormatError("INOSHIKA のファイルではありません");
  if (typeof raw.version !== "number") throw new FileFormatError("ファイルの形式のバージョンが書かれていません");
  if (raw.version > FILE_VERSION) {
    throw new FileFormatError("新しいバージョンの INOSHIKA で保存されたファイルです。INOSHIKA を新しくしてから開いてください");
  }
  if (raw.version !== FILE_VERSION) throw new FileFormatError(`この形式のバージョン（${raw.version}）は読めません`);
  if (raw.byteOrder !== "little") throw new FileFormatError("値のバイトの並びが読めない形式です");
  if (!Array.isArray(raw.tables) || raw.tables.length > MAX_TABLES) throw new FileFormatError("テーブルの一覧が正しくありません");
  const tableIds = new Set<string>();
  const tableNames = new Set<string>();
  const tables = raw.tables.map((t, i): FileTable => {
    if (!isObject(t)) throw new FileFormatError(`${i + 1}つ目のテーブルの定義が正しくありません`);
    if (typeof t.id !== "string" || !ID_PATTERN.test(t.id) || tableIds.has(t.id)) {
      throw new FileFormatError(`${i + 1}つ目のテーブルの ID が正しくないか、重なっています`);
    }
    if (typeof t.name !== "string" || t.name.trim() === "" || tableNames.has(t.name)) {
      throw new FileFormatError(`${i + 1}つ目のテーブルの名前が空か、重なっています`);
    }
    const name = t.name;
    if (!isInt(t.rowCount, 0, 0xffffffff)) throw new FileFormatError(`テーブル「${name}」の行数が正しくありません`);
    if (!Array.isArray(t.columns) || t.columns.length === 0 || t.columns.length > MAX_COLUMNS) {
      throw new FileFormatError(`テーブル「${name}」の列の数が正しくありません（1〜${MAX_COLUMNS}列）`);
    }
    const columns = t.columns.map((c, j) => checkColumn(c, name, j));
    const ids = new Set(columns.map((c) => c.id));
    const names = new Set(columns.map((c) => c.name));
    if (ids.size !== columns.length) throw new FileFormatError(`テーブル「${name}」に同じ ID の列があります`);
    if (names.size !== columns.length) throw new FileFormatError(`テーブル「${name}」に同じ名前の列があります`);
    tableIds.add(t.id);
    tableNames.add(name);
    return {
      id: t.id,
      name,
      rowCount: t.rowCount,
      frozenColumns: isInt(t.frozenColumns, 0, columns.length) ? t.frozenColumns : 0,
      ...(t.rowStripes === true && { rowStripes: true }),
      ...(t.columnStripes === true && { columnStripes: true }),
      ...(t.readOnly === true && { readOnly: true }),
      nextColumnId: isInt(t.nextColumnId, 1, 0x7fffffff) ? t.nextColumnId : columns.length + 1,
      columns,
    };
  });
  const constants = raw.constants === undefined ? [] : checkConstants(raw.constants);
  return { format: FILE_FORMAT, version: FILE_VERSION, byteOrder: "little", tables, ...(constants.length > 0 && { constants }) };
}

function checkConstants(raw: unknown): FileConstant[] {
  if (!Array.isArray(raw) || raw.length > MAX_COLUMNS) throw new FileFormatError("定数の一覧が正しくありません");
  const ids = new Set<string>();
  const names = new Set<string>();
  return raw.map((c, i): FileConstant => {
    const where = `${i + 1}つ目の定数`;
    if (!isObject(c)) throw new FileFormatError(`${where}の定義が正しくありません`);
    if (typeof c.id !== "string" || !ID_PATTERN.test(c.id) || ids.has(c.id)) throw new FileFormatError(`${where}の ID が正しくないか、重なっています`);
    if (typeof c.name !== "string" || c.name.trim() === "" || names.has(c.name)) throw new FileFormatError(`${where}の名前が空か、重なっています`);
    const named = `定数「${c.name}」`;
    if (!CONSTANT_TYPES.includes(c.type as ConstantType)) throw new FileFormatError(`${named}の型が正しくありません`);
    const type = c.type as ConstantType;
    if (c.memo !== undefined && (typeof c.memo !== "string" || c.memo.length > MAX_CONSTANT_MEMO)) throw new FileFormatError(`${named}のメモが正しくありません`);
    const value = c.value;
    const valueOk =
      value === null ||
      (type === "text" ? typeof value === "string" && value !== "" : typeof value === "number" && Number.isFinite(value) && (type !== "boolean" || value === 0 || value === 1));
    if (!valueOk) throw new FileFormatError(`${named}の値が型と合いません`);
    ids.add(c.id);
    names.add(c.name);
    return { id: c.id, name: c.name, type, format: checkFormat(c.format, named), ...(typeof c.memo === "string" && c.memo !== "" && { memo: c.memo }), value: value as number | string | null };
  });
}

/** ファイルの定数を、ブックの定数にする */
export function constantsFromFile(file: readonly FileConstant[]): BookConstant[] {
  return file.map((c) => {
    const constant = makeConstant(c.id, c.name, c.type, c.format, c.memo ?? "");
    constant.data.set(0, c.value);
    return constant;
  });
}

const BYTES: Record<Exclude<Storage, "text">, number> = { f64: 8, i32: 4, u8: 1, u16: 2 };

function typedView(storage: Exclude<Storage, "text">, bytes: Uint8Array) {
  const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;
  switch (storage) {
    case "f64":
      return new Float64Array(buffer);
    case "i32":
      return new Int32Array(buffer);
    case "u8":
      return new Uint8Array(buffer);
    case "u16":
      return new Uint16Array(buffer);
  }
}

function parseStrings(bytes: Uint8Array, where: string): string[] {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new FileFormatError(`${where}の値が読めません`);
  }
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) throw new FileFormatError(`${where}の値が文字列の並びになっていません`);
  return value as string[];
}

/** 1列を読む。値が型の決まりに合うかも確かめる（手で直したファイルなどで、壊れた値を入れないため） */
async function readColumn(zip: ZipReader, t: FileTable, meta: FileColumn): Promise<Column> {
  const where = `テーブル「${t.name}」の列「${meta.name}」`;
  const n = t.rowCount;
  // 計算列は空の列にしておき、開いたあとに計算する
  if (meta.encoding === "formula") {
    const data = createColumn(meta.type);
    data.ensureLength(n);
    return data;
  }
  const read = async (ext: string) => {
    const name = path(t.id, meta.id, ext);
    if (!zip.has(name)) throw new FileFormatError(`${where}のデータ（${name}）がありません`);
    return zip.read(name);
  };
  const nulls = await read("null");
  if (nulls.length !== (n + 7) >>> 3) throw new FileFormatError(`${where}の空値のデータの大きさが合いません`);
  const isNull = (r: number) => (nulls[r >>> 3]! & (1 << (r & 7))) !== 0;
  const data = createColumn(meta.type);

  if (data instanceof TypedColumn) {
    const storage = meta.encoding as Exclude<Storage, "text">;
    const bytes = await read("bin");
    if (bytes.length !== n * BYTES[storage]) throw new FileFormatError(`${where}の値のデータの大きさが合いません`);
    const values = typedView(storage, bytes);
    if (meta.type === "number" || meta.type === "currency") {
      for (let r = 0; r < n; r++) if (!isNull(r) && !Number.isFinite(values[r]!)) throw new FileFormatError(`${where}に数として読めない値があります`);
    } else if (meta.type === "boolean") {
      for (let r = 0; r < n; r++) if (!isNull(r) && values[r]! > 1) throw new FileFormatError(`${where}に真偽値でない値があります`);
    } else if (meta.type === "choice") {
      const ids = new Set(meta.options.map((o) => o.id));
      for (let r = 0; r < n; r++) if (!isNull(r) && !ids.has(values[r]!)) throw new FileFormatError(`${where}に選択肢にない値があります`);
    }
    data.loadValues(0, values);
  } else {
    const text = data as TextColumn;
    if (meta.encoding === "strings") {
      const strings = parseStrings(await read("strings"), where);
      if (strings.length !== n) throw new FileFormatError(`${where}の値の数が行数と合いません`);
      text.loadPlain(0, strings);
    } else {
      const dict = parseStrings(await read("dict"), where);
      if (dict.length === 0) dict.push("");
      const bytes = await read("bin");
      if (bytes.length !== n * 4) throw new FileFormatError(`${where}の値のデータの大きさが合いません`);
      const codes = typedView("i32", bytes);
      const u = new Uint32Array(codes.buffer);
      for (let r = 0; r < n; r++) if (u[r]! >= dict.length) throw new FileFormatError(`${where}の値の番号が辞書にありません`);
      text.loadDictionary(dict);
      text.loadCodes(0, u);
    }
  }
  data.loadNullBytes(0, nulls);
  data.ensureLength(n);
  return data;
}

/** .ishk を読み、ワークブックの中身をそれで置き換える */
/** onProgress には、読み終えた列の数と列の数を渡す */
export async function readIshkInto(wb: Workbook, file: Blob, onProgress?: ZipProgress): Promise<void> {
  if (!LITTLE_ENDIAN) throw new FileFormatError("この環境ではファイルを開けません（バイトの並びが違います）");
  let zip: ZipReader;
  try {
    zip = await ZipReader.open(file);
  } catch (e) {
    throw new FileFormatError(e instanceof ZipError ? `INOSHIKA のファイルとして読めません（${e.message}）` : "ファイルを読めませんでした");
  }
  if (!zip.has(MANIFEST_NAME)) throw new FileFormatError("INOSHIKA のファイルではありません（manifest.json がありません）");
  try {
    let raw: unknown;
    try {
      raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await zip.read(MANIFEST_NAME)));
    } catch (e) {
      if (e instanceof ZipError) throw e;
      throw new FileFormatError("manifest.json が JSON として読めません");
    }
    const manifest = checkManifest(raw);
    const tables: Table[] = [];
    const columnCount = manifest.tables.reduce((n, t) => n + t.columns.length, 0);
    let columnsRead = 0;
    for (const t of manifest.tables) {
      const table = new Table(t.id, t.name);
      table.frozenColumns = t.frozenColumns;
      table.rowStripes = t.rowStripes === true;
      table.columnStripes = t.columnStripes === true;
      table.readOnly = t.readOnly === true;
      table.nextColumnId = t.nextColumnId;
      for (const meta of t.columns) {
        const { encoding: _, ...columnMeta } = meta;
        table.columns.push({ meta: columnMeta, data: await readColumn(zip, t, meta) });
        onProgress?.(++columnsRead, columnCount);
      }
      table.resetOrder(t.rowCount);
      tables.push(table);
    }
    wb.tables = tables;
    wb.nextTableId = tables.reduce((n, t) => Math.max(n, Number(/^t(\d+)$/.exec(t.id)?.[1] ?? 0) + 1), 1);
    wb.constants = constantsFromFile(manifest.constants ?? []);
    wb.nextConstantId = wb.constants.reduce((n, c) => Math.max(n, Number(/^k(\d+)$/.exec(c.meta.id)?.[1] ?? 0) + 1), 1);
    wb.history.clear();
  } catch (e) {
    if (e instanceof ZipError) throw new FileFormatError(`ファイルが壊れています（${e.message}）`);
    throw e;
  }
}
