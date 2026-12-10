// 型ごとの値の扱い：入力された文字列を値に直す（parseInput）、値を表示用の文字列に直す（formatValue）、
// 編集を始めるときの文字列を作る（editText）。
//
// 列の中の値（CellRaw）は型によって次のように持つ：
//   テキスト：文字列 / 数値・通貨：数 / 日付：1970-01-01 からの日数 /
//   日時：1970-01-01 00:00 からのミリ秒（タイムゾーンを持たない「壁の時計」の時刻。Excel と同じ） / 真偽値：1 か 0 / 選択肢：選択肢の ID

import { CURRENCIES, DEFAULT_DATETIME_PATTERN, type ColumnFormat, type ColumnMeta, type DatePattern, type DatetimePattern } from "../../shared/schema";
import { textOverLimit, textTooLongMessage } from "../../shared/textLimit";
import { MAX_EXPONENT, MAX_FRACTION_DIGITS, MAX_INTEGER_DIGITS, MAX_SIGNIFICANT_DIGITS, parseExponent, parseNumber, plainNumber } from "../io/parseNumber";
import { msg } from "../../shared/i18n";

export type CellRaw = number | string;

export type ParseResult =
  | { ok: true; value: CellRaw | null }
  | { ok: false; message: string; notInChoices?: boolean; /** テキストが上限の文字数を超えた（そのときの文字数） */ tooLong?: number };

/**
 * 値を読むときの前提。currentYear は年のない日付（12/5）に補う年。
 * null なら年のない日付は読まない（ファイルを開くときなど。開いた年でデータが変わらないように）
 */
export type ParseContext = { currentYear: number | null };

/** セルへの入力・貼り付け・型の変更：年のない日付は今年とみなす（結果がその場で見えるため） */
export function defaultContext(): ParseContext {
  return { currentYear: new Date().getFullYear() };
}

/** CSV・Excel・表の貼り付けで開くとき：年のない日付は読まない（テキストのまま残して知らせる） */
export function fileContext(): ParseContext {
  return { currentYear: null };
}

/** 1日のミリ秒。日時の値は 1970-01-01 00:00 からのミリ秒で持つ */
export const MS_PER_DAY = 86_400_000;

// ---- 日付 ----

/** 年月日を日数に直す。存在しない日付（2026/2/30 など）は null */
export function daysFromYmd(year: number, month: number, day: number): number | null {
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (day > 28) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    const last = month === 2 ? (leap ? 29 : 28) : month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
    if (day > last) return null;
  }
  // Date を作らずに計算する（100万行の読み込みで何度も呼ぶため）。グレゴリオ暦の日数の公式（H. Hinnant の days_from_civil）
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146_097 + doe - 719_468;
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

/**
 * 日付として読む。年がなければ ctx.currentYear とみなす（null なら読まない）。
 * 時刻付きの値は読まない（時刻が失われるため）
 */
export function parseDate(input: string, ctx: ParseContext): number | null {
  const fast = parseYmdAscii(input, 0, input.length);
  if (fast !== undefined) return fast;
  const s = input.normalize("NFKC").trim();
  let m = DATE_YMD.exec(s) ?? DATE_YMD_JA.exec(s);
  if (m) return daysFromYmd(Number(m[1]), Number(m[2]), Number(m[3]));
  if (ctx.currentYear === null) return null;
  m = DATE_MD.exec(s) ?? DATE_MD_JA.exec(s);
  if (m) return daysFromYmd(ctx.currentYear, Number(m[1]), Number(m[2]));
  return null;
}

// ---- 日時 ----

/** 時刻の秒の小数の桁数の上限（ミリ秒まで）。これより細かい値は持てない */
export const MAX_SECOND_FRACTION_DIGITS = 3;

const TIME_COLON = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/;
const TIME_JA = /^(\d{1,2})時(?:(\d{1,2})分(?:(\d{1,2})秒)?)?$/;
const ZONE = /(Z|[+-]\d{2}(?::?\d{2})?)$/i;

/** 時・分・秒・ミリ秒を、その日の 0 時からのミリ秒に直す。ありえない時刻（25:00、10:60 など）は null */
function msOfDay(h: number, m: number, sec: number, ms = 0): number | null {
  if (h > 23 || m > 59 || sec > 59) return null;
  return ((h * 60 + m) * 60 + sec) * 1000 + ms;
}

