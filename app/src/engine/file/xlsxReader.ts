// Excel 形式（.xlsx・.xlsm）を読み、シートごとの SheetGrid にする。
// xlsx は ZIP に XML を入れたもの。ZIP は自作の ZipReader、XML は自作の XmlScanner で読む（ライブラリは使わない）。
// シートの XML は大きい（100万行で数百MB）ので、1つの文字列にまとめず、ほどきながら少しずつ読む。
// 読むのは値だけ（数式は計算された値、セルの色・罫線・グラフ・マクロは読まない）。

import { ZipReader } from "./zip";
import { XmlScanner, attr, decodeExcelEscapes, type XmlHandler } from "./xml";
import {
  CELL_BOOL,
  CELL_ERROR,
  CELL_NUMBER,
  CELL_STRING,
  SheetGrid,
  numberKindOfFormat,
  parseCellRef,
  parseRange,
  type CellBox,
} from "./sheetGrid";
import { msg } from "../../shared/i18n";

export class SpreadsheetError extends Error {}

export type SheetProgress = (done: number, total: number) => void;

/** 読んだシート（見えているシートだけ。隠したシートは選択肢の一覧のためにだけ読む） */
/** Excel の本文のフォント（「標準」スタイルのフォント）。family・charset はファイルにあれば */
export type ExcelFont = { name: string; size: number; family?: number; charset?: number };

/** font：本文のフォント。読めなければ null */
export type ReadSheets = { sheets: SheetGrid[]; hiddenSheets: number; font: ExcelFont | null };

type SheetEntry = { name: string; path: string; hidden: boolean };

const REL_OFFICE_DOCUMENT = /\/officeDocument$/;
const REL_WORKSHEET = /\/worksheet$/;
const REL_SHARED_STRINGS = /\/sharedStrings$/;
const REL_STYLES = /\/styles$/;
const REL_TABLE = /\/table$/;

export async function readXlsx(blob: Blob, onProgress?: SheetProgress): Promise<ReadSheets> {
  const zip = await ZipReader.open(blob);
  const readText = async (path: string): Promise<string | null> =>
    zip.has(path) ? new TextDecoder("utf-8").decode(await zip.read(path)) : null;

  // 本体（ふつうは xl/workbook.xml）
  const rootRels = parseRels((await readText("_rels/.rels")) ?? "", "");
  const workbookPath = rootRels.find((r) => REL_OFFICE_DOCUMENT.test(r.type))?.target ?? "xl/workbook.xml";
  const workbookXml = await readText(workbookPath);
  if (workbookXml === null) {
    if (zip.has("xl/workbook.bin")) throw new SpreadsheetError(msg.io.xlsb);
    throw new SpreadsheetError(msg.io.notWorkbook);
  }
  const base = dirOf(workbookPath);
  const rels = parseRels((await readText(relsPathOf(workbookPath))) ?? "", base);
  const relById = new Map(rels.map((r) => [r.id, r]));

  let date1904 = false;
  const entries: SheetEntry[] = [];
  scanAll(workbookXml, {
    open(name, attrs) {
      if (name === "workbookPr") {
        const v = attr(attrs, "date1904");
        date1904 = v === "1" || v === "true";
      } else if (name === "sheet") {
        const rel = relById.get(attr(attrs, "id") ?? "");
        // グラフだけのシート（chartsheet）などは読まない
        if (!rel || !REL_WORKSHEET.test(rel.type)) return;
        const state = attr(attrs, "state");
        entries.push({ name: decodeExcelEscapes(attr(attrs, "name") ?? ""), path: rel.target, hidden: state === "hidden" || state === "veryHidden" });
      }
    },
    close() {},
    text() {},
  });

  const sharedPath = rels.find((r) => REL_SHARED_STRINGS.test(r.type))?.target;
  const stylesPath = rels.find((r) => REL_STYLES.test(r.type))?.target;
  const strings = sharedPath && zip.has(sharedPath) ? await readSharedStrings(zip, sharedPath) : [];
  const { kinds: xfKinds, font } = stylesPath ? readStyles((await readText(stylesPath)) ?? "") : { kinds: [], font: null };

  // 進み具合は、シートの圧縮した大きさで数える
  const visible = entries.filter((e) => !e.hidden);
  const total = visible.reduce((n, e) => n + zip.compressedSize(e.path), 0);
  let done = 0;
  const progress = (bytes: number) => {
    done += bytes;
    onProgress?.(done, total);
  };

  const cache = new Map<string, SheetGrid>();
  const loadSheet = async (entry: SheetEntry, report: boolean): Promise<SheetGrid> => {
    const cached = cache.get(entry.path);
    if (cached) return cached;
    const grid = new SheetGrid(entry.name, strings, date1904);
    const listRefs: { box: CellBox; formula: string }[] = [];
    const tableIds: string[] = [];
    await scanStream(zip, entry.path, new SheetHandler(grid, xfKinds, listRefs, tableIds), report ? progress : undefined);
    cache.set(entry.path, grid);
    // Excel の「テーブル」
    const sheetRels = parseRels((await readText(relsPathOf(entry.path))) ?? "", dirOf(entry.path));
    for (const id of tableIds) {
      const rel = sheetRels.find((r) => r.id === id && REL_TABLE.test(r.type));
      const xml = rel ? await readText(rel.target) : null;
      if (xml) readTable(grid, xml);
    }
    if (grid.tables.length === 1) grid.tables[0]!.name = grid.name;
    // 入力規則のリスト（選択肢）。ほかのシートを指していれば、そのシートを読んで値を集める
    for (const { box, formula } of listRefs) {
      const values = await listValues(formula, entry, entries, loadSheet);
      if (values) grid.choiceLists.push({ box, values });
    }
    return grid;
  };

  const sheets: SheetGrid[] = [];
  for (const entry of visible) sheets.push(await loadSheet(entry, true));
  onProgress?.(total, total);
  return { sheets, hiddenSheets: entries.length - visible.length, font };
}

