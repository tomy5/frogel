// Excel 形式（.xlsx）の書き出し。ブック全体を、テーブル1つを1シートにして書く。
//
// - 各シートの表は Excel の「テーブル」にする（見出しの行・フィルター・縞模様の付いた表として開く）
// - シート名はテーブル名のまま。Excel のテーブル名の決まり（先頭は文字か _、使えるのは文字・数字・_・.）に
//   合わない名前は、使えない文字を _ にして書き、変えた名前を返す（画面で知らせる）
// - 値は型のまま書く：数値・通貨は数、日付・日時は Excel の日付の値（シリアル値）、真偽値は TRUE / FALSE、
//   選択肢・テキストは文字。表示の形（小数の桁数・桁区切り・通貨記号・日付の形）は Excel の表示形式にする
// - 選択肢の列には「データの入力規則」のリストを付け、選択肢の中からしか選べないようにする
// - 見出しの行と、固定している列は Excel でも固定する。列の幅も引き継ぐ
// - 100万行でも1つの巨大な文字列を作らないよう、行のまとまりごとに作りながら圧縮する
//
// 読み込み（xlsx を開く）は扱わない。

import { locale } from "../../shared/i18n";
import type { RenamedName } from "../../shared/protocol";
import { CURRENCIES, DEFAULT_DATETIME_PATTERN, type ColumnMeta } from "../../shared/schema";
import type { Column, TextColumn } from "../store/column";
import type { Table } from "../store/table";
import { MS_PER_DAY, isoDatetime, ymdFromDays } from "../types/values";
import { writeZip, type ZipEntryInput } from "./zip";
import type { ExcelFont } from "./xlsxReader";
import { msg } from "../../shared/i18n";

/** 書き出せない理由（そのまま画面に出す） */
export class XlsxError extends Error {}

/** Excel の1シートの行数の上限（見出しの1行を含む） */
export const EXCEL_MAX_ROWS = 1_048_576;
/** Excel の1つのセルに入る文字数の上限 */
export const EXCEL_MAX_TEXT = 32_767;

const MAX_SHEET_NAME = 31;
const MAX_TABLE_NAME = 255;
/** 一度に作る行数 */
const ROWS_PER_PART = 16_384;
/** 1970-01-01 の Excel のシリアル値（1900 年基準） */
const EXCEL_EPOCH_1970 = 25_569;

const NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships";
const REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

// ---- 名前 ----

export type { RenamedName };

/** Excel の名前は大文字・小文字を区別せずに重なりを調べる */
const fold = (s: string) => s.toLocaleUpperCase("en-US");

/** UTF-16 で max 文字までに切る（サロゲートペアの途中では切らない） */
function cut(s: string, max: number): string {
  if (s.length <= max) return s;
  let end = max;
  const code = s.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end--;
  return s.slice(0, end);
}

/** used に無い名前にする（あれば _2, _3, … を付ける）。used に足して返す */
function unique(base: string, max: number, used: Set<string>): string {
  let name = cut(base, max);
  for (let n = 2; used.has(fold(name)); n++) {
    const suffix = `_${n}`;
    name = cut(base, max - suffix.length) + suffix;
  }
  used.add(fold(name));
  return name;
}

/** シート名にする。31文字まで、: \ / ? * [ ] と XML に書けない文字は使えない、' で始まり・終わらない、History は使えない */
export function sheetNameFor(name: string, used: Set<string>): string {
  let s = name.replace(/[:\\/?*[\]\u0000-\u001f\ufffe\uffff\ud800-\udfff]/gu, "_").replace(/^'|'$/g, "_");
  if (s === "") s = "Sheet";
  if (fold(s) === "HISTORY") s = `${s}_`;
  return unique(s, MAX_SHEET_NAME, used);
}

/** A1・XFD1048576 や R1C1・R・C のような、セル番地に見える名前 */
const LOOKS_LIKE_REFERENCE = /^(?:[A-Za-z]{1,3}[0-9]+|[RrCc]|[Rr][0-9]*[Cc][0-9]*|[Rr][0-9]+|[Cc][0-9]+)$/u;

/**
 * Excel のテーブル名にする。先頭は文字か _、ほかは文字・数字・_・. だけ。セル番地に見える名前は使えない。
 * 使えない文字は _ にし、先頭が文字でなければ _ を付ける
 */
export function tableNameFor(name: string, used: Set<string>): string {
  let s = name.replace(/[^\p{L}\p{M}\p{N}_.]/gu, "_");
  if (!/^[\p{L}_]/u.test(s)) s = `_${s}`;
  if (LOOKS_LIKE_REFERENCE.test(s)) s = `_${s}`;
  return unique(s, MAX_TABLE_NAME, used);
}