/** 秒の小数（「.5」の「5」）をミリ秒にする。ミリ秒より細かい桁があれば null（黙って切り捨てないため） */
function fractionMs(digits: string | undefined): number | null {
  if (digits === undefined) return 0;
  if (digits.length > MAX_SECOND_FRACTION_DIGITS) return null;
  return Number(digits.padEnd(MAX_SECOND_FRACTION_DIGITS, "0"));
}

/** 時刻だけ（14:30、9:05:10、9:05:10.250、14時30分）を読む */
function parseTime(s: string): number | null {
  const m = TIME_COLON.exec(s) ?? TIME_JA.exec(s);
  if (!m) return null;
  const ms = fractionMs(m[4]);
  if (ms === null) return null;
  return msOfDay(Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0), ms);
}

/**
 * 半角の「年4桁・月・日 時:分[:秒[.ミリ秒]]」（2026-12-06 14:30:00、2026/12/6 9:05、2026-12-06T14:30:00.250）を、
 * 文字列を作らずに読む速い道。この形でなければ undefined（ふつうの読み方に任せる）。日時として正しくなければ null
 */
export function parseDatetimeAscii(text: string, start: number, end: number): number | null | undefined {
  // 日付の部分の終わり（空白か T）を探す
  let split = start + 8;
  while (split < end && split <= start + 10 && text.charCodeAt(split) !== 32 && text.charCodeAt(split) !== 84) split++;
  if (split >= end || split > start + 10) return undefined;
  const days = parseYmdAscii(text, start, split);
  if (days === undefined) return undefined;
  let i = split + 1;
  const parts = [0, 0, 0];
  let count = 0;
  let ms = 0;
  for (; count < 3; count++) {
    let n = 0;
    let digits = 0;
    for (; i < end; i++) {
      const d = text.charCodeAt(i) - 48;
      if (d < 0 || d > 9) break;
      n = n * 10 + d;
      digits++;
    }
    if (digits < 1 || digits > 2 || (count > 0 && digits !== 2)) return undefined;
    parts[count] = n;
    if (i >= end) {
      count++;
      break;
    }
    if (count === 2) {
      // 秒の小数（ミリ秒）。ミリ秒より細かい桁は持てないので、ふつうの読み方に任せる（そこで null になる）
      if (text.charCodeAt(i) !== 46) return undefined; // .
      i++;
      let fraction = 0;
      for (; i < end; i++) {
        const d = text.charCodeAt(i) - 48;
        if (d < 0 || d > 9) return undefined;
        if (fraction === MAX_SECOND_FRACTION_DIGITS) return undefined;
        ms = ms * 10 + d;
        fraction++;
      }
      if (fraction === 0) return undefined;
      for (let k = fraction; k < MAX_SECOND_FRACTION_DIGITS; k++) ms *= 10;
      count++;
      break;
    }
    if (text.charCodeAt(i) !== 58) return undefined; // :
    i++;
  }
  if (i !== end || count < 2) return undefined;
  if (days === null) return null;
  const time = msOfDay(parts[0]!, parts[1]!, parts[2]!, ms);
  return time === null ? null : days * MS_PER_DAY + time;
}

/**
 * 日時として読む。日付だけなら 0:00。年がなければ ctx.currentYear とみなす（null なら読まない）。値は 1970-01-01 00:00 からのミリ秒。
 * 秒の小数はミリ秒（3桁）まで。それより細かい値は読まない（黙って切り捨てないため）。
 * 「Z」や「+09:00」のようにタイムゾーンが付いた値は、このパソコンの時刻に直す
 */
