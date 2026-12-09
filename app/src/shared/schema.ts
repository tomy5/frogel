// 列の定義（型・書式・選択肢）。画面側と Worker の両方から使う。

export type ColumnType = "text" | "number" | "currency" | "date" | "datetime" | "boolean" | "choice";

export const COLUMN_TYPES: readonly ColumnType[] = ["text", "number", "currency", "date", "datetime", "boolean", "choice"];

export const TYPE_LABELS: Record<ColumnType, string> = {
  text: "テキスト",
  number: "数値",
  currency: "通貨",
  date: "日付",
  datetime: "日時",
  boolean: "真偽値",
  choice: "選択肢",
};

export type CurrencyCode = "JPY" | "USD" | "EUR";

export const CURRENCIES: Record<CurrencyCode, { symbol: string; label: string; decimals: number }> = {
  JPY: { symbol: "¥", label: "円（¥）", decimals: 0 },
  USD: { symbol: "$", label: "米ドル（$）", decimals: 2 },
  EUR: { symbol: "€", label: "ユーロ（€）", decimals: 2 },
};

// 日付・日時の表示の形は ISO 8601 の書き方（年-月-日 時:分:秒）だけにする。書き方がいくつもあると混乱を招くため、
// 正しいやり方を1つにする（日本語でしか読めない「2026年12月6日」や、国で読み方が変わる「12/06/2026」も置かない）。
// 年だけ・年月だけ・時刻だけのように一部を省く形は選べる（省いても値はそのまま。コピーと書き出しは全部の値を書く）
export type DatePattern = "yyyy-MM-dd" | "yyyy-MM" | "yy-MM" | "yyyy" | "yy";

export type DatetimePattern =
  | "yyyy-MM-dd HH:mm"
  | "yyyy-MM-dd HH:mm:ss"
  | "yyyy-MM"
  | "yy-MM"
  | "yyyy"
  | "yy"
  | "HH:mm:ss"
  | "HH:mm";

/** 列の設定で並べる順と、まとまり */
export const DATE_PATTERN_GROUPS: readonly { label: string; patterns: readonly DatePattern[] }[] = [
  { label: "年月日", patterns: ["yyyy-MM-dd"] },
  { label: "年・年月", patterns: ["yyyy-MM", "yy-MM", "yyyy", "yy"] },
];
export const DATETIME_PATTERN_GROUPS: readonly { label: string; patterns: readonly DatetimePattern[] }[] = [
  { label: "年月日と時刻", patterns: ["yyyy-MM-dd HH:mm", "yyyy-MM-dd HH:mm:ss"] },
  { label: "年・年月", patterns: ["yyyy-MM", "yy-MM", "yyyy", "yy"] },
  { label: "時刻だけ", patterns: ["HH:mm:ss", "HH:mm"] },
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

/** 書式。型ごとに使う項目だけを見る（数値：decimals・thousands・percent、通貨：currency・decimals、日付：datePattern、日時：datetimePattern） */
export type ColumnFormat = {
  /** 小数の桁数。null は「自動」（数値の列は、列の中でいちばん長い小数の桁数にそろえる。通貨は通貨ごとの桁数） */
  decimals: number | null;
  /** 3桁ごとの桁区切り */
  thousands: boolean;
  /** 数値を % で見せる（値 0.1 を 10% と出す。値はそのまま。小数の桁数は % の数字の桁数）。ないときは % にしない */
  percent?: boolean;
  /** % の列で、セルに 0〜100% のバーを敷く（見た目だけ。% でない列では使わない） */
  bar?: boolean;
  currency: CurrencyCode;
  datePattern: DatePattern;
  /** 前に保存したブックの列にはない（そのときは DEFAULT_FORMAT の形で出す） */
  datetimePattern?: DatetimePattern;
};

export const DEFAULT_FORMAT: ColumnFormat = {
  decimals: null,
  // 初めは区切らない（年の 2026 が 2,026 にならないように。表示タブの「桁区切り」で付けられる。2026-12-09 に利用者が決めた）
  thousands: false,
  currency: "JPY",
  datePattern: "yyyy-MM-dd",
  datetimePattern: DEFAULT_DATETIME_PATTERN,
};

export type ChoiceColor = "gray" | "blue" | "green" | "orange" | "red" | "purple" | "teal" | "pink";

/** 選択肢の色。文字色は背景に対して 4.5:1 以上のコントラストを保つ */
export const CHOICE_COLORS: Record<ChoiceColor, { background: string; text: string; label: string }> = {
  gray: { background: "#EAEEF2", text: "#24292F", label: "灰" },
  blue: { background: "#DBEAFE", text: "#1E3A8A", label: "青" },
  green: { background: "#DCFCE7", text: "#14532D", label: "緑" },
  orange: { background: "#FFEDD5", text: "#7C2D12", label: "橙" },
  red: { background: "#FEE2E2", text: "#7F1D1D", label: "赤" },
  purple: { background: "#EDE9FE", text: "#4C1D95", label: "紫" },
  teal: { background: "#CCFBF1", text: "#134E4A", label: "青緑" },
  pink: { background: "#FCE7F3", text: "#831843", label: "桃" },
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
  switch (kind) {
    case "sum":
      return "合計";
    case "average":
      return "平均";
    case "median":
      return "中央値";
    case "min":
      return dated ? "いちばん前" : "最小";
    case "max":
      return dated ? "いちばん後" : "最大";
    case "count":
      return "件数";
    case "empty":
      return "空の数";
    case "distinct":
      return "種類の数";
    case "true":
      return "TRUE の数";
    case "false":
      return "FALSE の数";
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

export const MIN_COLUMN_WIDTH = 48;
export const MAX_COLUMN_WIDTH = 1200;

/** 右寄せで表示する型 */
export function isRightAligned(type: ColumnType): boolean {
  return type === "number" || type === "currency";
}
