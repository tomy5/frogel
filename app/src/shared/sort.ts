
import { msg } from "./i18n";
/** 並べ替えの1つのキー：列と向き */
export type SortKey = { columnId: string; direction: "asc" | "desc" };

/**
 * 並べ替えの説明（元に戻す操作の名前と、終わったときの知らせに使う）。
 * 1列なら「「金額」で昇順に並べ替え」、複数なら「「支店」（昇順）→「日付」（降順）で並べ替え」
 */
export function sortLabel(keys: readonly { name: string; direction: "asc" | "desc" }[]): string {
  const word = msg.engineCommon.sortWord;
  if (keys.length === 1) return msg.engineCommon.sortOne(keys[0]!.name, word(keys[0]!.direction));
  return msg.engineCommon.sortMany(keys.map((k) => msg.engineCommon.sortKey(k.name, word(k.direction))).join(msg.engineCommon.sortSeparator));
}

/** 並べ替えた列の中での、この列の向きと順番（1 から）。この列で並べ替えていなければ null */
export function sortKeyOf(sorted: readonly SortKey[] | undefined, columnId: string): { direction: "asc" | "desc"; position: number } | null {
  const i = sorted?.findIndex((k) => k.columnId === columnId) ?? -1;
  return i < 0 ? null : { direction: sorted![i]!.direction, position: i + 1 };
}

/** 見出しの並べ替えのボタンを押したときの向き：この列だけで昇順に並んでいれば降順、ほかは昇順 */
export function nextSortDirection(sorted: readonly SortKey[] | undefined, columnId: string): "asc" | "desc" {
  return sorted?.length === 1 && sorted[0]!.columnId === columnId && sorted[0]!.direction === "asc" ? "desc" : "asc";
}
