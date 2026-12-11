import type { Book } from "frogel";

// 「売上」のうち、日付が CUTOFF より前の行を消す。
// 動かすたびに行が減るので、試すときはフォルダごとコピーしてから（README.md）
const CUTOFF = "2025-04-01";

export default function (book: Book): void {
  const sales = book.table("売上");
  const dates = sales.column("日付").values();
  // 日付は "2026-12-06" の形の文字なので、文字のまま大小を比べられる
  const old = sales.rowsWhere((i) => {
    const date = dates[i];
    return date !== null && date !== undefined && date < CUTOFF;
  });
  sales.deleteRows(old);
  console.log(`${CUTOFF} より前の ${old.length} 行を消しました（残りは ${sales.rowCount} 行）`);
}
