// グリッドの位置計算。DOM に依存しない純粋な関数だけを置き、単体テストする。

export type Range = { first: number; last: number }; // first 以上 last 未満

/** 画面上の四角（左上と、幅・高さ） */
export type Rect = { x: number; y: number; w: number; h: number };

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/** スクロール位置の上限（中身が表示領域より小さければ 0） */
export function maxScroll(contentSize: number, viewportSize: number): number {
  return Math.max(0, contentSize - viewportSize);
}

/** 表示領域に一部でも入る行の範囲 */
export function visibleRows(scrollY: number, viewportHeight: number, rowHeight: number, rowCount: number): Range {
  if (rowCount === 0 || viewportHeight <= 0) return { first: 0, last: 0 };
  const first = clamp(Math.floor(scrollY / rowHeight), 0, rowCount - 1);
  const last = clamp(Math.ceil((scrollY + viewportHeight) / rowHeight), first, rowCount);
  return { first, last };
}

/** 列の左端の位置（offsets[i] が i 列目の左端、offsets[n] が全体の幅） */
export function columnOffsets(widths: readonly number[]): Float64Array {
  const offsets = new Float64Array(widths.length + 1);
  for (let i = 0; i < widths.length; i++) offsets[i + 1] = offsets[i]! + widths[i]!;
  return offsets;
}

/** 表示領域に一部でも入る列の範囲 */
export function visibleColumns(offsets: Float64Array, scrollX: number, viewportWidth: number): Range {
  const n = offsets.length - 1;
  if (n <= 0 || viewportWidth <= 0) return { first: 0, last: 0 };
  let first = 0;
  while (first < n - 1 && offsets[first + 1]! <= scrollX) first++;
  let last = first;
  while (last < n && offsets[last]! < scrollX + viewportWidth) last++;
  return { first, last };
}

export type Thumb = { start: number; length: number };

/**
 * スクロールバーのつまみの位置と長さ。中身が大きいときは最小の長さを保つ。
 * つまみがはみ出さないよう、動ける範囲（track - length）に比例させる。
 */
export function scrollbarThumb(
  contentSize: number,
  viewportSize: number,
  scroll: number,
  trackLength: number,
  minLength: number,
): Thumb | null {
  const max = maxScroll(contentSize, viewportSize);
  if (max <= 0 || trackLength <= 0) return null;
  const length = clamp((viewportSize / contentSize) * trackLength, Math.min(minLength, trackLength), trackLength);
  const start = (clamp(scroll, 0, max) / max) * (trackLength - length);
  return { start, length };
}

/** つまみの位置からスクロール位置を求める（scrollbarThumb の逆） */
export function scrollFromThumb(
  thumbStart: number,
  thumbLength: number,
  trackLength: number,
  contentSize: number,
  viewportSize: number,
): number {
  const max = maxScroll(contentSize, viewportSize);
  const range = trackLength - thumbLength;
  if (range <= 0) return 0;
  return clamp(thumbStart / range, 0, 1) * max;
}

/** 位置 x（列の並びの中での位置）にある列。範囲の外なら -1 */
export function columnAt(offsets: Float64Array, x: number): number {
  const n = offsets.length - 1;
  if (n <= 0 || x < offsets[0]! || x >= offsets[n]!) return -1;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (offsets[mid]! <= x) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * start 列目から count 列を、列の境目 gap（移す列も含めて数える）へ落としたときの、移す先（移す列を除いて数えた位置）。
 * 今と同じ位置なら null
 */
export function moveTarget(start: number, count: number, gap: number): number | null {
  if (gap < 0 || (gap >= start && gap <= start + count)) return null;
  return gap < start ? gap : gap - count;
}
