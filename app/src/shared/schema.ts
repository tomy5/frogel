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

// 日付・日時の表示の形。日本語でしか読めない形（2026年12月6日）は置かない（日本語以外の人にも使えるように）
export type DatePattern = "yyyy-MM-dd" | "yyyy/MM/dd";

export const DATE_PATTERNS: readonly DatePattern[] = ["yyyy-MM-dd", "yyyy/MM/dd"];

export type DatetimePattern = "yyyy-MM-dd HH:mm" | "yyyy/MM/dd HH:mm" | "yyyy/MM/dd HH:mm:ss";

export const DATETIME_PATTERNS: readonly DatetimePattern[] = ["yyyy-MM-dd HH:mm", "yyyy/MM/dd HH:mm", "yyyy/MM/dd HH:mm:ss"];

/**
 * 前の版で使えた、今はない形（年月日）。保存したブックやファイルにあれば、開くときに初めの形（ハイフン区切り）にする。
 * 変わるのは見た目だけで、値はそのまま
 */
const RETIRED_DATE_PATTERNS: readonly string[] = ["yyyy年M月d日"];
const RETIRED_DATETIME_PATTERNS: readonly string[] = ["yyyy年M月d日 H:mm"];

/** 書式の日付・日時の形が、前の版の今はない形なら、初めの形にした書式を返す（そうでなければそのまま） */
export function upgradeFormat(format: ColumnFormat): ColumnFormat {
  const date = RETIRED_DATE_PATTERNS.includes(format.datePattern);
  const datetime = format.datetimePattern !== undefined && RETIRED_DATETIME_PATTERNS.includes(format.datetimePattern);
  if (!date && !datetime) return format;
  return {
    ...format,
    ...(date && { datePattern: DEFAULT_FORMAT.datePattern }),
    ...(datetime && { datetimePattern: DEFAULT_FORMAT.datetimePattern }),
  };
}

/** 前の版の形も含めて、日付・日時の形として読めるか（ファイルを開くときの確かめ） */
export function isKnownDatePattern(p: unknown): boolean {
  return DATE_PATTERNS.includes(p as DatePattern) || RETIRED_DATE_PATTERNS.includes(p as string);
}
export function isKnownDatetimePattern(p: unknown): boolean {
  return DATETIME_PATTERNS.includes(p as DatetimePattern) || RETIRED_DATETIME_PATTERNS.includes(p as string);
}

/** 書式。型ごとに使う項目だけを見る（数値：decimals・thousands、通貨：currency・decimals、日付：datePattern、日時：datetimePattern） */
export type ColumnFormat = {
  /** 小数の桁数。null は「自動」（数値の列は、列の中でいちばん長い小数の桁数にそろえる。通貨は通貨ごとの桁数） */
  decimals: number | null;
  /** 3桁ごとの桁区切り */
  thousands: boolean;
  currency: CurrencyCode;
  datePattern: DatePattern;
  /** 前に保存したブックの列にはない（そのときは DEFAULT_FORMAT の形で出す） */
  datetimePattern?: DatetimePattern;
};

export const DEFAULT_FORMAT: ColumnFormat = {
  decimals: null,
  thousands: true,
  currency: "JPY",
  datePattern: "yyyy-MM-dd",
  datetimePattern: "yyyy-MM-dd HH:mm",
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
   * 上の行と同じ値を表示しない（見た目だけで、値はそのまま）。左にこの設定の列があるときは、
   * その列も上の行と同じときだけ隠す（左の列で値が変わったら、改めて表示する）
   */
  hideRepeats?: boolean;
};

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
