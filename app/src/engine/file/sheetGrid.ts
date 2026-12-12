// Excel のシート（.xlsx・.xls）から読んだセルを、Frogel のテーブルにする。
// ファイルの形式ごとの読み取り（xlsxReader・xlsReader）は、セルを SheetGrid に入れるだけにし、
// 表の範囲・列名・型の決め方と、テーブルへの書き込みはここにまとめる（どちらの形式でも同じ決まりにする）。
//
// 型は、Excel のセルの種類（数値・文字・真偽値、日付の表示形式の付いた数値）から決める。
// 同じ列に違う種類が混ざっていれば、値を文字にして CSV と同じ決まり（inferType）で決める。
// テーブルへの書き込みは CSV の読み込み（CsvImportSink）に値を文字で渡して行い、
// 型に合わない値・10万字を超える値・桁の多い数の扱いを CSV とそろえる。

import { CURRENCIES, DEFAULT_FORMAT, MAX_CHOICES, type ChoiceOption, type CurrencyCode } from "../../shared/schema";
import type { ImportColumnSpec, ImportFailure } from "../../shared/protocol";
import { CsvImportSink, type ImportRounded } from "../io/csvSinks";
import type { AssumedCurrency } from "../io/importNotices";
import { PREVIEW_ROWS } from "../io/csvLoader";
import type { Table } from "../store/table";
import { inferType, makeOptions } from "../types/infer";
import { isoDatetime, ymdFromDays, MS_PER_DAY, type ParseContext } from "../types/values";
import { defaultColumnName } from "../../shared/i18n";

// ---- セルの種類 ----

export const CELL_EMPTY = 0;
export const CELL_NUMBER = 1;
export const CELL_STRING = 2;
export const CELL_BOOL = 3;
/** 日付の表示形式の付いた数（Excel のシリアル値） */
export const CELL_DATE = 4;
/** 日時の表示形式の付いた数 */
export const CELL_DATETIME = 5;
/** 時刻だけの表示形式の付いた数（Frogel に時刻だけの型はないので、文字の 09:30:00 にする） */
export const CELL_TIME = 6;
export const CELL_ERROR = 7;
export const CELL_JPY = 8;
export const CELL_USD = 9;
export const CELL_EUR = 10;
/** % の表示形式の付いた数（値は 0.1 のまま） */
export const CELL_PERCENT = 11;

const CURRENCY_OF: Partial<Record<number, CurrencyCode>> = { [CELL_JPY]: "JPY", [CELL_USD]: "USD", [CELL_EUR]: "EUR" };

function isNumeric(kind: number): boolean {
  return kind === CELL_NUMBER || kind === CELL_JPY || kind === CELL_USD || kind === CELL_EUR || kind === CELL_PERCENT;
}

// ---- 表示形式 ----

/**
 * 数の表示形式から、セルの種類を決める（CELL_NUMBER・CELL_DATE・CELL_DATETIME・CELL_TIME・通貨）。
 * id は Excel の組み込みの表示形式の番号、code は書式記号（組み込みなら null のこともある）
 */
export function numberKindOfFormat(id: number, code: string | null): number {
  if (code === null || code === "") return BUILTIN_KINDS[id] ?? CELL_NUMBER;
  return numberKindOfCode(code);
}

/** 組み込みの表示形式（日本語版の Excel の日付 27〜36・50〜58 を含む） */
const BUILTIN_KINDS: Record<number, number> = {
  14: CELL_DATE, 15: CELL_DATE, 16: CELL_DATE, 17: CELL_DATE, 22: CELL_DATETIME,
  18: CELL_TIME, 19: CELL_TIME, 20: CELL_TIME, 21: CELL_TIME, 45: CELL_TIME, 46: CELL_TIME, 47: CELL_TIME,
  27: CELL_DATE, 28: CELL_DATE, 29: CELL_DATE, 30: CELL_DATE, 31: CELL_DATE, 32: CELL_TIME, 33: CELL_TIME,
  34: CELL_TIME, 35: CELL_TIME, 36: CELL_DATE,
  50: CELL_DATE, 51: CELL_DATE, 52: CELL_DATE, 53: CELL_DATE, 54: CELL_DATE, 55: CELL_TIME, 56: CELL_TIME,
  57: CELL_DATE, 58: CELL_DATE,
  9: CELL_PERCENT, 10: CELL_PERCENT,
};