export function parseDatetime(input: string, ctx: ParseContext): number | null {
  const fast = parseDatetimeAscii(input, 0, input.length);
  if (fast !== undefined) return fast;
  let s = input.normalize("NFKC").trim();
  const zone = /^\d{4}-\d{2}-\d{2}T/.test(s) ? ZONE.exec(s) : null;
  if (zone) s = s.slice(0, -zone[0].length);
  // 日付と時刻の境目（空白か T）
  const m = /^(\S+?)(?:[ T]+(.+))?$/.exec(s);
  if (!m) return null;
  const days = parseDate(m[1]!, ctx);
  if (days === null) return null;
  const time = m[2] === undefined ? 0 : parseTime(m[2].trim());
  if (time === null) return null;
  const local = days * MS_PER_DAY + time;
  if (!zone) return local;
  // タイムゾーン付き：その瞬間を、このパソコンの時刻（壁の時計）に直す
  const z = zone[0].toUpperCase();
  const offsetMinutes = z === "Z" ? 0 : (z[0] === "-" ? -1 : 1) * (Number(z.slice(1, 3)) * 60 + Number(z.replace(":", "").slice(3, 5) || 0));
  const instantMs = local - offsetMinutes * 60_000;
  return instantMs - new Date(instantMs).getTimezoneOffset() * 60_000;
}

/** 秒の小数の桁がミリ秒より細かいため、日時として読めないか（読めない理由を分けて伝えるため） */
export function finerThanMs(input: string): boolean {
  return /\d:\d{2}:\d{2}\.\d{4,}(?:Z|[+-]\d{2}(?::?\d{2})?)?$/i.test(input.normalize("NFKC").trim());
}