// ---- 関係（.rels） ----

type Rel = { id: string; type: string; target: string };

function parseRels(xml: string, base: string): Rel[] {
  const rels: Rel[] = [];
  scanAll(xml, {
    open(name, attrs) {
      if (name !== "Relationship" || attr(attrs, "TargetMode") === "External") return;
      const target = attr(attrs, "Target") ?? "";
      rels.push({ id: attr(attrs, "Id") ?? "", type: attr(attrs, "Type") ?? "", target: resolvePath(base, target) });
    },
    close() {},
    text() {},
  });
  return rels;
}

function dirOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash + 1);
}

function relsPathOf(path: string): string {
  const dir = dirOf(path);
  return `${dir}_rels/${path.slice(dir.length)}.rels`;
}

/** 関係の Target（相対か、/ から始まる絶対）を ZIP の中の名前にする */
function resolvePath(base: string, target: string): string {
  const parts = (target.startsWith("/") ? target.slice(1) : base + target).split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "..") out.pop();
    else if (p !== "." && p !== "") out.push(p);
  }
  return out.join("/");
}

// ---- XML を読む ----

function scanAll(xml: string, handler: XmlHandler): void {
  const scanner = new XmlScanner(handler);
  scanner.push(xml);
  scanner.end();
}

async function scanStream(zip: ZipReader, path: string, handler: XmlHandler, onCompressed?: (bytes: number) => void): Promise<void> {
  const scanner = new XmlScanner(handler);
  const stream = (await zip.stream(path, onCompressed)).pipeThrough(new TextDecoderStream() as unknown as TransformStream<Uint8Array, string>);
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    scanner.push(value);
  }
  scanner.end();
}

// ---- 共有の文字（sharedStrings.xml） ----

async function readSharedStrings(zip: ZipReader, path: string): Promise<string[]> {
  const list: string[] = [];
  let current = "";
  let inT = false;
  // ふりがな（<rPh>）の文字は読まない
  let inPhonetic = 0;
  await scanStream(zip, path, {
    open(name) {
      if (name === "si") current = "";
      else if (name === "t") inT = inPhonetic === 0;
      else if (name === "rPh") inPhonetic++;
    },
    close(name) {
      if (name === "si") list.push(decodeExcelEscapes(current));
      else if (name === "t") inT = false;
      else if (name === "rPh") inPhonetic--;
    },
    text(text) {
      if (inT) current += text;
    },
  });
  return list;
}

// ---- 表示形式（styles.xml） ----

/**
 * styles.xml を読む。kinds：セルの書式の番号（s="3" の 3）ごとの、数の種類（日付・通貨など）。
 * font：本文のフォント（「標準」スタイル（builtinId="0"）が指す cellStyleXfs のフォント。見つからなければ最初のフォント）
 */
