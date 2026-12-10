// 列の定義（型・書式・選択肢）。画面側と Worker の両方から使う。

import { msg } from "./i18n";

export type ColumnType = "text" | "number" | "currency" | "date" | "datetime" | "boolean" | "choice";

export const COLUMN_TYPES: readonly ColumnType[] = ["text", "number", "currency", "date", "datetime", "boolean", "choice"];

/** 型の名前。画面の言語で変わる（読むたびに今の言語の表 msg.types から引く） */
export const TYPE_LABELS: Readonly<Record<ColumnType, string>> = Object.defineProperties(
  {} as Record<ColumnType, string>,
  Object.fromEntries(COLUMN_TYPES.map((t) => [t, { get: () => msg.types[t], enumerable: true }])),
);

export type CurrencyCode = "JPY" | "USD" | "EUR";

export const CURRENCIES: Record<CurrencyCode, { symbol: string; label: string; decimals: number }> = {
  JPY: { symbol: "¥", get label() { return msg.schema.currencies.JPY; }, decimals: 0 },
  USD: { symbol: "$", get label() { return msg.schema.currencies.USD; }, decimals: 2 },
  EUR: { symbol: "€", get label() { return msg.schema.currencies.EUR; }, decimals: 2 },
};

// 日付・日時の表示の形は ISO 8601 の書き方（年-月-日 時:分:秒）だけにする。書き方がいくつもあると混乱を招くため、
// 正しいやり方を1つにする（日本語でしか読めない「2026年12月6日」や、国で読み方が変わる「12/06/2026」も置かない）。
// 年だけ・年月だけ・時刻だけのように一部を省く形は選べる（省いても値はそのまま。コピーと書き出しは全部の値を書く）
export type DatePattern = "yyyy-MM-dd" | "yyyy-MM" | "yy-MM" | "yyyy" | "yy";

export type DatetimePattern =
  | "yyyy-MM-dd HH:mm"
  | "yyyy-MM-dd HH:mm:ss"
  | "yyyy-MM-dd HH:mm:ss.SSS"
  | "yyyy-MM"
  | "yy-MM"
  | "yyyy"
  | "yy"
  | "HH:mm:ss.SSS"
  | "HH:mm:ss"
  | "HH:mm";

/** 列の設定で並べる順と、まとまり */
export const DATE_PATTERN_GROUPS: readonly { label: string; patterns: readonly DatePattern[] }[] = [
  { get label() { return msg.schema.patternGroups.date; }, patterns: ["yyyy-MM-dd"] },
  { get label() { return msg.schema.patternGroups.yearMonth; }, patterns: ["yyyy-MM", "yy-MM", "yyyy", "yy"] },
];
export const DATETIME_PATTERN_GROUPS: readonly { label: string; patterns: readonly DatetimePattern[] }[] = [
  { get label() { return msg.schema.patternGroups.dateTime; }, patterns: ["yyyy-MM-dd HH:mm", "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd HH:mm:ss.SSS"] },
  { get label() { return msg.schema.patternGroups.yearMonth; }, patterns: ["yyyy-MM", "yy-MM", "yyyy", "yy"] },
  { get label() { return msg.schema.patternGroups.timeOnly; }, patterns: ["HH:mm:ss.SSS", "HH:mm:ss", "HH:mm"] },
];

/** 日時の初めの形（前に保存した、日時の形の設定がない列もこの形で出す） */
export const DEFAULT_DATETIME_PATTERN: DatetimePattern = "yyyy-MM-dd HH:mm";

export const DATE_PATTERNS: readonly DatePattern[] = DATE_PATTERN_GROUPS.flatMap((g) => g.patterns);
export const DATETIME_PATTERNS: readonly DatetimePattern[] = DATETIME_PATTERN_GROUPS.flatMap((g) => g.patterns);

/**
 * 前の版で使えた、今はない形と、置き換える形。保存したブックやファイルにあれば、開くときに置き換える。
 * 変わるのは見た目だけで、値はそのまま
 */
const RETIRED_DATE_PATTERNS: Readonly<Record<string, DatePattern>> = {
  "yyyy年M月d日": "yyyy-MM-dd",
  "yyyy/MM/dd": "yyyy-MM-dd",
};
const RETIRED_DATETIME_PATTERNS: Readonly<Record<string, DatetimePattern>> = {
  "yyyy年M月d日 H:mm": "yyyy-MM-dd HH:mm",
  "yyyy/MM/dd HH:mm": "yyyy-MM-dd HH:mm",
  "yyyy/MM/dd HH:mm:ss": "yyyy-MM-dd HH:mm:ss",
};