/** 日時の値（ミリ秒）を、年月日と時・分・秒・ミリ秒に分ける */
export function partsFromDatetime(value: number): { days: number; h: number; m: number; s: number; ms: number } {
  const days = Math.floor(value / MS_PER_DAY);
  const rest = value - days * MS_PER_DAY;
  const seconds = Math.floor(rest / 1000);
  return { days, h: Math.floor(seconds / 3600), m: Math.floor((seconds % 3600) / 60), s: seconds % 60, ms: rest % 1000 };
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

/**
 * 人が入れた数を読む（先頭の0も受け付ける）。
 * round：ファイルや型の変換では、桁の多い数を丸めて読む（numberParse.rounded で分かる）。
 * exponent：指数の形（6.674e-11）も読む（数値の列へのセルの入力と、型を数値に変えるとき）。
 * currency：通貨の決まり（小数10桁まで）で読む
 */
export function parseNumberInput(input: string, options: { round?: boolean; exponent?: boolean; currency?: boolean } = {}): number | null {
  const s = input.normalize("NFKC").trim();
  if (s === "") return null;
  if (options.exponent) {
    const e = parseExponent(s, options.round);
    if (e !== undefined) return Number.isNaN(e) ? null : e;
  }
  const n = parseNumber(s, 0, s.length, true, options.round, options.currency);
  return Number.isNaN(n) ? null : n;
}

/** 数値の列に持てる大きさか（指数が ±MAX_EXPONENT の内側）。連続データの入力などで、計算した数を確かめる */
export function numberInRange(v: number): boolean {
  if (!Number.isFinite(v)) return false;
  if (v === 0) return true;
  const exponent = Math.floor(Math.log10(Math.abs(v)));
  return exponent <= MAX_EXPONENT && exponent >= -MAX_EXPONENT;
}

const CURRENCY_PREFIX = /^(-?)\s*[¥$€]\s*/;
const YEN_SUFFIX = /\s*円$/;

/** 通貨として読む。記号（¥ $ €）と「円」と桁区切りを除いて数にする */
export function parseCurrency(input: string, round = false): { value: number; symbol: string | null } | null {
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
  const value = parseNumberInput(s, { round, currency: true });
  return value === null ? null : { value, symbol };
}

/**
 * 数として読めなかった入力が、桁の上限のせいか（どの上限か）。数の形でなければ null。
 * 「読めません」ではなく、上限と代わりの方法を伝えるために使う。
 * currency：通貨の決まり（小数10桁まで。指数の形は読まない）で調べる
 */
export function numberDigitsProblem(input: string, currency = false): "integer" | "fraction" | "total" | "exponent" | null {
  const s = input.normalize("NFKC").trim().replace(CURRENCY_PREFIX, "$1").replace(YEN_SUFFIX, "").replaceAll(",", "");
  const m = /^-?0*(\d*?)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(s);
  if (m === null || !/\d/.test(s)) return null;
  const integer = m[1]!.length;
  const fraction = (m[2] ?? "").replace(/0+$/, "");
  const total = integer > 0 ? integer + fraction.length : fraction.replace(/^0+/, "").length;
  if (m[3] !== undefined) {
    if (currency) return null;
    if (total > MAX_SIGNIFICANT_DIGITS) return "total";
    return numberInRange(Number(s)) ? null : "exponent";
  }
  if (integer > MAX_INTEGER_DIGITS) return "integer";
  if (currency && fraction.length > MAX_FRACTION_DIGITS) return "fraction";
  return total > MAX_SIGNIFICANT_DIGITS ? "total" : null;
}

/** 桁が多すぎる数を入れたときの知らせ（数の形でなければ null） */
function tooManyDigitsMessage(input: string, currency = false): string | null {
  switch (numberDigitsProblem(input, currency)) {
    case "integer":
      return currency ? msg.check.tooManyIntegerDigits(MAX_INTEGER_DIGITS, quote(input)) : msg.check.tooManyIntegerDigitsNumber(MAX_INTEGER_DIGITS, quote(input));
    case "fraction":
      return msg.check.tooManyFractionDigits(MAX_FRACTION_DIGITS, quote(input));
    case "total":
      return msg.check.tooManySignificantDigits(MAX_SIGNIFICANT_DIGITS, quote(input));
    case "exponent":
      return msg.check.exponentRange(MAX_EXPONENT, quote(input));
    default:
      return null;
  }
}

// ---- % ----

const PERCENT_SUFFIX = /\s*%$/;

/** % の数字（12.5）を値（0.125）にする。0.07 が 0.07000000000000001 にならないよう、有効数字15桁にそろえる */
export function fromPercent(n: number): number {
  return Number((n / 100).toPrecision(MAX_SIGNIFICANT_DIGITS));
}

/** 値（0.125）を % の数字（12.5）にする */
export function toPercent(v: number): number {
  return Number((v * 100).toPrecision(MAX_SIGNIFICANT_DIGITS));
}

/** 数値の列で見せる数（% の列なら % の数字） */
export function shownNumber(meta: ColumnMeta, v: number): number {
  return meta.type === "number" && meta.format.percent ? toPercent(v) : v;
}

/**
 * 「10%」（全角の ％ も）のように末尾に % があれば、% の数字として読んで値（0.1）にする。
 * asPercent なら % がなくても % の数字として読む（% の列で「10」と打ったら 10%）。
 * % として読まないときは undefined、読めなければ理由
 */
function parsePercent(input: string, asPercent: boolean): ParseResult | undefined {
  // ふつうの数の入力（大量の貼り付けも）では正規化をくり返さない
  if (!asPercent && !input.includes("%") && !input.includes("％")) return undefined;
  const s = input.normalize("NFKC").trim();
  const marked = PERCENT_SUFFIX.test(s);
  if (!marked && !asPercent) return undefined;
  const body = marked ? s.replace(PERCENT_SUFFIX, "") : s;
  const n = parseNumberInput(body);
  if (n === null) {
    const digits = tooManyDigitsMessage(body);
    return { ok: false, message: digits ?? msg.check.notNumber(quote(input)) };
  }
  return { ok: true, value: fromPercent(n) };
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
    case "text": {
      // 1セル10万字まで（入力・貼り付け・置換のどれもここを通る）
      const over = textOverLimit(input);
      return over === null ? { ok: true, value: input } : { ok: false, message: textTooLongMessage(over), tooLong: over };
    }
    case "number": {
      // 「10%」は 0.1。% の列では「10」も 10%（Excel と同じ。2026-12-09 に開発者が決めた）
      const percent = parsePercent(input, !!meta.format.percent);
      if (percent) return percent;
      const n = parseNumberInput(input, { exponent: true });
      if (n !== null) return { ok: true, value: n };
      return { ok: false, message: tooManyDigitsMessage(input) ?? msg.check.notNumber(quote(input)) };
    }
    case "currency": {
      const c = parseCurrency(input);
      if (c !== null) return { ok: true, value: c.value };
      return { ok: false, message: tooManyDigitsMessage(input, true) ?? msg.check.notCurrency(quote(input)) };
    }
    case "date": {
      const d = parseDate(input, ctx);
      return d === null
        ? { ok: false, message: msg.check.notDate(quote(input)) }
        : { ok: true, value: d };
    }
    case "datetime": {
      const d = parseDatetime(input, ctx);
      return d === null
        ? { ok: false, message: finerThanMs(input) ? msg.check.finerThanMs(quote(input)) : msg.check.notDateTime(quote(input)) }
        : { ok: true, value: d };
    }
    case "boolean": {
      const b = parseBoolean(input);
      return b === null
        ? { ok: false, message: msg.check.notBoolean(quote(input)) }
        : { ok: true, value: b };
    }
    case "choice": {
      const label = input.trim();
      const option = meta.options.find((o) => o.label === label);
      return option
        ? { ok: true, value: option.id }
        : { ok: false, message: msg.check.notInChoices(quote(input)), notInChoices: true };
    }
  }
}

