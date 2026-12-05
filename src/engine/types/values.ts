// 型ごとの値の扱い：入力された文字列を値に直す（parseInput）、値を表示用の文字列に直す（formatValue）、
// 編集を始めるときの文字列を作る（editText）。
//
// 列の中の値（CellRaw）は型によって次のように持つ：
//   テキスト：文字列 / 数値・通貨：数 / 日付：1970-01-01 からの日数 / 真偽値：1 か 0 / 選択肢：選択肢の ID

import { CURRENCIES, type ColumnMeta, type ColumnFormat } from "../../shared/schema";
import { parseNumber } from "../io/parseNumber";

export type CellRaw = number | string;

export type ParseResult =
  | { ok: true; value: CellRaw | null }
  | { ok: false; message: string; notInChoices?: boolean };

export type ParseContext = { currentYear: number };

export function defaultContext(): ParseContext {
  return { currentYear: new Date().getFullYear() };
}

const MS_PER_DAY = 86_400_000;

// ---- 日付 ----

/** 年月日を日数に直す。存在しない日付（2026/2/30 など）は null */
export function daysFromYmd(year: number, month: number, day: number): number | null {
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  const d = new Date(ms);
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return Math.round(ms / MS_PER_DAY);
}

export function ymdFromDays(days: number): [number, number, number] {
  const d = new Date(days * MS_PER_DAY);
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
}

const DATE_YMD = /^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})$/;
const DATE_YMD_JA = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/;
const DATE_MD = /^(\d{1,2})\/(\d{1,2})$/;
const DATE_MD_JA = /^(\d{1,2})月(\d{1,2})日$/;

/**
 * 半角の「年4桁・月・日」（2026/12/5、2026-12-05 など）を、文字列を作らずに読む速い道。
 * この形でなければ undefined（ふつうの読み方に任せる）。日付として正しくなければ null
 */
export function parseYmdAscii(text: string, start: number, end: number): number | null | undefined {
  if (end - start < 8 || end - start > 10) return undefined;
  let i = start;
  let year = 0;
  for (; i < start + 4; i++) {
    const d = text.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return undefined;
    year = year * 10 + d;
  }
  const sep = text.charCodeAt(i);
  if (sep !== 47 && sep !== 45 && sep !== 46) return undefined; // / - .
  const parts = [0, 0];
  for (let p = 0; p < 2; p++) {
    i++;
    let digits = 0;
    let n = 0;
    for (; i < end; i++) {
      const d = text.charCodeAt(i) - 48;
      if (d < 0 || d > 9) break;
      n = n * 10 + d;
      digits++;
    }
    if (digits < 1 || digits > 2) return undefined;
    parts[p] = n;
    if (p === 0 && text.charCodeAt(i) !== sep) return undefined;
  }
  if (i !== end) return undefined;
  return daysFromYmd(year, parts[0]!, parts[1]!);
}

/** 日付として読む。年がなければ今年とみなす。時刻付きの値は読まない（時刻が失われるため） */
export function parseDate(input: string, ctx: ParseContext): number | null {
  const fast = parseYmdAscii(input, 0, input.length);
  if (fast !== undefined) return fast;
  const s = input.normalize("NFKC").trim();
  let m = DATE_YMD.exec(s) ?? DATE_YMD_JA.exec(s);
  if (m) return daysFromYmd(Number(m[1]), Number(m[2]), Number(m[3]));
  m = DATE_MD.exec(s) ?? DATE_MD_JA.exec(s);
  if (m) return daysFromYmd(ctx.currentYear, Number(m[1]), Number(m[2]));
  return null;
}

// ---- 真偽値 ----

const TRUE_WORDS = new Set(["true", "はい", "✓", "✔", "yes", "○", "〇", "1"]);
const FALSE_WORDS = new Set(["false", "いいえ", "no", "×", "✗", "0"]);

export function parseBoolean(input: string): 1 | 0 | null {
  const s = input.normalize("NFKC").trim().toLowerCase();
  if (TRUE_WORDS.has(s)) return 1;
  if (FALSE_WORDS.has(s)) return 0;
  return null;
}

// ---- 数値・通貨 ----

export function parseNumberInput(input: string, allowLeadingZeros = true): number | null {
  const s = input.normalize("NFKC").trim();
  if (s === "") return null;
  const n = parseNumber(s, 0, s.length, allowLeadingZeros);
  return Number.isNaN(n) ? null : n;
}

const CURRENCY_PREFIX = /^(-?)\s*[¥$€]\s*/;
const YEN_SUFFIX = /\s*円$/;

/** 通貨として読む。記号（¥ $ €）と「円」と桁区切りを除いて数にする */
export function parseCurrency(input: string): { value: number; symbol: string | null } | null {
  let s = input.normalize("NFKC").trim();
  let symbol: string | null = null;
  const prefix = CURRENCY_PREFIX.exec(s);
  if (prefix) {
    symbol = s.slice(prefix[1]!.length).trim()[0]!;
    s = prefix[1] + s.slice(prefix[0].length);
  }
  if (YEN_SUFFIX.test(s)) {
    symbol ??= "円";
    s = s.replace(YEN_SUFFIX, "");
  }
  const value = parseNumberInput(s);
  return value === null ? null : { value, symbol };
}

// ---- 入力 → 値 ----

function quote(input: string): string {
  const s = input.trim();
  return s.length > 40 ? `${s.slice(0, 40)}…` : s;
}

