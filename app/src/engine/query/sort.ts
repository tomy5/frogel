import type { ColumnMeta } from "../../shared/schema";
import type { Column, TextColumn, TypedColumn } from "../store/column";

/**
 * 並べ替え：列ごとの値を「順位」（0 から始まる整数。同じ値は同じ順位）にしてから重ね、1回の数の並べ替えで済ませる。
 * 比べる関数を何百万回も呼ぶ並べ替え（とくに Intl.Collator の比較）を避けるため。
 * 順位は表示順の位置（0〜n-1）ごとに持つ。空のセルは、昇順でも降順でもその列の一番後ろ（順位 = 値の種類の数）。
 */

export type SortDirection = "asc" | "desc";

/** 文字の比べ方（日本語の並び。「2」は「10」より前） */
export const textCollator = new Intl.Collator("ja", { numeric: true });

/** 表示順の位置ごとの順位と、その上限（空のセルの順位。順位はこれ以下） */
type Ranks = { ranks: Float64Array; max: number };

/** 位置を足して1つの数に詰めるときの、位置の桁（2^21 = 約200万行まで） */
const POSITION_BITS = 2 ** 21;
/** 順位 × POSITION_BITS + 位置 が、数として正確に持てる順位の上限 */
const RANK_LIMIT = 2 ** 32;

/**
 * 表示順 order の先頭 n 行を、keys の列で並べ替えた表示順（スロットの並び）を返す。
 * 1つ目の列で並べ、同じ値の行は2つ目の列で、…。すべて同じ行は今の順のまま（安定）。
 */
export function sortOrder(order: Uint32Array, n: number, keys: { meta: ColumnMeta; data: Column; direction: SortDirection }[]): Uint32Array {
  let combined: Ranks | null = null;
  for (const key of keys) {
    const next = columnRanks(order, n, key.meta, key.data, key.direction);
    combined = combined ? combine(combined, next, n) : next;
  }
  const positions = combined ? sortPositions(combined, n) : identity(n);
  const out = new Uint32Array(n);
  for (let i = 0; i < n; i++) out[i] = order[positions[i]!]!;
  return out;
}

function identity(n: number): Uint32Array {
  const out = new Uint32Array(n);
  for (let i = 0; i < n; i++) out[i] = i;
  return out;
}

/** 1列の値の順位 */
function columnRanks(order: Uint32Array, n: number, meta: ColumnMeta, data: Column, direction: SortDirection): Ranks {
  const desc = direction === "desc";
  if (meta.type === "text") return textRanks(order, n, data as TextColumn, desc);
  if (meta.type === "choice") {
    // 選択肢の並び順。選択肢にない番号は、昇順でも降順でも選択肢のあと（空のセルよりは前）
    const rank = new Map(meta.options.map((o, i) => [o.id, i]));
    const known = meta.options.length;
    const count = known + 1;
    const values = (data as TypedColumn).values;
    const ranks = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const slot = order[i]!;
      if (data.isNull(slot)) ranks[i] = count;
      else {
        const r = rank.get(values[slot]!);
        ranks[i] = r === undefined ? known : desc ? known - 1 - r : r;
      }
    }
    return { ranks, max: count };
  }
  // 数値・通貨・日付・日時・真偽値（FALSE → TRUE）は値の大小
  const values = (data as TypedColumn).values;
  const raw = new Float64Array(n);
  const empty = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const slot = order[i]!;
    if (data.isNull(slot)) empty[i] = 1;
    else raw[i] = desc ? -values[slot]! : values[slot]!;
  }
  return denseRanks(raw, empty, n);
}

/**
 * テキストの順位。辞書化している列は辞書の値だけを比べる（値の種類が少なければ速い）。
 * そうでない列は値ごとに1つずつ比べる。比べ方で同じとされる値（大文字と小文字以外も含む）は同じ順位
 */
