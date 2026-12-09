// 列の型のアイコン（Power Query にならう）。表の見出し（Canvas）と、型を選ぶメニュー・列の設定・ヘルプ（React の SVG）の
// 両方で同じ形を使うため、形をここに1か所で決める。DOM にも React にも依存しない。
//
// - テキスト：ABC　数値：1.2　通貨：その列の通貨記号（¥ $ €）　型が未決定：ABC と 123 を上下に
// - 計算列：fx（数式の結果の型は名前に添える）
// - 日付：カレンダー　日時：カレンダーと時計　真偽値：チェックの付いた四角　選択肢：札
// 言葉を使わないので、日本語を読まない人にも同じように伝わる。名前はマウスを乗せると出す。

import { CURRENCIES, TYPE_LABELS, type ColumnType, type CurrencyCode } from "../shared/schema";
import { msg } from "../shared/i18n";

/**
 * 型のアイコンの種類。"auto" は型がまだ決まっていない列（最初の値で決める）。
 * "formula" は計算列（型は数式の結果で決まる。値の型の名前はマウスを乗せると出す）
 */
export type TypeIconKind = ColumnType | "auto" | "formula";

export type TypeIconSpec =
  /** 文字のアイコン。lines が2つなら上下に小さく並べる */
  | { kind: "text"; lines: string[] }
  /** 線のアイコン（24×24 の枠の SVG のパス。線で描く） */
  | { kind: "path"; paths: string[] };

const CALENDAR = [
  "M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z",
  "M4 10h16",
  "M8.5 3v4",
  "M15.5 3v4",
];

const CALENDAR_CLOCK = [
  "M11 20H5.5A1.5 1.5 0 0 1 4 18.5v-12A1.5 1.5 0 0 1 5.5 5h11A1.5 1.5 0 0 1 18 6.5V10",
  "M4 9.5h14",
  "M8 3v4",
  "M14 3v4",
  "M12 17.5a5 5 0 1 0 10 0a5 5 0 1 0-10 0",
  "M17 15.5v2l1.5 1.2",
];

const CHECKBOX = ["M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z", "M8.5 12.5l2.5 2.5 4.5-5.5"];

const TAG = ["M3.5 11.6V5a1.5 1.5 0 0 1 1.5-1.5h6.6l9 9a1.5 1.5 0 0 1 0 2.1l-6.5 6.5a1.5 1.5 0 0 1-2.1 0z", "M8 8h.01"];

export function typeIconSpec(kind: TypeIconKind, currency: CurrencyCode = "JPY"): TypeIconSpec {
  switch (kind) {
    case "text":
      return { kind: "text", lines: ["ABC"] };
    case "number":
      return { kind: "text", lines: ["1.2"] };
    case "currency":
      return { kind: "text", lines: [CURRENCIES[currency].symbol] };
    case "date":
      return { kind: "path", paths: CALENDAR };
    case "datetime":
      return { kind: "path", paths: CALENDAR_CLOCK };
    case "boolean":
      return { kind: "path", paths: CHECKBOX };
    case "choice":
      return { kind: "path", paths: TAG };
    case "auto":
      return { kind: "text", lines: ["ABC", "123"] };
    case "formula":
      return { kind: "text", lines: ["fx"] };
  }
}

/** アイコンの名前（マウスを乗せたときと、読み上げに使う） */
export function typeIconLabel(kind: TypeIconKind, currency: CurrencyCode = "JPY"): string {
  if (kind === "auto") return msg.types.auto;
  if (kind === "formula") return msg.types.formula;
  if (kind === "currency") return msg.types.withSymbol(TYPE_LABELS.currency, CURRENCIES[currency].symbol);
  return TYPE_LABELS[kind];
}

/** 文字のアイコンの大きさ（24×24 の枠での文字の高さ）。文字が多いほど小さく */
export function textIconSize(lines: string[]): number {
  if (lines.length > 1) return 10;
  // 「.」は幅が狭いので、文字の数に半分も数えない（「1.2」は「ABC」より大きく描ける）
  const n = [...lines[0]!].reduce((sum, ch) => sum + (ch === "." ? 0.4 : 1), 0);
  return n >= 3 ? 13 : n >= 2.4 ? 16 : n >= 2 ? 15 : 19;
}
