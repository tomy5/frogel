// ヘルプの「数式の書き方」に載せる中身。画面側（HelpDialogs）と、入力の候補（formulaComplete）と、
// 数式の誤りに出す関数の書き方（engine/formula/compile.ts）が使う。
// 中身は言語ごとの文言の表（shared/i18n の guide）にあり、読むたびに今の言語の表から引く。
// 使える関数がすべて載っていること、例の結果が本当にそうなることは、4言語とも src/engine/formula/guide.test.ts で確かめる
// （関数を足したら、4言語の表にも足す。足し忘れるとテストが落ちる）。

import { msg } from "./i18n";

export type GuideSampleColumn = { name: string; type: "text" | "number" | "currency" | "date" | "datetime" | "boolean"; value: string };

/** 1つの項目。example を guideSampleRow() の行で計算すると result になる（LOOKUP・EXISTS は guideLookupTable() のテーブルから引く）（TODAY() の今日は 2026-12-09 とする） */
export type GuideEntry = {
  /** 関数名（演算子なら記号） */
  name: string;
  /** 書き方 */
  usage: string;
  description: string;
  example: string;
  /** 例の結果（画面に出す形。通貨は ¥ と桁区切りを付ける。空なら msg.help.formulaEmpty） */
  result: string;
};

export type GuideGroup = { title: string; entries: readonly GuideEntry[] };

/** 例で使う行（ヘルプの初めに表で出す）。名前・型・値 */
export const guideSampleRow = (): readonly GuideSampleColumn[] => msg.guide.sample as readonly GuideSampleColumn[];

/** LOOKUP・EXISTS の例で引くテーブル（名前・列・行） */
export type GuideLookupTable = { name: string; columns: readonly { name: string; type: GuideSampleColumn["type"] }[]; rows: readonly (readonly string[])[] };
export const guideLookupTable = (): GuideLookupTable => msg.guide.lookupTable as GuideLookupTable;

/** 計算の記号 */
export const guideOperators = (): GuideGroup => msg.guide.operators;

/** 関数（分類ごと） */
export const guideFunctions = (): readonly GuideGroup[] => msg.guide.functions;

/** 関数の書き方（数式の誤りに添える）。載っていなければ名前だけ */
export function functionUsage(name: string): string {
  for (const g of msg.guide.functions) for (const e of g.entries) if (e.name === name) return e.usage;
  return `${name}()`;
}

/** 集計として書いたときの書き方（MIN・MAX は行ごとの関数の書き方と違う） */
export const aggregateUsage = (name: string): string => msg.guide.aggregateUsage(name);