/** 入力された文字列を、列の型の値に直す。空欄は空値（null） */
export function parseInput(meta: ColumnMeta, input: string, ctx: ParseContext): ParseResult {
  if (input.trim() === "") return { ok: true, value: null };
  switch (meta.type) {
    case "text":
      return { ok: true, value: input };
    case "number": {
      const n = parseNumberInput(input);
      return n === null ? { ok: false, message: `数値として読めません：「${quote(input)}」` } : { ok: true, value: n };
    }
    case "currency": {
      const c = parseCurrency(input);
      return c === null ? { ok: false, message: `金額として読めません：「${quote(input)}」` } : { ok: true, value: c.value };
    }
    case "date": {
      const d = parseDate(input, ctx);
      return d === null
        ? { ok: false, message: `日付として読めません：「${quote(input)}」（例：2026/12/5）` }
        : { ok: true, value: d };
    }
    case "boolean": {
      const b = parseBoolean(input);
      return b === null
        ? { ok: false, message: `真偽値として読めません：「${quote(input)}」（TRUE / FALSE、はい / いいえ、✓ が使えます）` }
        : { ok: true, value: b };
    }
    case "choice": {
      const label = input.trim();
      const option = meta.options.find((o) => o.label === label);
      return option
        ? { ok: true, value: option.id }
        : { ok: false, message: `選択肢にない値です：「${quote(input)}」`, notInChoices: true };
    }
  }
}

// ---- 値 → 表示 ----

const numberFormats = new Map<string, Intl.NumberFormat>();

/** 小数の桁数の上限。Excel と同じく有効数字15桁で丸めて数える */
export const MAX_DECIMALS = 15;

const POW10 = Array.from({ length: MAX_DECIMALS + 1 }, (_, i) => 10 ** i);

/**
 * 数を表示するのに要る小数の桁数（有効数字15桁で丸め、末尾の0は数えない。上限15）。
 * 1.25 → 2、1 → 0、0.1 + 0.2（0.30000000000000004）→ 1、1/3 → 15
 */
export function fractionDigits(n: number): number {
  if (Number.isInteger(n) || !Number.isFinite(n)) return 0;
  const a = Math.abs(n);
  // 速い道：d 桁の10進数にいちばん近い数そのものなら d 桁（入力された値はほとんどこれで決まる）
  for (let d = 1; d <= MAX_DECIMALS && a < POW10[MAX_DECIMALS - d]!; d++) {
    if (Math.round(a * POW10[d]!) / POW10[d]! === a) return d;
  }
  // 計算の誤差を含む数など：有効数字15桁の10進数にして数える
  const s = a.toPrecision(MAX_DECIMALS);
  const e = s.indexOf("e");
  const mantissa = e < 0 ? s : s.slice(0, e);
  const exponent = e < 0 ? 0 : Number(s.slice(e + 1));
  const dot = mantissa.indexOf(".");
  const fraction = dot < 0 ? 0 : mantissa.slice(dot + 1).replace(/0+$/, "").length;
  return Math.min(MAX_DECIMALS, Math.max(0, fraction - exponent));
}

function numberFormat(decimals: number | null, thousands: boolean): Intl.NumberFormat {
  const key = `${decimals}:${thousands}`;
  let f = numberFormats.get(key);
  if (!f) {
    f = new Intl.NumberFormat("ja-JP", {
      useGrouping: thousands,
      minimumFractionDigits: decimals ?? 0,
      maximumFractionDigits: decimals ?? MAX_DECIMALS,
    });
    numberFormats.set(key, f);
  }
  return f;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function formatDate(days: number, format: ColumnFormat): string {
  const [y, m, d] = ymdFromDays(days);
  switch (format.datePattern) {
    case "yyyy/MM/dd":
      return `${y}/${pad2(m)}/${pad2(d)}`;
    case "yyyy-MM-dd":
      return `${y}-${pad2(m)}-${pad2(d)}`;
    case "yyyy年M月d日":
      return `${y}年${m}月${d}日`;
  }
}

/**
 * 値を表示用の文字列に直す。真偽値は TRUE / FALSE（グリッドはチェックボックスで描く）。
 * autoDecimals：小数の桁数が「自動」の数値の列で、列の中でいちばん長い小数の桁数（Table.autoDecimals）。
 * 渡すと、すべての値をその桁数で出して小数点の位置をそろえる（1 → 1.0000）
 */
export function formatValue(meta: ColumnMeta, raw: CellRaw, autoDecimals?: number): string {
  switch (meta.type) {
    case "text":
      return raw as string;
    case "number":
      return numberFormat(meta.format.decimals ?? autoDecimals ?? null, meta.format.thousands).format(raw as number);
    case "currency": {
      const c = CURRENCIES[meta.format.currency];
      const n = raw as number;
      const body = numberFormat(meta.format.decimals ?? c.decimals, true).format(Math.abs(n));
      return `${n < 0 ? "-" : ""}${c.symbol}${body}`;
    }
    case "date":
      return formatDate(raw as number, meta.format);
    case "boolean":
      return raw === 1 ? "TRUE" : "FALSE";
    case "choice":
      return meta.options.find((o) => o.id === raw)?.label ?? "";
  }
}

/** 編集を始めるときに入力欄へ入れる文字列。表示の丸めで値が変わらないよう、数は元の精度のまま出す */
export function editText(meta: ColumnMeta, raw: CellRaw): string {
  switch (meta.type) {
    case "number":
    case "currency":
      return String(raw);
    case "date": {
      const [y, m, d] = ymdFromDays(raw as number);
      return `${y}/${m}/${d}`;
    }
    default:
      return formatValue(meta, raw);
  }
}
