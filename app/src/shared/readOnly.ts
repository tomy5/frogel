// 読み取り専用のテーブル（意図しない変更や削除を防ぐ。解除できる）の理由と解除の仕方。エンジンと画面の両方で使う

/** 読み取り専用の解除の仕方 */
export const READ_ONLY_UNLOCK = "表示タブの「読み取り専用」を押すと解除できます";

/** 読み取り専用のテーブルを変えようとしたときの理由と解除の仕方 */
export function readOnlyMessage(tableName: string): string {
  return `「${tableName}」は読み取り専用なので変更できません。${READ_ONLY_UNLOCK}`;
}