export function readStyles(xml: string): { kinds: number[]; font: ExcelFont | null } {
  const codes = new Map<number, string>();
  const kinds: number[] = [];
  const fonts: Partial<ExcelFont>[] = [];
  const styleFonts: number[] = [];
  let normalXf = 0;
  let section: "fonts" | "cellStyleXfs" | "cellXfs" | null = null;
  let font: Partial<ExcelFont> | null = null;
  scanAll(xml, {
    open(name, attrs) {
      if (name === "numFmt") codes.set(Number(attr(attrs, "numFmtId")), attr(attrs, "formatCode") ?? "");
      else if (name === "fonts" || name === "cellStyleXfs" || name === "cellXfs") section = name;
      else if (name === "font" && section === "fonts") font = {};
      else if (font && (name === "name" || name === "sz" || name === "family" || name === "charset")) {
        const value = attr(attrs, "val");
        if (value === null) return;
        if (name === "name") font.name = value;
        else if (name === "sz") font.size = Number(value);
        else font[name] = Number(value);
      } else if (name === "xf" && section === "cellStyleXfs") styleFonts.push(Number(attr(attrs, "fontId") ?? 0));
      else if (name === "xf" && section === "cellXfs") {
        const id = Number(attr(attrs, "numFmtId") ?? 0);
        kinds.push(numberKindOfFormat(id, codes.get(id) ?? null));
      } else if (name === "cellStyle" && attr(attrs, "builtinId") === "0") normalXf = Number(attr(attrs, "xfId") ?? 0);
    },
    close(name) {
      if (name === "font" && font) {
        fonts.push(font);
        font = null;
      } else if (name === section) section = null;
    },
    text() {},
  });
  return { kinds, font: toFont(fonts[styleFonts[normalXf] ?? 0] ?? fonts[0]) };
}

/** 名前と大きさがそろっていればフォントにする */
export function toFont(f: Partial<ExcelFont> | undefined): ExcelFont | null {
  if (!f?.name || !(f.size !== undefined && f.size > 0 && f.size < 410)) return null;
  return { name: f.name, size: f.size, ...(f.family !== undefined && { family: f.family }), ...(f.charset !== undefined && { charset: f.charset }) };
}

// ---- シート ----

class SheetHandler implements XmlHandler {
  private row = -1;
  private col = -1;
  private type = "";
  private style = 0;
  private hasFormula = false;
  private value = "";
  private inValue = false;
  private inInline = false;
  private inlineText = "";
  private inPhonetic = 0;
  // 入力規則
  private inValidation = false;
  private validationIsList = false;
  private validationSqref = "";
  private validationFormula = "";
  private validationText: "formula" | "sqref" | null = null;

  constructor(
    private readonly grid: SheetGrid,
    private readonly xfKinds: readonly number[],
    private readonly listRefs: { box: CellBox; formula: string }[],
    private readonly tableIds: string[],
  ) {}

  open(name: string, attrs: string): void {
    switch (name) {
      case "row": {
        const r = attr(attrs, "r");
        this.row = r ? Number(r) - 1 : this.row + 1;
        this.col = -1;
        return;
      }
      case "c": {
        const ref = attr(attrs, "r");
        const pos = ref ? parseCellRef(ref) : null;
        if (pos) {
          this.row = pos[0];
          this.col = pos[1];
        } else this.col++;
        this.type = attr(attrs, "t") ?? "n";
        this.style = Number(attr(attrs, "s") ?? 0);
        this.hasFormula = false;
        this.value = "";
        this.inlineText = "";
        return;
      }
      case "v":
        this.inValue = true;
        return;
      case "f":
        if (this.inValidation) this.validationText = "formula";
        else this.hasFormula = true;
        return;
      case "is":
        this.inInline = true;
        return;
      case "rPh":
        this.inPhonetic++;
        return;
      case "t":
        return;
      case "mergeCell": {
        const box = parseRange(attr(attrs, "ref") ?? "");
        if (box) this.grid.merges.push(box);
        return;
      }
      case "dataValidation":
        this.inValidation = true;
        this.validationIsList = attr(attrs, "type") === "list";
        this.validationSqref = attr(attrs, "sqref") ?? "";
        this.validationFormula = "";
        return;
      case "formula1":
        if (this.inValidation) this.validationText = "formula";
        return;
      case "sqref":
        if (this.inValidation) this.validationText = "sqref";
        return;
      case "tablePart": {
        const id = attr(attrs, "id");
        if (id) this.tableIds.push(id);
        return;
      }
    }
  }

