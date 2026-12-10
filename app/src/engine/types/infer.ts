// CSV の先頭の値から列の型を推定する。推定した型は読み込む前にユーザーへ見せ、確認してもらう。

import {
  CHOICE_COLOR_ORDER,
  DEFAULT_FORMAT,
  type ChoiceOption,
  type ColumnFormat,
  type ColumnType,
  type CurrencyCode,
} from "../../shared/schema";
import { parseNumber } from "../io/parseNumber";
import { parseBoolean, parseCurrency, parseDate, parseDatetime, type ParseContext } from "./values";

/** yearless：年のない日付（12/5）があるため、日付にせずテキストにした列（ファイルを開くとき。知らせに使う） */
/** assumedCurrency：「¥」（円と人民元）・「$」（米ドルとほかの国のドル）のように通貨が1つに決まらない記号から、円・米ドルとして読んだ列（知らせに使う） */
export type Inferred = { type: ColumnType; format: ColumnFormat; options: ChoiceOption[]; yearless?: true; assumedCurrency?: true };

/** 通貨が1つに決まらない記号。読むときは円・米ドルとし、そう読んだことを知らせる */
const AMBIGUOUS_SYMBOLS = new Set(["¥", "$"]);

/** 年を補えば日付・日時として読める値か（年はなんでもよい。読めるかを見るだけ） */
const ANY_YEAR: ParseContext = { currentYear: 2000 };

/** 選択肢とみなす値の種類の上限 */
export const CHOICE_MAX_DISTINCT = 20;
/** 選択肢とみなす値の長さの上限 */
const CHOICE_MAX_LENGTH = 30;

function isStrictNumber(s: string): boolean {
  const t = s.trim();
  // 小数の桁が多い数（ほかのツールの計算結果など）も数とみなす。読み込むときに丸めて知らせる
  return t !== "" && !Number.isNaN(parseNumber(t, 0, t.length, false, true));
}

const PERCENT_VALUE = /^[^%]+%$/;

/** 値に付いた通貨の記号から通貨を決める（読み込みで、列の通貨と違う記号を見つけるためにも使う） */
export const SYMBOL_TO_CURRENCY: Record<string, CurrencyCode> = { "¥": "JPY", 円: "JPY", $: "USD", "€": "EUR" };

/** 選択肢の一覧を作る（出てきた順。色は順に割り当てる） */
export function makeOptions(labels: Iterable<string>): ChoiceOption[] {
  const options: ChoiceOption[] = [];
  for (const label of labels) {
    options.push({ id: options.length + 1, label, color: CHOICE_COLOR_ORDER[options.length % CHOICE_COLOR_ORDER.length]! });
  }
  return options;
}

/**
 * 値（空欄は含めない）から型を推定する。判定の順：
 * 真偽値 → 数値 → 通貨 → 日付 → 日時 → 選択肢 → テキスト
 */
export function inferType(values: readonly string[], ctx: ParseContext): Inferred {
  const result = (type: ColumnType, format: Partial<ColumnFormat> = {}, options: ChoiceOption[] = []): Inferred => ({
    type,
    format: { ...DEFAULT_FORMAT, ...format },
    options,
  });
  if (values.length === 0) return result("text");

  // 0 と 1 だけの列は数値とみなす（真偽値にするのは、はい／✓ などの言葉があるとき）
  const allBoolean = values.every((v) => parseBoolean(v) !== null);
  if (allBoolean && values.some((v) => !/^\s*[01]\s*$/.test(v))) return result("boolean");

  if (values.every(isStrictNumber)) return result("number");
  // どの値も「12.5%」の形なら、% で見せる数値の列（値は 0.125）
  if (values.every((v) => PERCENT_VALUE.test(v.normalize("NFKC").trim()) && isStrictNumber(v.normalize("NFKC").trim().replace(/\s*%$/, "")))) {
    return result("number", { percent: true });
  }

  let symbol: string | null = null;
  let sawSymbol = false;
  const allCurrency = values.every((v) => {
    if (isStrictNumber(v)) return true;
    const c = parseCurrency(v, true);
    if (!c || c.symbol === null) return false;
    sawSymbol = true;
    symbol ??= c.symbol;
    return SYMBOL_TO_CURRENCY[c.symbol] === SYMBOL_TO_CURRENCY[symbol];
  });
  if (allCurrency && sawSymbol) {
    const currency = SYMBOL_TO_CURRENCY[symbol!] ?? "JPY";
    // 「¥」と「円」が混ざっていれば円に決まる。「¥」「$」だけのときは、そう読んだことを知らせる
    const sure = values.some((v) => { const s = parseCurrency(v, true)?.symbol; return s != null && !AMBIGUOUS_SYMBOLS.has(s); });
    return { ...result("currency", { currency }), ...(!sure && { assumedCurrency: true as const }) };
  }

  if (values.every((v) => parseDate(v, ctx) !== null)) return result("date");
  // 日付だけの値と時刻付きの値が混ざっていれば日時（日付だけの値は 0:00）
  if (values.every((v) => parseDatetime(v, ctx) !== null)) return result("datetime");
  // 年のない日付（12/5）は、ファイルを開くときは読まない：開いた年でデータが変わり、月/日と日/月の読み方も国で違うため。
  // テキストのまま残し、知らせて型の変更（今年として読む）を勧める
  if (ctx.currentYear === null && values.every((v) => parseDatetime(v, ANY_YEAR) !== null)) {
    return { ...result("text"), yearless: true };
  }

  const distinct = new Set<string>();
  let choiceLike = true;
  for (const v of values) {
    const label = v.trim();
    if (label.length > CHOICE_MAX_LENGTH || /[\r\n]/.test(label)) {
      choiceLike = false;
      break;
    }
    distinct.add(label);
    if (distinct.size > CHOICE_MAX_DISTINCT) {
      choiceLike = false;
      break;
    }
  }
  // 同じ値がくり返し出てくる列だけを選択肢にする（値の種類が件数の半分以下）
  if (choiceLike && values.length >= 4 && distinct.size * 2 <= values.length) {
    return result("choice", {}, makeOptions(distinct));
  }
  return result("text");
}