/** 書式の日付・日時の形が、前の版の今はない形なら、置き換えた書式を返す（そうでなければそのまま） */
export function upgradeFormat(format: ColumnFormat): ColumnFormat {
  const date = Object.hasOwn(RETIRED_DATE_PATTERNS, format.datePattern) ? RETIRED_DATE_PATTERNS[format.datePattern] : undefined;
  const datetime =
    format.datetimePattern !== undefined && Object.hasOwn(RETIRED_DATETIME_PATTERNS, format.datetimePattern)
      ? RETIRED_DATETIME_PATTERNS[format.datetimePattern]
      : undefined;
  if (!date && !datetime) return format;
  return { ...format, ...(date && { datePattern: date }), ...(datetime && { datetimePattern: datetime }) };
}

/** 前の版の形も含めて、日付・日時の形として読めるか（ファイルを開くときの確かめ） */
export function isKnownDatePattern(p: unknown): boolean {
  return DATE_PATTERNS.includes(p as DatePattern) || (typeof p === "string" && Object.hasOwn(RETIRED_DATE_PATTERNS, p));
}
export function isKnownDatetimePattern(p: unknown): boolean {
  return DATETIME_PATTERNS.includes(p as DatetimePattern) || (typeof p === "string" && Object.hasOwn(RETIRED_DATETIME_PATTERNS, p));
}

/** 書式。型ごとに使う項目だけを見る（数値：decimals・thousands・percent・exponent、通貨：currency・decimals、日付：datePattern、日時：datetimePattern） */
export type ColumnFormat = {
  /** 小数の桁数。null は「自動」（数値の列は、列の中でいちばん長い小数の桁数にそろえる。通貨は通貨ごとの桁数） */
  decimals: number | null;
  /** 3桁ごとの桁区切り */
  thousands: boolean;
  /** 数値を % で見せる（値 0.1 を 10% と出す。値はそのまま。小数の桁数は % の数字の桁数）。ないときは % にしない */
  percent?: boolean;
  /**
   * 数値を指数の形（6.674E-11）で見せる。小数の桁数は仮数の小数の桁数。% の列では使わない。ないときは、
   * 小数の桁数が「自動」の列で、小数が10桁を超える値か整数の部分が15桁を超える値があるときだけ指数の形にする
   */
  exponent?: boolean;
  /** % の列で、セルに 0〜100% のバーを敷く（見た目だけ。% でない列では使わない） */
  bar?: boolean;
  currency: CurrencyCode;
  datePattern: DatePattern;
  /** 前に保存したブックの列にはない（そのときは DEFAULT_FORMAT の形で出す） */
  datetimePattern?: DatetimePattern;
};

export const DEFAULT_FORMAT: ColumnFormat = {
  decimals: null,
  // 初めは区切らない（年の 2026 が 2,026 にならないように。ホームタブの「桁区切り」で付けられる。2026-12-09 に開発者が決めた）
  thousands: false,
  currency: "JPY",
  datePattern: "yyyy-MM-dd",
  datetimePattern: DEFAULT_DATETIME_PATTERN,
};

export type ChoiceColor = "gray" | "blue" | "green" | "orange" | "red" | "purple" | "teal" | "pink";

/** 選択肢の色。文字色は背景に対して 4.5:1 以上のコントラストを保つ */
export const CHOICE_COLORS: Record<ChoiceColor, { background: string; text: string; label: string }> = {
  gray: { background: "#EAEEF2", text: "#24292F", get label() { return msg.schema.colors.gray; } },
  blue: { background: "#DBEAFE", text: "#1E3A8A", get label() { return msg.schema.colors.blue; } },
  green: { background: "#DCFCE7", text: "#14532D", get label() { return msg.schema.colors.green; } },
  orange: { background: "#FFEDD5", text: "#7C2D12", get label() { return msg.schema.colors.orange; } },
  red: { background: "#FEE2E2", text: "#7F1D1D", get label() { return msg.schema.colors.red; } },
  purple: { background: "#EDE9FE", text: "#4C1D95", get label() { return msg.schema.colors.purple; } },
  teal: { background: "#CCFBF1", text: "#134E4A", get label() { return msg.schema.colors.teal; } },
  pink: { background: "#FCE7F3", text: "#831843", get label() { return msg.schema.colors.pink; } },
};

export const CHOICE_COLOR_ORDER: readonly ChoiceColor[] = ["blue", "green", "orange", "purple", "teal", "pink", "red", "gray"];

