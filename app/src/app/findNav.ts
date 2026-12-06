// 検索で見つけたセルのあいだを移る計算。見つけたセルは行の順（同じ行では列の順）に並んでいる。

import type { Cell } from "../grid/selection";

export type FoundList = { rows: Uint32Array; cols: Uint32Array };

/** (row, col) の位置と、見つけた i 番目のセルの前後（負：前、0：同じ、正：後ろ） */
function compareAt(found: FoundList, i: number, cell: Cell): number {
  return found.rows[i]! - cell.row || found.cols[i]! - cell.col;
}

/** cell と同じ位置の見つけたセルの番号。なければ -1 */
export function indexOfCell(found: FoundList, cell: Cell): number {
  let lo = 0;
  let hi = found.rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (compareAt(found, mid, cell) < 0) lo = mid + 1;
    else hi = mid;
  }
  return lo < found.rows.length && compareAt(found, lo, cell) === 0 ? lo : -1;
}

/**
 * cell から dir の向き（1：次、-1：前）にある、いちばん近い見つけたセルの番号。端まで行ったら反対の端へ回る。
 * inclusive なら cell と同じ位置のセルも含める（打ち始めたときに、今のセルが当たっていればそこに留まる）。見つけたセルがなければ -1
 */
export function stepFrom(found: FoundList, cell: Cell, dir: 1 | -1, inclusive = false): number {
  const n = found.rows.length;
  if (n === 0) return -1;
  // cell より後ろ（inclusive なら同じ位置も）の最初の番号
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const c = compareAt(found, mid, cell);
    if (c < 0 || (c === 0 && !inclusive && dir === 1)) lo = mid + 1;
    else hi = mid;
  }
  if (dir === 1) return lo < n ? lo : 0;
  // 前へ：cell より前の最後の番号（inclusive で同じ位置なら、そこ）
  if (inclusive && lo < n && compareAt(found, lo, cell) === 0) return lo;
  return lo > 0 ? lo - 1 : n - 1;
}
