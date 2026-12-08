// ファイルを開いたあとの知らせ（CSV・Excel で同じ言い方にする）

import { TYPE_LABELS } from "../../shared/schema";
import type { ImportFailure } from "../../shared/protocol";
import { MAX_TEXT_LENGTH } from "../../shared/textLimit";
import { MAX_FRACTION_DIGITS, MAX_SIGNIFICANT_DIGITS } from "./parseNumber";
import type { ImportRounded } from "./csvSinks";

/** テーブル1つ分。tableName を渡すと、列を「売上」の「金額」のように書く（テーブルが2つ以上あるとき） */
export type ImportNoticePart = { failures: ImportFailure[]; rounded: ImportRounded[]; tooLong: ImportRounded[]; tableName?: string };

/**
 * 読み込みの知らせの文の一覧。10万字を超えたセルがあり、切り詰めてよいと言われていなければ needTruncate
 * （黙って削らず、利用者に聞く）
 */
export function importNotices(parts: readonly ImportNoticePart[], truncateLongText: boolean): { list: string[] } | { needTruncate: string } {
  const count = (n: number) => n.toLocaleString("ja-JP");
  const column = (part: ImportNoticePart, name: string) => (part.tableName === undefined ? `「${name}」` : `「${part.tableName}」の「${name}」`);
  const list: string[] = [];
  const failures = parts.flatMap((p) => p.failures.map((f) => `${column(p, f.columnName)}（${TYPE_LABELS[f.type]}として読めない値が${count(f.count)}件）`));
  if (failures.length > 0) {
    list.push(`${failures.join("、")}は、値を消さないようテキストの列にしました。型は列の見出しを押して「列の設定」で変えられます`);
  }
  // 1セル10万字まで。超えたセルがあれば、切り詰めてよいかを利用者に聞く（黙って削らない）
  const tooLong = parts.flatMap((p) => p.tooLong.map((r) => `${column(p, r.columnName)}の${count(r.count)}件`));
  if (tooLong.length > 0) {
    const limit = count(MAX_TEXT_LENGTH);
    if (!truncateLongText) return { needTruncate: `${tooLong.join("、")}が、1セルに入る${limit}字を超えています` };
    list.push(`${tooLong.join("、")}は${limit}字を超えていたため、${limit}字に切り詰めて読みました`);
  }
  const rounded = parts.flatMap((p) => p.rounded.map((r) => `${column(p, r.columnName)}の${count(r.count)}件`));
  if (rounded.length > 0) {
    list.push(`${rounded.join("、")}は桁が多いため、小数${MAX_FRACTION_DIGITS}桁に丸めて読みました（整数と小数を合わせて${MAX_SIGNIFICANT_DIGITS}桁まで持てます）`);
  }
  return { list };
}