/** 列の番号（0 から）を A, B, …, Z, AA, … にする */
export function columnLetters(index: number): string {
  let s = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

// ---- XML の文字 ----

/**
 * 元の文字にある _ のうち、_xHHHH_ の始まりに見えるもの（読むときに別の文字になってしまう）。_ だけに一致させ、後ろは先読みで見る。
 * - 後ろの _ まで取ると、次の _xHHHH_ と _ を共有する形（_x0041_x0042_）の2つ目を見落とす
 * - 制御文字などは _xHHHH_ と書くので、_x0041 のすぐ後に制御文字がある形も、書いたあとで _x0041_ に見える
 *
 * XML に書けない文字は、制御文字・U+FFFE・U+FFFF と、対になっていないサロゲート（壊れた絵文字の片割れ。そのままでは UTF-8 にするときに � になる）。
 * u を付けた正規表現の \ud800-\udfff は、対になっていないものだけに一致する（ふつうの絵文字には一致しない）
 */
const TEXT_ESCAPES =
  /_(?=x[0-9A-Fa-f]{4}[_\u0000-\u0008\u000b-\u001f\ufffe\uffff\ud800-\udfff])|[&<>]|[\u0000-\u0008\u000b-\u001f\ufffe\uffff\ud800-\udfff]/gu;
/** 属性の値では、" と、空白に変わってしまうタブ・改行も書き換える */
const ATTR_ESCAPES = /_(?=x[0-9A-Fa-f]{4}[_\u0000-\u001f\ufffe\uffff\ud800-\udfff])|[&<>"]|[\u0000-\u001f\ufffe\uffff\ud800-\udfff]/gu;

function escapeXml(m: string): string {
  switch (m) {
    case "_":
      return "_x005F_";
    case "&":
      return "&amp;";
    case "<":
      return "&lt;";
    case ">":
      return "&gt;";
    case '"':
      return "&quot;";
  }
  return `_x${m.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`;
}

/**
 * セルの文字（要素の中身）にする。& < > を実体参照に、XML に書けない文字は Excel の _xHHHH_ にする。
 * 元の文字に _xHHHH_ の形があれば、そのまま読まれるよう、始まりの _ を _x005F_ にする（戻すのは xml.ts の decodeExcelEscapes）
 */
export function xmlText(s: string): string {
  return s.replace(TEXT_ESCAPES, escapeXml);
}

/** 属性の値にする */
export function xmlAttr(s: string): string {
  return s.replace(ATTR_ESCAPES, escapeXml);
}

/** 前後の空白や改行を残すには xml:space="preserve" が要る */
function tElement(s: string): string {
  const keep = /^\s|\s$|\n/.test(s);
  return `<t${keep ? ' xml:space="preserve"' : ""}>${xmlText(s)}</t>`;
}

// ---- 表示形式 ----

/** 列の表示形式（Excel の書式記号）。null は「標準」 */
export function numberFormatCode(meta: ColumnMeta, autoDecimals: number | undefined, autoExponent = false): string | null {
  const f = meta.format;
  const body = (decimals: number, thousands: boolean) => `${thousands ? "#,##0" : "0"}${decimals > 0 ? `.${"0".repeat(decimals)}` : ""}`;
  switch (meta.type) {
    case "number":
      // 指数の形は Excel の 0.00E+00（桁区切りは付けない）
      if (!f.percent && (f.exponent || autoExponent)) return `${body(f.decimals ?? autoDecimals ?? 0, false)}E+00`;
      // % は Excel のパーセントの表示形式にする（値は 0.1 のまま。Excel が 100 倍して 10% と見せる）
      return body(f.decimals ?? autoDecimals ?? 0, f.thousands) + (f.percent ? "%" : "");
    case "currency": {
      const c = CURRENCIES[f.currency];
      const b = body(f.decimals ?? c.decimals, true);
      return `"${c.symbol}"${b};-"${c.symbol}"${b}`;
    }
    case "date":
      // Excel の表示形式は小文字（mm は hh のあとなら分、それ以外は月）
      return f.datePattern.toLowerCase();
    case "datetime":
      // ミリ秒は Excel では ss.000 と書く
      return (f.datetimePattern ?? DEFAULT_DATETIME_PATTERN).replace(".SSS", ".000").toLowerCase();
  }
  return null;
}

/**
 * 1970-01-01 からの日数（小数は時刻）を Excel のシリアル値にする。Excel は 1900 年を閏年として数える
 * （1900-02-29 があることになっている）ので、1900-03-01 より前は 1 つ小さくする。1900-01-01 より前は表せない（null）
 */
export function excelSerial(days: number): number | null {
  const serial = days + EXCEL_EPOCH_1970;
  if (serial >= 61) return serial;
  return serial - 1 >= 1 ? serial - 1 : null;
}

// ---- 共有の文字（sharedStrings.xml） ----

class SharedStrings {
  readonly index = new Map<string, number>();
  readonly list: string[] = [];
  count = 0;

  add(s: string): number {
    this.count++;
    let i = this.index.get(s);
    if (i === undefined) {
      i = this.list.length;
      this.index.set(s, i);
      this.list.push(s);
    }
    return i;
  }
}

// ---- シート ----

type SheetPlan = {
  table: Table;
  sheetName: string;
  tableName: string;
  /** 見出し（Excel のテーブルの列名は大文字・小文字を区別せず重ならないようにする） */
  headers: string[];
  /** 列ごとの書式の番号（styles.xml の cellXfs） */
  styles: number[];
  /** 選択肢の列の入力規則（formula1 の中身）。null は付けない */
  validations: (string | null)[];
};

/** 選択肢の一覧を、入力規則に直接書けるなら "東京,大阪" の形で返す（Excel は 255 文字まで。, と " は書けない） */
function inlineList(labels: readonly string[]): string | null {
  if (labels.some((l) => /[,"]/.test(l) || l === "")) return null;
  const list = labels.join(",");
  return list.length <= 255 ? `"${list}"` : null;
}

/** シートの名前を数式の中に書く形（'シート名'!） */
const sheetRef = (name: string) => `'${name.replaceAll("'", "''")}'!`;

function where(table: Table, meta: ColumnMeta, row: number): string {
  return msg.io.xlsxWhere(table.name, meta.name, (row + 1).toLocaleString("ja-JP"));
}

/**
 * 列の値をセル（<c>…</c>）にする関数を作る。空値は呼ばない。
 * at はセルの番地の属性（r="B5"）か空文字。番地は、前のセルのすぐ右なら省ける（XML が 3 割ほど小さくなり、圧縮も速くなる）
 */
function cellWriter(plan: SheetPlan, col: number, data: Column, strings: SharedStrings): (slot: number, at: string, row: number) => string {
  const meta = plan.table.columns[col]!.meta;
  const s = plan.styles[col]! > 0 ? ` s="${plan.styles[col]}"` : "";
  /** 文字を共有の文字に足し、その番号を返す。長すぎる値は理由を出して止める */
  const stringId = (value: string, row: number) => {
    if (value.length > EXCEL_MAX_TEXT) {
      throw new XlsxError(
        msg.io.xlsxTooLong(where(plan.table, meta, row), EXCEL_MAX_TEXT.toLocaleString("ja-JP"), msg.io.xlsxAlternative),
      );
    }
    return strings.add(value);
  };
  const stringCell = (id: number, at: string) => `<c${at} t="s"${s}><v>${id}</v></c>`;
  /**
   * ほかの行と同じ値の少ない文字は、共有の文字にせずセルに直接書く（共有しても小さくならず、
   * 100万個の文字を覚えておく手間とメモリがかかるだけなので）
   */
  const text = (value: string, at: string, row: number) => {
    if (value.length > EXCEL_MAX_TEXT) stringId(value, row);
    return `<c${at} t="inlineStr"${s}><is>${tElement(value)}</is></c>`;
  };
  switch (meta.type) {
    case "number":
    case "currency":
      return (slot, at) => `<c${at}${s}><v>${data.get(slot) as number}</v></c>`;
    case "date":
    case "datetime": {
      const perDay = meta.type === "date" ? 1 : MS_PER_DAY;
      return (slot, at, row) => {
        const raw = data.get(slot) as number;
        const serial = excelSerial(raw / perDay);
        if (serial !== null) return `<c${at}${s}><v>${serial}</v></c>`;
        // 1900 年より前は Excel の日付にできないので、CSV と同じ形の文字で書く
        if (meta.type === "datetime") return text(isoDatetime(raw), at, row);
        const [y, m, d] = ymdFromDays(raw);
        return text(`${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`, at, row);
      };
    }
    case "boolean":
      return (slot, at) => `<c${at} t="b"${s}><v>${data.get(slot) === 1 ? 1 : 0}</v></c>`;
    case "choice": {
      // 選択肢ごとに、共有の文字の番号を一度だけ決めて使い回す
      const labels = new Map(meta.options.map((o) => [o.id, o.label]));
      const ids = new Map<number, number>();
      return (slot, at, row) => {
        const option = data.get(slot) as number;
        let id = ids.get(option);
        if (id === undefined) ids.set(option, (id = stringId(labels.get(option) ?? "", row)));
        else strings.count++;
        return stringCell(id, at);
      };
    }
    case "text": {
      const column = data as TextColumn;
      if (column.encoding === "dict") {
        // 辞書化した列は、辞書の値ごとに一度だけ長さを確かめ、共有の文字の番号を覚えておく
        const dict = column.dictionary();
        const ids = new Int32Array(dict.length).fill(-1);
        return (slot, at, row) => {
          const code = column.code(slot);
          let id = ids[code]!;
          if (id < 0) id = ids[code] = stringId(dict[code]!, row);
          else strings.count++;
          return stringCell(id, at);
        };
      }
      return (slot, at, row) => text(column.get(slot), at, row);
    }
  }
}

async function* sheetXml(
  plan: SheetPlan,
  strings: SharedStrings,
  first: boolean,
  progress: (rows: number) => void,
): AsyncGenerator<Uint8Array> {
  const encoder = new TextEncoder();
  const { table } = plan;
  const columns = table.columns;
  const letters = columns.map((_, i) => columnLetters(i));
  const last = Math.max(1, table.rowCount) + 1;
  const ref = columns.length > 0 ? `A1:${letters[letters.length - 1]}${last}` : "A1";

  // 見出しの行を固定し、固定している列があれば左の列も固定する
  const frozen = Math.min(table.frozenColumns, columns.length);
  const topLeft = `${columnLetters(frozen)}2`;
  const pane =
    frozen > 0
      ? `<pane xSplit="${frozen}" ySplit="1" topLeftCell="${topLeft}" activePane="bottomRight" state="frozen"/><selection pane="bottomRight" activeCell="${topLeft}" sqref="${topLeft}"/>`
      : `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>`;
  let head = `${XML_HEAD}<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><dimension ref="${ref}"/>`;
  head += `<sheetViews><sheetView${first ? ' tabSelected="1"' : ""} workbookViewId="0">${pane}</sheetView></sheetViews>`;
  head += `<sheetFormatPr defaultRowHeight="18"/>`;
  if (columns.length > 0) {
    // 列の幅：px を Excel の「文字数」に直す（標準のフォントで数字1文字が 7px として）
    head += "<cols>";
    columns.forEach((c, i) => {
      const width = Math.max(1, Math.round(((c.meta.width - 5) / 7) * 100) / 100);
      head += `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`;
    });
    head += "</cols>";
  }
  head += `<sheetData><row r="1">`;
  plan.headers.forEach((name, i) => (head += `<c r="${letters[i]}1" t="s"><v>${strings.add(name)}</v></c>`));
  head += "</row>";
  yield encoder.encode(head);

  const writers = columns.map((c, i) => cellWriter(plan, i, c.data, strings));
  const datas = columns.map((c) => c.data);
  const total = table.rowCount;
  for (let start = 0; start < total; start += ROWS_PER_PART) {
    const end = Math.min(total, start + ROWS_PER_PART);
    let chunk = "";
    for (let r = start; r < end; r++) {
      const slot = table.order[r]!;
      const n = r + 2;
      chunk += `<row r="${n}">`;
      // 空値のセルは書かない。飛ばしたあとのセルにだけ番地を書く
      let skipped = false;
      for (let c = 0; c < columns.length; c++) {
        if (datas[c]!.isNull(slot)) {
          skipped = true;
          continue;
        }
        chunk += writers[c]!(slot, skipped ? ` r="${letters[c]}${n}"` : "", r);
        skipped = false;
      }
      chunk += "</row>";
    }
    yield encoder.encode(chunk);
    progress(end - start);
    // 進み具合を画面へ送れるよう、ときどき処理を譲る
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  let tail = "</sheetData>";
  const validations = plan.validations
    .map((formula, i) => (formula === null ? "" : validationXml(formula, `${letters[i]}2:${letters[i]}${last}`)))
    .filter((v) => v !== "");
  if (validations.length > 0) tail += `<dataValidations count="${validations.length}">${validations.join("")}</dataValidations>`;
  tail += `<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>`;
  if (columns.length > 0) tail += `<tableParts count="1"><tablePart r:id="rId1"/></tableParts>`;
  tail += "</worksheet>";
  yield encoder.encode(tail);
}

function validationXml(formula: string, sqref: string): string {
  return (
    `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1"` +
    ` errorTitle="${xmlAttr(msg.io.xlsxNotInChoices)}" error="${xmlAttr(msg.io.xlsxChooseFromList)}" sqref="${sqref}">` +
    `<formula1>${xmlText(formula)}</formula1></dataValidation>`
  );
}

function tableXml(plan: SheetPlan, id: number): string {
  const { table } = plan;
  const last = Math.max(1, table.rowCount) + 1;
  const ref = `A1:${columnLetters(table.columns.length - 1)}${last}`;
  const name = xmlAttr(plan.tableName);
  // 縞模様は Frogel の「行の縞」「列の縞」に合わせる
  let xml = `${XML_HEAD}<table xmlns="${NS_MAIN}" id="${id}" name="${name}" displayName="${name}" ref="${ref}" totalsRowShown="0">`;
  xml += `<autoFilter ref="${ref}"/><tableColumns count="${plan.headers.length}">`;
  plan.headers.forEach((h, i) => (xml += `<tableColumn id="${i + 1}" name="${xmlAttr(h)}"/>`));
  xml += `</tableColumns><tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="${table.rowStripes ? 1 : 0}" showColumnStripes="${table.columnStripes ? 1 : 0}"/></table>`;
  return xml;
}

/** 選択肢が入力規則に直接書けないときに使う、隠したシート（列ごとに選択肢を縦に並べる） */
function listSheetXml(lists: readonly string[][], strings: SharedStrings): string {
  const rows = Math.max(0, ...lists.map((l) => l.length));
  let xml = `${XML_HEAD}<worksheet xmlns="${NS_MAIN}"><sheetData>`;
  for (let r = 0; r < rows; r++) {
    xml += `<row r="${r + 1}">`;
    lists.forEach((list, c) => {
      if (r < list.length) xml += `<c r="${columnLetters(c)}${r + 1}" t="s"><v>${strings.add(list[r]!)}</v></c>`;
    });
    xml += "</row>";
  }
  return `${xml}</sheetData></worksheet>`;
}

function stylesXml(formats: readonly string[], font: ExcelFont): string {
  let xml = `${XML_HEAD}<styleSheet xmlns="${NS_MAIN}">`;
  if (formats.length > 0) {
    xml += `<numFmts count="${formats.length}">`;
    formats.forEach((code, i) => (xml += `<numFmt numFmtId="${164 + i}" formatCode="${xmlAttr(code)}"/>`));
    xml += "</numFmts>";
  }
  // 本文のフォント（「標準」スタイルのフォント）。scheme="minor" で、テーマの「本文のフォント」を使う印を付ける（themeXml と同じフォント）
  xml += `<fonts count="1"><font><sz val="${font.size}"/><name val="${xmlAttr(font.name)}"/>`;
  if (font.family !== undefined) xml += `<family val="${font.family}"/>`;
  if (font.charset !== undefined) xml += `<charset val="${font.charset}"/>`;
  xml += `<scheme val="minor"/></font></fonts>`;
  xml += `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>`;
  xml += `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>`;
  // 値は上下の中央にそろえる（Excel の既定の下揃えだと、行の高さを広げたときに値が下に寄る。2026-12-10 に開発者が決めた）。
  // 「標準」スタイルにも付け、Excel で新しく入れたセルも同じにする
  const middle = `<alignment vertical="center"/>`;
  xml += `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" applyAlignment="1">${middle}</xf></cellStyleXfs>`;
  xml += `<cellXfs count="${formats.length + 1}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1">${middle}</xf>`;
  formats.forEach(
    (_, i) => (xml += `<xf numFmtId="${164 + i}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1">${middle}</xf>`),
  );
  xml += `</cellXfs><cellStyles count="1"><cellStyle name="標準" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  return xml;
}

/**
 * テーマ（xl/theme/theme1.xml）。本文のフォントと見出しのフォントを、どちらも書き出すフォントにする
 * （Excel のフォントの一覧で「BIZ UDゴシック（本文）」と出て、新しく作るスタイルもこのフォントになる。2026-12-10 に開発者が決めた）。
 * 日本語のフォントのときは、日本語の文字（Jpan）にも同じフォントを指定する。色と書式の決まりは Office の既定の値（Excel がテーマとして受け付ける一式）
 */
export function themeXml(font: ExcelFont): string {
  const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
  const name = xmlAttr(font.name);
  const japanese = font.charset === 128;
  const fonts = `<a:latin typeface="${name}"/><a:ea typeface=""/><a:cs typeface=""/>${japanese ? `<a:font script="Jpan" typeface="${name}"/>` : ""}`;
  const colors: [string, string][] = [
    ["dk1", '<a:sysClr val="windowText" lastClr="000000"/>'],
    ["lt1", '<a:sysClr val="window" lastClr="FFFFFF"/>'],
    ["dk2", '<a:srgbClr val="44546A"/>'],
    ["lt2", '<a:srgbClr val="E7E6E6"/>'],
    ["accent1", '<a:srgbClr val="4472C4"/>'],
    ["accent2", '<a:srgbClr val="ED7D31"/>'],
    ["accent3", '<a:srgbClr val="A5A5A5"/>'],
    ["accent4", '<a:srgbClr val="FFC000"/>'],
    ["accent5", '<a:srgbClr val="5B9BD5"/>'],
    ["accent6", '<a:srgbClr val="70AD47"/>'],
    ["hlink", '<a:srgbClr val="0563C1"/>'],
    ["folHlink", '<a:srgbClr val="954F72"/>'],
  ];
  const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = (w: number) => `<a:ln w="${w}" cap="flat" cmpd="sng" algn="ctr">${solid}<a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>`;
  return (
    `${XML_HEAD}<a:theme xmlns:a="${A}" name="Frogel"><a:themeElements>` +
    `<a:clrScheme name="Office">${colors.map(([n, c]) => `<a:${n}>${c}</a:${n}>`).join("")}</a:clrScheme>` +
    `<a:fontScheme name="Frogel"><a:majorFont>${fonts}</a:majorFont><a:minorFont>${fonts}</a:minorFont></a:fontScheme>` +
    `<a:fmtScheme name="Office"><a:fillStyleLst>${solid}${solid}${solid}</a:fillStyleLst>` +
    `<a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst>` +
    `<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>` +
    `<a:bgFillStyleLst>${solid}${solid}${solid}</a:bgFillStyleLst></a:fmtScheme>` +
    `</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`
  );
}

function sharedStringsXml(strings: SharedStrings): AsyncIterable<Uint8Array> {
  return (async function* () {
    const encoder = new TextEncoder();
    yield encoder.encode(`${XML_HEAD}<sst xmlns="${NS_MAIN}" count="${strings.count}" uniqueCount="${strings.list.length}">`);
    for (let i = 0; i < strings.list.length; i += ROWS_PER_PART) {
      let chunk = "";
      const end = Math.min(strings.list.length, i + ROWS_PER_PART);
      for (let j = i; j < end; j++) chunk += `<si>${tElement(strings.list[j]!)}</si>`;
      yield encoder.encode(chunk);
    }
    yield encoder.encode("</sst>");
  })();
}

export type XlsxProgress = (done: number, total: number) => void;

/**
 * 本文のフォント。いつもこのフォントで書く（開いたファイルのフォントは残さない）。
 * BIZ UDゴシックは等幅（英数字は半角、日本語は全角の幅）で、英字と数字の混ざったコードでも桁がずれない。
 * 読みやすさのために作られたユニバーサルデザインのフォントで、Windows 10 以降に入っている。等幅でない BIZ UDPゴシックは使わない
 */
export const RECOMMENDED_FONT: ExcelFont = { name: "BIZ UDゴシック", size: 11, family: 3, charset: 128 };

/**
 * 日本語以外の画面で書き出すときの本文のフォント。アプリの表と同じ等幅の Noto Sans Mono（2026-12-10 に開発者が決めた）。
 * 日本語・中国語の文字は持たないので、その文字は Excel がほかのフォントで表示する。入っていないパソコンでも、Excel がほかのフォントで表示する
 */
export const INTERNATIONAL_FONT: ExcelFont = { name: "Noto Sans Mono", size: 11, family: 3, charset: 0 };

/** 今の画面の言語で書き出すときの本文のフォント（日本語は BIZ UDゴシック、ほかは Noto Sans Mono） */
export const recommendedFont = (): ExcelFont => (locale === "ja" ? RECOMMENDED_FONT : INTERNATIONAL_FONT);

/** 長すぎる値の場所を、メッセージに書く数 */
const LONG_TEXT_PLACES = 10;

/**
 * Excel の1セルに入らない（32,767 文字を超える）値を先にすべて探し、あれば件数と場所を書いて止める。
 * 切り詰めては書かない（開いた .xlsx に上書きすると、削った分が戻らなくなるため。2026-12-09 に開発者が決めた）
 */
function checkLongTexts(tables: readonly Table[]): void {
  const found: { table: Table; meta: ColumnMeta; rows: number[] }[] = [];
  let count = 0;
  for (const table of tables) {
    for (const { meta, data } of table.columns) {
      if (meta.type !== "text") continue;
      const rows: number[] = [];
      for (let r = 0; r < table.rowCount; r++) {
        const slot = table.slot(r);
        if (!data.isNull(slot) && (data.get(slot) as string).length > EXCEL_MAX_TEXT) rows.push(r);
      }
      if (rows.length > 0) found.push({ table, meta, rows });
      count += rows.length;
    }
  }
  if (count === 0) return;
  const max = EXCEL_MAX_TEXT.toLocaleString("ja-JP");
  const alternative = msg.io.xlsxAlternative;
  if (count === 1) {
    const { table, meta, rows } = found[0]!;
    throw new XlsxError(msg.io.xlsxTooLong(where(table, meta, rows[0]!), max, alternative));
  }
  // 場所は、テーブル・列ごとに行をまとめて書く（テーブル「長文」の列「本文」の2行目・5行目、列「メモ」の4行目）。
  // 同じテーブルの2つ目の列からは、テーブル名を書かない
  const places: string[] = [];
  let left = LONG_TEXT_PLACES;
  let lastTable: Table | null = null;
  for (const { table, meta, rows } of found) {
    if (left === 0) break;
    const shown = rows.slice(0, left);
    left -= shown.length;
    const tablePart = table === lastTable ? "" : msg.io.xlsxTablePart(table.name);
    lastTable = table;
    places.push(msg.io.xlsxPlace(tablePart, meta.name, shown.map((r) => msg.io.xlsxRow((r + 1).toLocaleString("ja-JP"))).join(msg.io.xlsxRowSeparator)));
  }
  const rest = count - (LONG_TEXT_PLACES - left);
  throw new XlsxError(
    msg.io.xlsxTooLongMany(max, count.toLocaleString("ja-JP"), places.join(msg.io.xlsxPlaceSeparator), rest > 0 ? msg.io.xlsxMore(rest.toLocaleString("ja-JP")) : "", alternative),
  );
}

/**
 * テーブルを Excel 形式にする。進み具合は行数で知らせる。
 * renamed：Excel の決まりに合わせて変えたシート名・テーブル名
 */
export async function writeXlsx(
  tables: readonly Table[],
  /** font：本文のフォント（テストでほかの Excel のファイルの代わりを作るときだけ渡す） */
  options: { onProgress?: XlsxProgress; now?: Date; font?: ExcelFont } = {},
): Promise<{ file: Blob; renamed: RenamedName[] }> {
  if (tables.length === 0) throw new XlsxError(msg.io.xlsxNoTables);
  for (const table of tables) {
    if (table.rowCount + 1 > EXCEL_MAX_ROWS) {
      throw new XlsxError(
        msg.io.xlsxTooManyRows(table.name, table.rowCount.toLocaleString("ja-JP"), (EXCEL_MAX_ROWS - 1).toLocaleString("ja-JP")),
      );
    }
  }

  checkLongTexts(tables);

  const renamed: RenamedName[] = [];
  const sheetNames = new Set<string>();
  const tableNames = new Set<string>();
  const formats: string[] = [];
  const formatIds = new Map<string, number>();
  const styleFor = (code: string | null) => {
    if (code === null) return 0;
    let id = formatIds.get(code);
    if (id === undefined) {
      formats.push(code);
      id = formats.length;
      formatIds.set(code, id);
    }
    return id;
  };
  /** 入力規則に直接書けない選択肢の一覧（隠したシートの列になる） */
  const lists: string[][] = [];
  const pendingLists: { plan: SheetPlan; col: number; list: number }[] = [];

  const plans: SheetPlan[] = tables.map((table) => {
    const sheetName = sheetNameFor(table.name, sheetNames);
    if (sheetName !== table.name) renamed.push({ kind: "sheet", from: table.name, to: sheetName });
    const tableName = tableNameFor(table.name, tableNames);
    if (tableName !== table.name) renamed.push({ kind: "table", from: table.name, to: tableName });
    const headerNames = new Set<string>();
    const headers = table.columns.map((c) => unique(c.meta.name === "" ? msg.io.xlsxColumn : c.meta.name, EXCEL_MAX_TEXT, headerNames));
    const styles = table.columns.map((c) => styleFor(numberFormatCode(c.meta, table.autoDecimals(c), table.autoExponent(c))));
    const plan: SheetPlan = { table, sheetName, tableName, headers, styles, validations: [] };
    plan.validations = table.columns.map((c, col) => {
      if (c.meta.type !== "choice" || c.meta.options.length === 0) return null;
      const labels = c.meta.options.map((o) => o.label);
      const inline = inlineList(labels);
      if (inline !== null) return inline;
      pendingLists.push({ plan, col, list: lists.length });
      lists.push(labels);
      return "";
    });
    return plan;
  });
  const listSheet = lists.length > 0 ? sheetNameFor(msg.io.xlsxChoiceSheet, sheetNames) : null;
  for (const { plan, col, list } of pendingLists) {
    const letter = columnLetters(list);
    plan.validations[col] = `${sheetRef(listSheet!)}$${letter}$1:$${letter}$${lists[list]!.length}`;
  }

  const encoder = new TextEncoder();
  const text = (name: string, xml: string): ZipEntryInput => ({ name, data: encoder.encode(xml) });
  const strings = new SharedStrings();
  const totalRows = tables.reduce((n, t) => n + t.rowCount, 0);
  let doneRows = 0;
  const progress = (rows: number) => {
    doneRows += rows;
    options.onProgress?.(doneRows, totalRows);
  };

  const sheetCount = plans.length + (listSheet ? 1 : 0);
  let contentTypes = `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`;
  contentTypes += `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`;
  contentTypes += `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`;
  for (let i = 1; i <= sheetCount; i++) {
    contentTypes += `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`;
  }
  plans.forEach((p, i) => {
    if (p.table.columns.length > 0) {
      contentTypes += `<Override PartName="/xl/tables/table${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>`;
    }
  });
  contentTypes += `<Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>`;
  contentTypes += `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`;
  contentTypes += `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>`;
  contentTypes += "</Types>";

  let workbook = `${XML_HEAD}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>`;
  plans.forEach((p, i) => (workbook += `<sheet name="${xmlAttr(p.sheetName)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`));
  if (listSheet) workbook += `<sheet name="${xmlAttr(listSheet)}" sheetId="${sheetCount}" state="hidden" r:id="rId${sheetCount}"/>`;
  workbook += "</sheets></workbook>";

  let workbookRels = `${XML_HEAD}<Relationships xmlns="${NS_PKG_REL}">`;
  for (let i = 1; i <= sheetCount; i++) {
    workbookRels += `<Relationship Id="rId${i}" Type="${REL_TYPE}/worksheet" Target="worksheets/sheet${i}.xml"/>`;
  }
  workbookRels += `<Relationship Id="rId${sheetCount + 1}" Type="${REL_TYPE}/styles" Target="styles.xml"/>`;
  workbookRels += `<Relationship Id="rId${sheetCount + 2}" Type="${REL_TYPE}/sharedStrings" Target="sharedStrings.xml"/>`;
  workbookRels += `<Relationship Id="rId${sheetCount + 3}" Type="${REL_TYPE}/theme" Target="theme/theme1.xml"/>`;
  workbookRels += "</Relationships>";

  const font = options.font ?? recommendedFont();
  const entries: ZipEntryInput[] = [
    text("[Content_Types].xml", contentTypes),
    text("_rels/.rels", `${XML_HEAD}<Relationships xmlns="${NS_PKG_REL}"><Relationship Id="rId1" Type="${REL_TYPE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    text("xl/workbook.xml", workbook),
    text("xl/_rels/workbook.xml.rels", workbookRels),
    text("xl/theme/theme1.xml", themeXml(font)),
    text("xl/styles.xml", stylesXml(formats, font)),
  ];
  plans.forEach((plan, i) => {
    const n = i + 1;
    entries.push({ name: `xl/worksheets/sheet${n}.xml`, chunks: () => sheetXml(plan, strings, i === 0, progress) });
    if (plan.table.columns.length > 0) {
      entries.push(
        text(
          `xl/worksheets/_rels/sheet${n}.xml.rels`,
          `${XML_HEAD}<Relationships xmlns="${NS_PKG_REL}"><Relationship Id="rId1" Type="${REL_TYPE}/table" Target="../tables/table${n}.xml"/></Relationships>`,
        ),
        text(`xl/tables/table${n}.xml`, tableXml(plan, n)),
      );
    }
  });
  // 隠したシートと共有の文字は、シートを書き終えてから作る（文字の番号はシートを書きながら決まる）
  if (listSheet) entries.push({ name: `xl/worksheets/sheet${sheetCount}.xml`, chunks: () => oneChunk(() => listSheetXml(lists, strings)) });
  entries.push({ name: "xl/sharedStrings.xml", chunks: () => sharedStringsXml(strings) });

  const file = await writeZip(entries, options.now ? { now: options.now } : {});
  return { file: new Blob([file], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), renamed };
}

async function* oneChunk(make: () => string): AsyncGenerator<Uint8Array> {
  yield new TextEncoder().encode(make());
}