export function numberKindOfCode(code: string): number {
  // 正の数の部分（; の前）だけを見る。"…" の中と \ の次の文字は、書式記号ではなくそのまま出す文字
  const section = firstSection(code);
  const literals = (section.match(/"[^"]*"/g) ?? []).join("") + [...section.matchAll(/\\(.)/g)].map((m) => m[1]).join("");
  // [$¥-411] の ¥ は通貨記号。ほかの [] は色・地域・経過時間（[h]）など
  const tags = [...section.matchAll(/\[\$([^\]-]*)/g)].map((m) => m[1]).join("");
  const symbols = section.replace(/"[^"]*"/g, "").replace(/\\./g, "").replace(/[_*]./g, "");
  const elapsed = /\[(h+|m+|s+)\]/i.test(symbols);
  const plain = symbols.replace(/\[[^\]]*\]/g, "").toLowerCase().replace(/general/g, "").replace(/e[+-]/g, "").replace(/am\/pm|a\/p/g, "h");
  const hasDate = /[ydeg]|aaa/.test(plain);
  const hasTime = /[hs]/.test(plain) || elapsed;
  if (hasDate) return hasTime ? CELL_DATETIME : CELL_DATE;
  if (hasTime) return CELL_TIME;
  // m だけの形（mm:ss は時刻、m は月）。数字の記号がなければ日付・時刻とみなす
  if (/m/.test(plain) && !/[0#?]/.test(plain)) return /:/.test(plain) ? CELL_TIME : CELL_DATE;
  if (/%/.test(plain)) return CELL_PERCENT;
  const shown = literals + tags + plain;
  if (/[¥￥円]/.test(shown)) return CELL_JPY;
  if (/€/.test(shown)) return CELL_EUR;
  if (/\$/.test(shown)) return CELL_USD;
  return CELL_NUMBER;
}

function firstSection(code: string): string {
  let quoted = false;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === '"') quoted = !quoted;
    else if (c === "\\") i++;
    else if (c === ";" && !quoted) return code.slice(0, i);
  }
  return code;
}

// ---- セルの入れ物 ----

class GridColumn {
  kinds = new Uint8Array(0);
  values = new Float64Array(0);

  set(row: number, kind: number, value: number): void {
    if (row >= this.kinds.length) {
      const size = Math.max(16, row + 1, this.kinds.length * 2);
      const kinds = new Uint8Array(size);
      kinds.set(this.kinds);
      const values = new Float64Array(size);
      values.set(this.values);
      this.kinds = kinds;
      this.values = values;
    }
    this.kinds[row] = kind;
    this.values[row] = value;
  }

  kind(row: number): number {
    return row < this.kinds.length ? this.kinds[row]! : CELL_EMPTY;
  }
}

/** 表の範囲（0 から数えた行・列。end は含まない）。Excel の「テーブル」があればその範囲 */
export type SheetRegion = {
  name: string;
  rowStart: number;
  rowEnd: number;
  colStart: number;
  colEnd: number;
  /** 見出しの行の数（0 なら列名は「列1」…） */
  headerRows: number;
  /** 表の下の集計の行の数（読まない） */
  totalsRows: number;
};

/** 範囲（0 から数えた行・列。end は含まない） */
export type CellBox = { rowStart: number; rowEnd: number; colStart: number; colEnd: number };

/** 1枚のシートのセル。文字のセルは strings の番号を持つ */
export class SheetGrid {
  readonly columns: GridColumn[] = [];
  rowCount = 0;
  /** 数式のセルの数（計算された値で読む） */
  formulas = 0;
  /** 数式のうち、計算された値がファイルになかったセルの数（空にする） */
  uncalculated = 0;
  /** 結合したセルの範囲 */
  readonly merges: CellBox[] = [];
  /** 入力規則のリスト（選択肢）。列ごとの値の一覧 */
  readonly choiceLists: { box: CellBox; values: string[] }[] = [];
  /** Excel の「テーブル」の範囲。なければ値のある範囲を1つの表にする */
  readonly tables: SheetRegion[] = [];

  constructor(
    readonly name: string,
    readonly strings: string[],
    /** 1904 年基準の日付（Mac の古い Excel） */
    readonly date1904: boolean,
  ) {}

  set(row: number, col: number, kind: number, value: number): void {
    let column = this.columns[col];
    if (!column) {
      while (this.columns.length <= col) this.columns.push(new GridColumn());
      column = this.columns[col]!;
    }
    column.set(row, kind, value);
    if (row >= this.rowCount) this.rowCount = row + 1;
  }