// ---- 値 → 表示 ----

const numberFormats = new Map<string, Intl.NumberFormat>();

/** 表示する小数の桁数の上限。数える前に有効数字15桁で丸める。これより小数の多い値は、「自動」の列では指数の形で見せる */
export const MAX_DECIMALS = 10;

/** 整数の部分がこれ以上の値は、「自動」の列では指数の形で見せる（15桁を超える整数はそのままの形で入れられないため） */
const EXPONENT_FROM = 1e15;

/** これより小さく、小数が10桁に収まらない値は、「自動」の列では指数の形で見せる */
const EXPONENT_BELOW = 1e-5;

/** 指数の形の仮数の小数の桁数の上限（有効数字15桁） */
export const MAX_MANTISSA_DECIMALS = MAX_SIGNIFICANT_DIGITS - 1;

// 10の累乗（1e22 まで正確に表せる）
const POW10 = Array.from({ length: 23 }, (_, i) => 10 ** i);

/**
 * 数を表示するのに要る小数の桁数（有効数字15桁で丸め、末尾の0は数えない。上限10）。
 * 1.25 → 2、1 → 0、0.1 + 0.2（0.30000000000000004）→ 1、1/3 → 10
 */
export function fractionDigits(n: number): number {
  return Math.min(MAX_DECIMALS, fullFractionDigits(n));
}

/**
 * 「自動」の列で、指数の形で見せる値か。整数の部分が15桁を超える値と、0.00001 より小さく小数が10桁に収まらない値
 * （6.674e-11 など）。1/3 のような普通の大きさの数は、小数が多くても指数にしない（小数10桁までで見せる。Excel の「標準」と同じ考え）
 */
export function needsExponent(n: number): boolean {
  if (n === 0 || !Number.isFinite(n)) return false;
  const a = Math.abs(n);
  if (a >= EXPONENT_FROM) return true;
  if (a >= EXPONENT_BELOW) return false;
  const { exponent, significant } = decimalShape(a);
  return significant - 1 - exponent > MAX_DECIMALS;
}

/**
 * 正の数を有効数字15桁に丸めたときの、10進数の形（1.234e-7 なら exponent -7、significant 4。末尾の0は数えない）。
 * 100万行の列で数えるので、ふつうの大きさの数は文字にせず、10の累乗を掛けて数える
 */
function decimalShape(a: number): { exponent: number; significant: number } {
  if (a >= 1e-8 && a < 1e15) {
    let e: number;
    if (a >= 1) {
      e = 0;
      while (e < 14 && a >= POW10[e + 1]!) e++;
    } else {
      e = -1;
      while (e > -8 && a * POW10[-e]! < 1) e--;
    }
    let m = Math.round(a * POW10[MAX_SIGNIFICANT_DIGITS - 1 - e]!);
    // 丸めで桁が上がった（9.99… → 10.0…）
    if (m >= 1e15) {
      m = Math.round(m / 10);
      e++;
    }
    let significant = MAX_SIGNIFICANT_DIGITS;
    while (significant > 1 && m % 10 === 0) {
      m /= 10;
      significant--;
    }
    return { exponent: e, significant };
  }
  const s = a.toExponential(MAX_SIGNIFICANT_DIGITS - 1);
  const e = s.indexOf("e");
  return { exponent: Number(s.slice(e + 1)), significant: s.slice(0, e).replace(".", "").replace(/0+$/, "").length || 1 };
}

/** 指数の形で見せるときの、仮数の小数の桁数（有効数字15桁で丸め、末尾の0は数えない。6.674e-11 → 3、1e20 → 0） */
export function mantissaDigits(n: number): number {
  if (n === 0 || !Number.isFinite(n)) return 0;
  return Math.min(MAX_MANTISSA_DECIMALS, decimalShape(Math.abs(n)).significant - 1);
}