  close(name: string): void {
    switch (name) {
      case "v":
        this.inValue = false;
        return;
      case "is":
        this.inInline = false;
        return;
      case "rPh":
        this.inPhonetic--;
        return;
      case "c":
        this.finishCell();
        return;
      case "formula1":
      case "sqref":
      case "f":
        this.validationText = null;
        return;
      case "dataValidation":
        if (this.validationIsList) {
          for (const part of this.validationSqref.split(/\s+/)) {
            const box = parseRange(part);
            if (box) this.listRefs.push({ box, formula: decodeExcelEscapes(this.validationFormula.trim()) });
          }
        }
        this.inValidation = false;
        return;
    }
  }

  text(text: string): void {
    if (this.inValue) this.value += text;
    else if (this.inInline && this.inPhonetic === 0) this.inlineText += text;
    else if (this.validationText === "formula") this.validationFormula += text;
    else if (this.validationText === "sqref") this.validationSqref += ` ${text}`;
  }

  private finishCell(): void {
    const { grid, row, col } = this;
    if (row < 0 || col < 0) return;
    if (this.hasFormula) grid.formulas++;
    switch (this.type) {
      case "s": {
        if (this.value === "") return;
        grid.set(row, col, CELL_STRING, Number(this.value));
        return;
      }
      case "inlineStr":
        if (this.inlineText !== "") grid.setText(row, col, decodeExcelEscapes(this.inlineText));
        return;
      case "str":
        if (this.value !== "") grid.setText(row, col, decodeExcelEscapes(this.value));
        else if (this.hasFormula) grid.uncalculated++;
        return;
      case "b":
        grid.set(row, col, CELL_BOOL, this.value.trim() === "1" || this.value.trim() === "true" ? 1 : 0);
        return;
      case "e":
        grid.set(row, col, CELL_ERROR, 0);
        return;
      case "d":
        // ISO 8601 の日付（めったに使われない）。文字として持ち、型は値から決める
        if (this.value !== "") grid.setText(row, col, this.value.replace("T", " ").replace(/Z$/, ""));
        return;
      default: {
        if (this.value.trim() === "") {
          if (this.hasFormula) grid.uncalculated++;
          return;
        }
        const n = Number(this.value);
        if (!Number.isFinite(n)) {
          grid.setText(row, col, this.value);
          return;
        }
        grid.set(row, col, this.xfKinds[this.style] ?? CELL_NUMBER, n);
      }
    }
  }
}

// ---- Excel の「テーブル」 ----

function readTable(grid: SheetGrid, xml: string): void {
  scanAll(xml, {
    open(name, attrs) {
      if (name !== "table") return;
      const box = parseRange(attr(attrs, "ref") ?? "");
      if (!box) return;
      grid.tables.push({
        name: decodeExcelEscapes(attr(attrs, "displayName") ?? attr(attrs, "name") ?? grid.name),
        ...box,
        headerRows: Number(attr(attrs, "headerRowCount") ?? 1),
        totalsRows: Number(attr(attrs, "totalsRowCount") ?? 0),
      });
    },
    close() {},
    text() {},
  });
}

// ---- 入力規則のリスト ----

/**
 * 入力規則のリストの値。"東京,大阪" の形か、ほかのシート（同じシート）の範囲を指す形（'選択肢の一覧'!$A$1:$A$5）。
 * 名前の定義などを使った形は読まない（null）
 */
async function listValues(
  formula: string,
  self: SheetEntry,
  entries: readonly SheetEntry[],
  loadSheet: (entry: SheetEntry, report: boolean) => Promise<SheetGrid>,
): Promise<string[] | null> {
  const f = formula.replace(/^=/, "");
  if (f.startsWith('"') && f.endsWith('"')) return f.slice(1, -1).replace(/""/g, '"').split(",");
  const m = /^(?:'((?:[^']|'')+)'|([^!'"]+))!(.+)$/.exec(f);
  const sheetName = m ? (m[1]?.replace(/''/g, "'") ?? m[2]!) : self.name;
  const ref = m ? m[3]! : f;
  const box = parseRange(ref);
  const entry = entries.find((e) => e.name === sheetName);
  if (!box || !entry) return null;
  // 同じシートを指すときは、読み終えて取り置いたものを使う
  const grid = await loadSheet(entry, false);
  const values: string[] = [];
  const rowEnd = Math.min(box.rowEnd, grid.rowCount);
  for (let r = box.rowStart; r < rowEnd; r++) {
    for (let c = box.colStart; c < box.colEnd; c++) {
      const text = grid.text(r, c);
      if (text !== "") values.push(text);
    }
  }
  return values;
}

