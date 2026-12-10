// ファイルを開いたあとの知らせ（CSV・Excel で同じ言い方にする）

import { TYPE_LABELS } from "../../shared/schema";
import type { ImportFailure } from "../../shared/protocol";
import { MAX_TEXT_LENGTH } from "../../shared/textLimit";
import { MAX_FRACTION_DIGITS, MAX_SIGNIFICANT_DIGITS } from "./parseNumber";
import type { ImportRounded } from "./csvSinks";
import { msg } from "../../shared/i18n";

/** テーブル1つ分。tableName を渡すと、列を「売上」の「金額」のように書く（テーブルが2つ以上あるとき） */
/** yearless：年のない日付（12/5）があるため、テキストのまま読んだ列の名前 */
export type ImportNoticePart = {
  failures: ImportFailure[];
  rounded: ImportRounded[];
  tooLong: ImportRounded[];
  yearless?: string[];
  tableName?: string;
};

/**
 * 読み込みの知らせの文の一覧。10万字を超えたセルがあり、切り詰めてよいと言われていなければ needTruncate
 * （黙って削らず、利用者に聞く）
 */
export function importNotices(parts: readonly ImportNoticePart[], truncateLongText: boolean): { list: string[] } | { needTruncate: string } {
  const count = (n: number) => n.toLocaleString("ja-JP");
  const column = (part: ImportNoticePart, name: string) => (part.tableName === undefined ? msg.io.column(name) : msg.io.tableColumn(part.tableName, name));
  const list: string[] = [];
  const failures = parts.flatMap((p) => p.failures.map((f) => msg.io.failure(column(p, f.columnName), TYPE_LABELS[f.type], count(f.count))));
  if (failures.length > 0) {
    list.push(msg.io.failuresNotice(failures.join(msg.io.listSeparator)));
  }
  const yearless = parts.flatMap((p) => (p.yearless ?? []).map((name) => column(p, name)));
  if (yearless.length > 0) list.push(msg.io.yearless(yearless.join(msg.io.listSeparator)));
  // 1セル10万字まで。超えたセルがあれば、切り詰めてよいかを利用者に聞く（黙って削らない）
  const tooLong = parts.flatMap((p) => p.tooLong.map((r) => msg.io.cellsIn(column(p, r.columnName), count(r.count))));
  if (tooLong.length > 0) {
    const limit = count(MAX_TEXT_LENGTH);
    if (!truncateLongText) return { needTruncate: msg.io.needTruncate(tooLong.join(msg.io.listSeparator), limit) };
    list.push(msg.io.truncated(tooLong.join(msg.io.listSeparator), limit));
  }
  const rounded = parts.flatMap((p) => p.rounded.map((r) => msg.io.cellsIn(column(p, r.columnName), count(r.count))));
  if (rounded.length > 0) {
    list.push(msg.io.rounded(rounded.join(msg.io.listSeparator), MAX_FRACTION_DIGITS, MAX_SIGNIFICANT_DIGITS));
  }
  return { list };
}