  /** 文字のセル。strings に足して、その番号を持つ */
  setText(row: number, col: number, text: string): void {
    this.strings.push(text);
    this.set(row, col, CELL_STRING, this.strings.length - 1);
  }

  kind(row: number, col: number): number {
    return this.columns[col]?.kind(row) ?? CELL_EMPTY;
  }

  value(row: number, col: number): number {
    return this.columns[col]!.values[row]!;
  }

  /** セルの値を、CSV の読み込みと同じ読み方で読める文字にする（空・エラーは ""） */
  text(row: number, col: number): string {
    const kind = this.kind(row, col);
    if (kind === CELL_EMPTY || kind === CELL_ERROR) return "";
    const v = this.value(row, col);
    switch (kind) {
      case CELL_STRING:
        return this.strings[v] ?? "";
      case CELL_BOOL:
        return v ? "TRUE" : "FALSE";
      case CELL_DATE: {
        const days = serialToDays(v, this.date1904);
        return days === null ? numberText(v) : isoDate(Math.floor(days));
      }
      case CELL_DATETIME: {
        const days = serialToDays(v, this.date1904);
        return days === null ? numberText(v) : isoDatetime(Math.round(days * MS_PER_DAY));
      }
      case CELL_TIME:
        return timeText(v);
      default:
        return numberText(v);
    }
  }

  /** セルの値を、見えている形に近い文字にする（¥1,200・12.5%）。小数の桁は表示形式に合わせず、値の桁をそのまま出す */
  shownText(row: number, col: number): string {
    const kind = this.kind(row, col);
    if (kind === CELL_PERCENT) return `${numberText(this.value(row, col) * 100)}%`;
    const code = CURRENCY_OF[kind];
    return code ? currencyText(this.value(row, col), code) : this.text(row, col);
  }

  /** 値のある範囲を1つの表にする（Excel の「テーブル」がないシート）。値がなければ null */
  usedRegion(): SheetRegion | null {
    let colStart = -1;
    let colEnd = -1;
    let rowStart = Infinity;
    let rowEnd = 0;
    for (let c = 0; c < this.columns.length; c++) {
      const column = this.columns[c]!;
      for (let r = 0; r < column.kinds.length; r++) {
        if (column.kinds[r] === CELL_EMPTY) continue;
        if (colStart < 0) colStart = c;
        colEnd = c + 1;
        if (r < rowStart) rowStart = r;
        if (r + 1 > rowEnd) rowEnd = r + 1;
      }
    }
    if (colStart < 0) return null;
    return { name: this.name, rowStart, rowEnd, colStart, colEnd, headerRows: 1, totalsRows: 0 };
  }

  /** 読む表の範囲：Excel の「テーブル」があればそれぞれ、なければ値のある範囲 */
  regions(): SheetRegion[] {
    if (this.tables.length > 0) return this.tables;
    const used = this.usedRegion();
    return used ? [used] : [];
  }
}

// ---- 値を文字にする ----

/** Excel の 1900 年基準のシリアル値の 0 は 1899-12-30（1900 年を閏年として数えるため、3月より前は1日ずれる） */
const EPOCH_1900 = 25_569;
const EPOCH_1904 = 24_107;