/** 1列に持てる選択肢の数の上限 */
export const MAX_CHOICES = 1000;

export type ChoiceOption = { id: number; label: string; color: ChoiceColor };

export type ColumnMeta = {
  id: string;
  name: string;
  type: ColumnType;
  format: ColumnFormat;
  /** 選択肢の列のときだけ使う */
  options: ChoiceOption[];
  /** 列幅（px） */
  width: number;
  /**
   * 型を入力した値から決める列（新しく作った列）。列が空のあいだは、最初に入った値で型を決め直す。
   * 利用者が型を選んだら false にする。CSV から読み込んだ列は読み込むときに型を確かめているので持たない
   */
  autoType?: boolean;
  /**
   * 上の行と同じ値を表示しない（見た目だけで、値はそのまま）。この列の値だけで決め、左右の列は見ない
   */
  hideRepeats?: boolean;
  /**
   * 計算列の数式（[列名] で書いた元の文字。先頭の「=」は付けない）。あれば値は数式で計算し、セルは直接書き換えられない。
   * 型は数式の結果の型になる
   */
  formula?: string;
  /** 表の下の集計行に出す集計（ない列は出さない）。列の型で選べるもの（summaryKindsFor）だけ */
  summary?: SummaryKind;
  /**
   * 表の下の集計行に出す集計の式（SUM([金額], [支店] = "東京") など。先頭の「=」は付けない）。summary とどちらか1つだけ。
   * 列は集計の関数の中にしか書けず、見えている行（絞り込み中は条件に合う行）を集める
   */
  summaryFormula?: string;
};

/** 集計行の集計の種類 */
export type SummaryKind = "sum" | "average" | "median" | "min" | "max" | "count" | "empty" | "distinct" | "true" | "false";

export const SUMMARY_KINDS: readonly SummaryKind[] = ["sum", "average", "median", "min", "max", "count", "empty", "distinct", "true", "false"];

/** 集計の名前。日付・日時の min・max は「いちばん前」「いちばん後」と呼ぶ */
export function summaryLabel(kind: SummaryKind, type: ColumnType): string {
  const dated = type === "date" || type === "datetime";
  const S = msg.schema.summary;
  switch (kind) {
    case "sum":
      return S.sum;
    case "average":
      return S.average;
    case "median":
      return S.median;
    case "min":
      return dated ? S.earliest : S.min;
    case "max":
      return dated ? S.latest : S.max;
    case "count":
      return S.count;
    case "empty":
      return S.empty;
    case "distinct":
      return S.distinct;
    case "true":
      return S.true;
    case "false":
      return S.false;
  }
}

/** 列の型で選べる集計（メニューの順） */
export function summaryKindsFor(type: ColumnType): readonly SummaryKind[] {
  switch (type) {
    case "number":
    case "currency":
      return ["sum", "average", "median", "min", "max", "count", "empty"];
    case "date":
    case "datetime":
      return ["min", "median", "max", "count", "empty"];
    case "text":
    case "choice":
      return ["count", "empty", "distinct"];
    case "boolean":
      return ["true", "false", "empty"];
  }
}

/** 1つのテーブルに持てる列の数の上限 */
export const MAX_COLUMNS = 1000;

export function defaultWidth(type: ColumnType): number {
  return type === "text" || type === "datetime" ? 160 : 120;
}

/**
 * 見出しに列名が切れずに収まる列の幅（新しく作る列の幅を、名前に合わせて広げるのに使う。Column1・Colonne1 など）。
 * 計算エンジン（Worker）は文字の幅を測れないので、見出しの文字（600 13px）の幅を、全角の字は 13px、それ以外は 8px と見積もる。
 * 見出しの左の余白と型のアイコン（10 + 24px）と、右の並べ替え・集計のボタン2つ（52px）の分を足す（grid/GridView.ts の
 * cellPaddingX・TYPE_ICON_SPACE・SORT_BUTTON・SORT_MARGIN。変えたらここも直す）
 */
export function headerFitWidth(name: string, min: number): number {
  let text = 0;
  for (const ch of name) text += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 13 : 8;
  const width = 10 + 24 + text + 52 + 1;
  return Math.min(MAX_COLUMN_WIDTH, Math.max(min, Math.ceil(width / 10) * 10));
}

export const MIN_COLUMN_WIDTH = 48;
export const MAX_COLUMN_WIDTH = 1200;

/** 右寄せで表示する型 */
export function isRightAligned(type: ColumnType): boolean {
  return type === "number" || type === "currency";
}
