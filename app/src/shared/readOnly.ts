// 読み取り専用のテーブル（意図しない変更や削除を防ぐ。解除できる）の理由と解除の仕方。エンジンと画面の両方で使う

import { msg } from "./i18n";

/** 読み取り専用の解除の仕方 */
export const readOnlyUnlock = (): string => msg.engineCommon.readOnlyUnlock;

/** 読み取り専用のテーブルを変えようとしたときの理由と解除の仕方 */
export function readOnlyMessage(tableName: string): string {
  return msg.engineCommon.readOnly(tableName, readOnlyUnlock());
}