/** Excel のシリアル値を、1970-01-01 からの日数（小数は時刻）にする。表せない値は null */
export function serialToDays(serial: number, date1904: boolean): number | null {
  if (!Number.isFinite(serial) || serial < 0) return null;
  if (date1904) return serial - EPOCH_1904;
  if (serial < 1) return null;
  // 1900-02-29（シリアル値 60）は実在しない日。それより前は1日ずれている
  if (serial < 61) return serial >= 60 ? null : serial - EPOCH_1900 + 1;
  return serial - EPOCH_1900;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function isoDate(days: number): string {
  const [y, m, d] = ymdFromDays(days);
  return `${String(y).padStart(4, "0")}-${pad2(m)}-${pad2(d)}`;
}

function timeText(serial: number): string {
  const total = Math.round((serial - Math.floor(serial)) * MS_PER_DAY) % MS_PER_DAY;
  const seconds = Math.floor(total / 1000);
  const ms = total % 1000;
  return `${pad2(Math.floor(seconds / 3600))}:${pad2(Math.floor(seconds / 60) % 60)}:${pad2(seconds % 60)}${ms === 0 ? "" : `.${String(ms).padStart(3, "0")}`}`;
}

/**
 * 数を、指数を使わない10進数の文字にする。Excel と同じく有効数字15桁で丸める
 * （0.1 + 0.2 の 0.30000000000000004 のような、2進数の誤差を持ち込まないため）
 */
export function numberText(n: number): string {
  if (!Number.isFinite(n)) return "";
  const rounded = Number(n.toPrecision(15));
  const s = String(rounded);
  if (!/e/i.test(s)) return s;
  if (Math.abs(rounded) >= 1) return BigInt(Math.round(rounded)).toString();
  // 小数20桁に収まらないほど小さい数（1e-21 など）は、0 にせず指数の形のまま渡す
  const fixed = rounded.toFixed(20).replace(/\.?0+$/, "");
  return Number(fixed) === rounded ? fixed : s;
}

/** 通貨の値を、記号と桁区切りの付いた文字にする（-¥1,200・$3.50）。小数は丸めず、通貨の桁（ドルは2桁）に足りなければ 0 を足す */
function currencyText(n: number, code: CurrencyCode): string {
  const { symbol, decimals } = CURRENCIES[code];
  const sign = n < 0 ? "-" : "";
  const digits = numberText(Math.abs(n));
  if (digits.includes("e")) return `${sign}${symbol}${digits}`;
  const [whole = "", fraction = ""] = digits.split(".");
  const tail = fraction.padEnd(decimals, "0");
  return `${sign}${symbol}${whole.replace(/\B(?=(\d{3})+$)/g, ",")}${tail === "" ? "" : `.${tail}`}`;
}

// ---- テーブルにする ----

export type GridTableResult = {
  table: Table;
  failures: ImportFailure[];
  rounded: ImportRounded[];
  tooLong: ImportRounded[];
  /** 年のない日付（12/5）があるため、テキストのまま読んだ列の名前 */
  yearless?: string[];
  /** 通貨が1つに決まらない記号（¥・$）から、円・米ドルとして読んだ列 */
  assumedCurrency?: AssumedCurrency[];
  /** 通貨のない数が混ざっていたため、通貨を外して数値の列にした列 */
  droppedCurrency?: string[];
  /** 違う通貨や % が混ざっていたため、見えている形のままテキストの列にした列 */
  mixedUnits?: string[];
  /** エラー値（#N/A など）のほかに値がなく、空の行として読み飛ばした行の数 */
  errorRows: number;
};

/**
 * シートの範囲をテーブルにする。型はセルの種類から決め、決めた型で読めない値のある列はテキストの列にして読み直す
 * （値を消さないため。CSV と同じ）。failures はその列（読み直す前に型に合わなかった値）
 */
export function regionToTable(
  grid: SheetGrid,
  region: SheetRegion,
  options: { id: string; ctx: ParseContext; truncateLongText?: boolean },
): GridTableResult {
  const { specs, yearless, assumedCurrency, droppedCurrency, mixedUnits, shownColumns } = decideSpecs(grid, region, options.ctx);
  let result: GridTableResult = { ...fill(grid, region, specs, shownColumns, options), yearless, assumedCurrency, droppedCurrency, mixedUnits };
  if (result.failures.length > 0) {
    const failed = new Set(result.failures.map((f) => f.columnName));
    const names = columnNames(grid, region);
    const retry = specs.map((spec, i) => (failed.has(names[i]!) ? ({ type: "text" } as ImportColumnSpec) : spec));
    const again = fill(grid, region, retry, shownColumns, options);
    result = {
      ...again,
      failures: result.failures,
      yearless,
      assumedCurrency: assumedCurrency.filter((a) => !failed.has(a.name)),
      droppedCurrency: droppedCurrency.filter((name) => !failed.has(name)),
      mixedUnits,
    };
  }
  return result;
}

function dataRows(region: SheetRegion): { start: number; end: number } {
  return { start: region.rowStart + region.headerRows, end: Math.max(region.rowStart + region.headerRows, region.rowEnd - region.totalsRows) };
}

function columnNames(grid: SheetGrid, region: SheetRegion): string[] {
  const names: string[] = [];
  for (let c = region.colStart; c < region.colEnd; c++) {
    names.push(region.headerRows > 0 ? grid.text(region.rowStart, c).replace(/\s+/g, " ").trim() : "");
  }
  // 空欄と重複は、CSV と同じく CsvImportSink が直す（列3・金額 (2)）。比べるために同じ直し方をする
  const used = new Set<string>();
  return names.map((name, i) => {
    const base = name === "" ? defaultColumnName(i + 1) : name;
    let candidate = base;
    for (let n = 2; used.has(candidate); n++) candidate = `${base} (${n})`;
    used.add(candidate);
    return candidate;
  });
}

/** 列ごとの型。セルの種類がそろっていればそれに、混ざっていれば値の文字から（CSV と同じ） */
function decideSpecs(
  grid: SheetGrid,
  region: SheetRegion,
  ctx: ParseContext,
): { specs: ImportColumnSpec[]; yearless: string[]; assumedCurrency: AssumedCurrency[]; droppedCurrency: string[]; mixedUnits: string[]; shownColumns: string[] } {
  const { start, end } = dataRows(region);
  const specs: ImportColumnSpec[] = [];
  const yearless: string[] = [];
  const assumedCurrency: AssumedCurrency[] = [];
  const droppedCurrency: string[] = [];
  const mixedUnits: string[] = [];
  const shownColumns: string[] = [];
  const names = columnNames(grid, region);
  for (let c = region.colStart; c < region.colEnd; c++) {
    const counts = new Uint32Array(16);
    let filled = 0;
    for (let r = start; r < end; r++) {
      const kind = grid.kind(r, c);
      if (kind === CELL_EMPTY || kind === CELL_ERROR) continue;
      if (kind === CELL_STRING && grid.text(r, c).trim() === "") continue;
      counts[kind]!++;
      filled++;
    }
    const all = (...kinds: number[]) => kinds.reduce((n, k) => n + counts[k]!, 0) === filled;
    let spec: ImportColumnSpec | null = null;
    if (filled === 0) spec = { type: "text" };
    else if (all(CELL_BOOL)) spec = { type: "boolean" };
    else if (all(CELL_PERCENT)) spec = { type: "number", format: { ...DEFAULT_FORMAT, percent: true } };
    else if (all(CELL_NUMBER, CELL_JPY, CELL_USD, CELL_EUR, CELL_PERCENT)) {
      const currencies = [CELL_JPY, CELL_USD, CELL_EUR].filter((k) => counts[k]! > 0);
      if (counts[CELL_PERCENT]! > 0 || currencies.length > 1) {
        // % とほかの数、円とドルのように単位の違う値は、見えている形のままテキストにする（CSV と同じ。0.125 や ¥0 に変えない）
        spec = { type: "text" };
        mixedUnits.push(names[c - region.colStart]!);
        shownColumns.push(names[c - region.colStart]!);
      } else if (currencies.length === 1 && counts[CELL_NUMBER] === 0) {
        spec = { type: "currency", format: { ...DEFAULT_FORMAT, currency: CURRENCY_OF[currencies[0]!]! } };
      } else {
        spec = { type: "number" };
        // 通貨と通貨のない数が混ざっていたら、数として読み、通貨を外したことを知らせる（黙って落とさない）
        if (currencies.length > 0) droppedCurrency.push(names[c - region.colStart]!);
      }
    } else if (all(CELL_DATE)) spec = { type: "date" };
    else if (all(CELL_DATE, CELL_DATETIME)) spec = { type: "datetime" };
    else if (all(CELL_STRING)) {
      const list = choiceListFor(grid, region, c);
      if (list) spec = { type: "choice", options: list };
    }
    if (!spec) {
      // 混ざっている（または文字だけの）列：先頭から PREVIEW_ROWS 個の値の文字で決める。
      // 「未定」と混ざった 12.5% が 0.125 にならないよう、見えている形の文字を使う
      shownColumns.push(names[c - region.colStart]!);
      const samples: string[] = [];
      for (let r = start; r < end && samples.length < PREVIEW_ROWS; r++) {
        const kind = grid.kind(r, c);
        if (kind === CELL_EMPTY || kind === CELL_ERROR) continue;
        const text = grid.shownText(r, c);
        if (text.trim() !== "") samples.push(text);
      }
      const inferred = inferType(samples, ctx);
      spec = { type: inferred.type, format: inferred.format, options: inferred.options };
      if (inferred.yearless) yearless.push(names[c - region.colStart]!);
      if (inferred.assumedCurrency) assumedCurrency.push({ name: names[c - region.colStart]!, currency: inferred.format.currency });
    }
    specs.push(spec);
  }
  return { specs, yearless, assumedCurrency, droppedCurrency, mixedUnits, shownColumns };
}

/** 入力規則のリストが、この列の表の行にかかっていればその選択肢 */
function choiceListFor(grid: SheetGrid, region: SheetRegion, col: number): ChoiceOption[] | null {
  const { start, end } = dataRows(region);
  for (const list of grid.choiceLists) {
    const b = list.box;
    if (col < b.colStart || col >= b.colEnd || b.rowEnd <= start || b.rowStart >= end) continue;
    const labels = [...new Set(list.values.map((v) => v.trim()).filter((v) => v !== ""))].slice(0, MAX_CHOICES);
    if (labels.length > 0) return makeOptions(labels);
  }
  return null;
}

function fill(
  grid: SheetGrid,
  region: SheetRegion,
  specs: readonly ImportColumnSpec[],
  /** 見えている形の文字（shownText）で読む列の名前 */
  shownColumns: readonly string[],
  options: { id: string; ctx: ParseContext; truncateLongText?: boolean },
): GridTableResult {
  const sink = new CsvImportSink(specs, options.ctx, options.truncateLongText, true);
  const names = columnNames(grid, region);
  const shown = names.map((name) => shownColumns.includes(name));
  const width = region.colEnd - region.colStart;
  names.forEach((name, i) => sink.field(i, name, 0, name.length));
  sink.endRow(width, false);
  const { start, end } = dataRows(region);
  let errorRows = 0;
  for (let r = start; r < end; r++) {
    let blank = true;
    for (let i = 0; i < width; i++) {
      const text = shown[i] ? grid.shownText(r, region.colStart + i) : grid.text(r, region.colStart + i);
      if (text !== "") blank = false;
      sink.field(i, text, 0, text.length);
    }
    sink.endRow(width, blank);
    if (blank && hasError(grid, region, r)) errorRows++;
  }
  return { ...sink.finish(options.id, region.name), errorRows };
}

function hasError(grid: SheetGrid, region: SheetRegion, row: number): boolean {
  for (let c = region.colStart; c < region.colEnd; c++) if (grid.kind(row, c) === CELL_ERROR) return true;
  return false;
}

/** 範囲の中にかかる、結合したセルの数 */
export function mergesIn(grid: SheetGrid, region: SheetRegion): number {
  return grid.merges.filter(
    (m) => m.rowStart < region.rowEnd && m.rowEnd > region.rowStart && m.colStart < region.colEnd && m.colEnd > region.colStart,
  ).length;
}

/** 範囲の中の、エラー値（#DIV/0! など）のセルの数 */
export function errorsIn(grid: SheetGrid, region: SheetRegion): number {
  let n = 0;
  for (let c = region.colStart; c < region.colEnd; c++) {
    const column = grid.columns[c];
    if (!column) continue;
    const end = Math.min(region.rowEnd, column.kinds.length);
    for (let r = region.rowStart; r < end; r++) if (column.kinds[r] === CELL_ERROR) n++;
  }
  return n;
}

// ---- セルの番地 ----

/** "AB12" を 0 から数えた [行, 列] にする。読めなければ null */
export function parseCellRef(ref: string): [number, number] | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(ref.trim());
  if (!m) return null;
  return [Number(m[2]) - 1, columnIndex(m[1]!)];
}

/** "AB" を 0 から数えた列の番号にする */
export function columnIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** "A1:C10" や "B2"（1つのセル）を範囲にする。列だけ（"B:B"）も読む。読めなければ null */
export function parseRange(ref: string): CellBox | null {
  const [a, b = a] = ref.trim().split(":");
  const whole = /^\$?([A-Za-z]{1,3})$/;
  if (whole.test(a!) && whole.test(b!)) {
    return { rowStart: 0, rowEnd: 1_048_576, colStart: columnIndex(whole.exec(a!)![1]!), colEnd: columnIndex(whole.exec(b!)![1]!) + 1 };
  }
  const p = parseCellRef(a!);
  const q = parseCellRef(b!);
  if (!p || !q) return null;
  return {
    rowStart: Math.min(p[0], q[0]),
    rowEnd: Math.max(p[0], q[0]) + 1,
    colStart: Math.min(p[1], q[1]),
    colEnd: Math.max(p[1], q[1]) + 1,
  };
}