function textRanks(order: Uint32Array, n: number, data: TextColumn, desc: boolean): Ranks {
  if (data.encoding === "dict") {
    const dict = data.dictionary();
    const codes = Array.from(dict.keys()).sort((a, b) => textCollator.compare(dict[a]!, dict[b]!));
    const rankOf = new Float64Array(dict.length);
    let r = 0;
    for (let i = 0; i < codes.length; i++) {
      if (i > 0 && textCollator.compare(dict[codes[i - 1]!]!, dict[codes[i]!]!) !== 0) r++;
      rankOf[codes[i]!] = r;
    }
    const count = r + 1;
    const ranks = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const slot = order[i]!;
      if (data.isNull(slot)) ranks[i] = count;
      else {
        const v = rankOf[data.code(slot)]!;
        ranks[i] = desc ? count - 1 - v : v;
      }
    }
    return { ranks, max: count };
  }
  // 同じ文字は1回だけ比べる
  const ids = new Map<string, number>();
  const strings: string[] = [];
  const idOf = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const slot = order[i]!;
    if (data.isNull(slot)) continue;
    const s = data.get(slot);
    let id = ids.get(s);
    if (id === undefined) {
      id = strings.length;
      strings.push(s);
      ids.set(s, id);
    }
    idOf[i] = id;
  }
  const sorted = Array.from(strings.keys()).sort((a, b) => textCollator.compare(strings[a]!, strings[b]!));
  const rankOf = new Float64Array(strings.length);
  let r = 0;
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0 && textCollator.compare(strings[sorted[i - 1]!]!, strings[sorted[i]!]!) !== 0) r++;
    rankOf[sorted[i]!] = r;
  }
  const count = strings.length > 0 ? r + 1 : 0;
  const ranks = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const id = idOf[i]!;
    if (id < 0) ranks[i] = count;
    else ranks[i] = desc ? count - 1 - rankOf[id]! : rankOf[id]!;
  }
  return { ranks, max: count };
}

/** 数の並び（empty の位置は空）を、0 から始まる詰めた順位にする。空は一番後ろ */
function denseRanks(values: Float64Array, empty: Uint8Array | null, n: number): Ranks {
  let m = 0;
  const filled = new Float64Array(n);
  for (let i = 0; i < n; i++) if (!empty || !empty[i]) filled[m++] = values[i]!;
  const sorted = filled.subarray(0, m).sort();
  // 同じ値を1つにまとめる（-0 と 0 は同じ）
  let u = 0;
  for (let i = 0; i < m; i++) if (u === 0 || sorted[i] !== sorted[u - 1]) sorted[u++] = sorted[i]!;
  const distinct = sorted.subarray(0, u);
  const ranks = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (empty && empty[i]) {
      ranks[i] = u;
      continue;
    }
    const v = values[i]!;
    let lo = 0;
    let hi = u - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (distinct[mid]! < v) lo = mid + 1;
      else hi = mid;
    }
    ranks[i] = lo;
  }
  return { ranks, max: u };
}

/** 前の列の順位に次の列の順位を重ねる（前の列が同じ行だけ、次の列で分かれる） */
function combine(a: Ranks, b: Ranks, n: number): Ranks {
  // 掛け算が大きくなりすぎるときは、先に詰め直す（順位は行数以下になる）
  if (a.max >= RANK_LIMIT) a = denseRanks(a.ranks, null, n);
  if (b.max >= RANK_LIMIT) b = denseRanks(b.ranks, null, n);
  const width = b.max + 1;
  const ranks = new Float64Array(n);
  for (let i = 0; i < n; i++) ranks[i] = a.ranks[i]! * width + b.ranks[i]!;
  const max = a.max * width + b.max;
  return max >= RANK_LIMIT ? denseRanks(ranks, null, n) : { ranks, max };
}

/** 順位の小さい順の位置。同じ順位は位置の順（安定） */
function sortPositions({ ranks, max }: Ranks, n: number): Uint32Array {
  if (n <= POSITION_BITS && max < RANK_LIMIT) {
    // 順位と位置を1つの数に詰め、比べる関数なしの数の並べ替え（速い）にする
    const packed = new Float64Array(n);
    for (let i = 0; i < n; i++) packed[i] = ranks[i]! * POSITION_BITS + i;
    packed.sort();
    const out = new Uint32Array(n);
    for (let i = 0; i < n; i++) out[i] = packed[i]! % POSITION_BITS;
    return out;
  }
  const out = identity(n);
  return out.sort((a, b) => ranks[a]! - ranks[b]! || a - b);
}