/** 有効数字15桁に丸めた数の、元に戻せる最短の指数の形（6.674e-11、1.5e+20） */
function shortestExponent(n: number): string {
  return Number(n.toPrecision(MAX_SIGNIFICANT_DIGITS)).toExponential();
}

/** 指数の形の文字（6.674E-11、1.50E+20。指数はいつも符号付きの2桁以上。Excel と同じ形） */
export function exponentText(n: number, decimals: number): string {
  const s = n.toExponential(Math.min(decimals, MAX_MANTISSA_DECIMALS));
  const e = s.indexOf("e");
  const sign = s[e + 1] === "-" ? "-" : "+";
  const digits = s.slice(e + 2);
  return `${s.slice(0, e)}E${sign}${digits.length < 2 ? `0${digits}` : digits}`;
}

/** 小数の桁数（上限なし）。有効数字15桁で丸め、末尾の0は数えない */
function fullFractionDigits(n: number): number {
  if (Number.isInteger(n) || !Number.isFinite(n)) return 0;
  const a = Math.abs(n);
  // 速い道：d 桁の10進数にいちばん近い数そのものなら d 桁（入力された値はほとんどこれで決まる）
  for (let d = 1; d <= MAX_DECIMALS && a < POW10[MAX_SIGNIFICANT_DIGITS - d]!; d++) {
    if (Math.round(a * POW10[d]!) / POW10[d]! === a) return d;
  }
  // 計算の誤差を含む数など：有効数字15桁の10進数にして数える
  const s = a.toPrecision(MAX_SIGNIFICANT_DIGITS);
  const e = s.indexOf("e");
  const mantissa = e < 0 ? s : s.slice(0, e);
  const exponent = e < 0 ? 0 : Number(s.slice(e + 1));
  const dot = mantissa.indexOf(".");
  const fraction = dot < 0 ? 0 : mantissa.slice(dot + 1).replace(/0+$/, "").length;
  return Math.max(0, fraction - exponent);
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

function pad3(n: number): string {
  return n < 10 ? `00${n}` : n < 100 ? `0${n}` : String(n);
}

/** 年月日と時刻を、表示の形（ISO 8601 の書き方。一部を省く形もある）にする */
function formatParts(pattern: DatePattern | DatetimePattern, y: number, mo: number, d: number, h = 0, m = 0, s = 0, ms = 0): string {
  switch (pattern) {
    case "yyyy":
      return String(y);
    case "yy":
      return pad2(((y % 100) + 100) % 100);
    case "yyyy-MM":
      return `${y}-${pad2(mo)}`;
    case "yy-MM":
      return `${pad2(((y % 100) + 100) % 100)}-${pad2(mo)}`;
    case "HH:mm:ss.SSS":
      return `${pad2(h)}:${pad2(m)}:${pad2(s)}.${pad3(ms)}`;
    case "HH:mm:ss":
      return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
    case "HH:mm":
      return `${pad2(h)}:${pad2(m)}`;
    case "yyyy-MM-dd HH:mm:ss.SSS":
      return `${y}-${pad2(mo)}-${pad2(d)} ${pad2(h)}:${pad2(m)}:${pad2(s)}.${pad3(ms)}`;
    case "yyyy-MM-dd HH:mm:ss":
      return `${y}-${pad2(mo)}-${pad2(d)} ${pad2(h)}:${pad2(m)}:${pad2(s)}`;
    case "yyyy-MM-dd HH:mm":
      return `${y}-${pad2(mo)}-${pad2(d)} ${pad2(h)}:${pad2(m)}`;
    default:
      return `${y}-${pad2(mo)}-${pad2(d)}`;
  }
}

export function formatDate(days: number, format: ColumnFormat): string {
  const [y, m, d] = ymdFromDays(days);
  return formatParts(format.datePattern, y, m, d);
}

export function formatDatetime(value: number, format: ColumnFormat): string {
  const { days, h, m, s, ms } = partsFromDatetime(value);
  const [y, mo, d] = ymdFromDays(days);
  return formatParts(format.datetimePattern ?? DEFAULT_DATETIME_PATTERN, y, mo, d, h, m, s, ms);
}

/** 日時を、読み込み直せる形（2026-12-06 14:30:00。ミリ秒があれば 2026-12-06 14:30:00.250）にする */
export function isoDatetime(value: number): string {
  const { days, h, m, s, ms } = partsFromDatetime(value);
  const [y, mo, d] = ymdFromDays(days);
  return `${y}-${pad2(mo)}-${pad2(d)} ${pad2(h)}:${pad2(m)}:${pad2(s)}${ms === 0 ? "" : `.${pad3(ms)}`}`;
}

/**
 * 値を表示用の文字列に直す。真偽値は TRUE / FALSE（グリッドはチェックボックスで描く）。
 * autoDecimals：小数の桁数が「自動」の数値の列で、列の中でいちばん長い小数の桁数（Table.autoDecimals。
 * 指数の形の列では仮数の小数の桁数）。渡すと、すべての値をその桁数で出して小数点の位置をそろえる（1 → 1.0000）。
 * autoExponent：列を指数の形で見せるか（Table.autoExponent）。列から決めないとき（undefined）は値ごとに決める
 */
export function formatValue(meta: ColumnMeta, raw: CellRaw, autoDecimals?: number, autoExponent?: boolean): string {
  switch (meta.type) {
    case "text":
      return raw as string;
    case "number": {
      const v = raw as number;
      if (!meta.format.percent) {
        const exponent = meta.format.exponent || (autoExponent ?? (meta.format.decimals === null && needsExponent(v)));
        if (exponent) return exponentText(v, meta.format.decimals ?? autoDecimals ?? mantissaDigits(v));
      }
      const f = numberFormat(meta.format.decimals ?? autoDecimals ?? null, meta.format.thousands);
      return meta.format.percent ? `${f.format(toPercent(raw as number))}%` : f.format(raw as number);
    }
    case "currency": {
      const c = CURRENCIES[meta.format.currency];
      const n = raw as number;
      const body = numberFormat(meta.format.decimals ?? c.decimals, true).format(Math.abs(n));
      return `${n < 0 ? "-" : ""}${c.symbol}${body}`;
    }
    case "date":
      return formatDate(raw as number, meta.format);
    case "datetime":
      return formatDatetime(raw as number, meta.format);
    case "boolean":
      return raw === 1 ? "TRUE" : "FALSE";
    case "choice":
      return meta.options.find((o) => o.id === raw)?.label ?? "";
  }
}

/**
 * 数値を、入力欄で読み直せる文字にする。ふつうは 1234.5 の形で、整数の部分が15桁を超える数と、
 * 小数が10桁を超える小さな数は、指数の形（6.674e-11。桁は元の数に戻せる最短）にする
 */
export function editNumber(n: number): string {
  return needsExponent(n) ? shortestExponent(n).replace("e+", "e") : plainNumber(n);
}

/** 編集を始めるときに入力欄へ入れる文字列。表示の丸めで値が変わらないよう、数は元の精度のまま出す */
export function editText(meta: ColumnMeta, raw: CellRaw): string {
  switch (meta.type) {
    case "number":
      // % の列は見えているとおり「10%」で出す（打ち直しても同じ値に読める）
      if (meta.format.percent) return `${plainNumber(toPercent(raw as number))}%`;
      return editNumber(raw as number);
    case "currency":
      // 1e21 のような指数の形にしない（入力欄で読み直せなくなるため）
      return plainNumber(raw as number);
    case "date": {
      // 表示の形が年だけなどでも、全部の値を ISO の形で出す（確定しても月日が消えないように）
      const [y, m, d] = ymdFromDays(raw as number);
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
    case "datetime": {
      // 秒・ミリ秒は 0 でなければ出す（入力し直しても値が変わらないように）
      const { days, h, m, s, ms } = partsFromDatetime(raw as number);
      const [y, mo, d] = ymdFromDays(days);
      const seconds = ms !== 0 ? `:${pad2(s)}.${pad3(ms)}` : s !== 0 ? `:${pad2(s)}` : "";
      return `${y}-${pad2(mo)}-${pad2(d)} ${pad2(h)}:${pad2(m)}${seconds}`;
    }
    default:
      return formatValue(meta, raw);
  }
}
