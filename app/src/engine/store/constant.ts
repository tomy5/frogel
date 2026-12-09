// ブックの定数（税率など、ブックに1つだけある値。数式では {名前} で使う）。
// 値は列と同じ仕組み（型付きの列の 0 番目に1つだけ）で持ち、型・書式・入力の読み方を列と共通にする。

import type { ConstantType } from "../../shared/protocol";
import { DEFAULT_FORMAT, type ColumnFormat, type ColumnMeta } from "../../shared/schema";
import { createColumn, type Column } from "./column";

export type BookConstant = { meta: ColumnMeta; data: Column; memo: string };

/** 定数のメモの長さの上限 */
export const MAX_CONSTANT_MEMO = 1000;

/** 新しい定数（値は空） */
export function makeConstant(id: string, name: string, type: ConstantType, format: ColumnFormat = DEFAULT_FORMAT, memo = ""): BookConstant {
  const data = createColumn(type);
  data.ensureLength(1);
  data.set(0, null);
  return { meta: { id, name, type, format: { ...format }, options: [], width: 0 }, data, memo };
}
