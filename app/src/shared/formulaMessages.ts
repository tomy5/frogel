// 計算列についての文言。画面側（入力を始める前に止める）と Worker（値を変える操作を止める）の両方から使う。

import { msg } from "./i18n";

/** 計算列のセルを直接変えようとしたとき */
export function formulaCellMessage(name: string): string {
  return msg.engineCommon.formulaCell(name);
}

/** 数式の始まり（セルでこれから打つと数式として扱う） */
export const FORMULA_START = /^[=＝]/;

/** 型の決まった列（テキストの列は除く。テキストの列では文字として入る）のセルに「=」で始まる式を打ったとき */
export const formulaInCellMessage = (): string => msg.engineCommon.formulaInCell;
