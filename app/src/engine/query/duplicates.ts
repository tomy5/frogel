import type { Column, TextColumn, TypedColumn } from "../store/column";

/**
 * 重複している行を探す。表示順 order の先頭 n 行を上から見て、比べる列の値がすべて同じ行が前にあれば、その行を重複とする
 * （今の並びで一番上の行を残す）。比べ方は見たとおり：文字は大文字と小文字・前後の空白も区別し、空のセルどうしは同じ。
 * 比べる列がすべて空の行は、データのない行なので重複に数えない。
 *
 * 1列ずつ「値の番号」（0 から。同じ値は同じ番号）を作り、前の列までの組の番号と重ねて、組の番号を作り直す。
 * 行ごとに文字をつないだ鍵を作らないので、100万行でも文字を作らずに済む。
 * 組の数が行の数に達したら（どの行もほかと違うと分かったら）、残りの列は見ずに止める（ID の列があればすぐ終わる）。
 * 番号の振りやすい文字でない列から先に重ねる（文字の列は1つの値ごとに文字を読むので遅い）。
 * 結果は重ねる順によらない（すべての列が同じ行どうしが同じ組になる）。
 * 返すのは、重複している行の表示順の位置（昇順）。
 */
export function duplicatePositions(order: Uint32Array, n: number, columns: { type: string; data: Column }[]): number[] {
  if (n === 0 || columns.length === 0) return [];
  // 比べる列がすべて空の行（データのない行）
  const blank = new Uint8Array(n).fill(1);
  const ordered = [...columns.filter((c) => c.type !== "text"), ...columns.filter((c) => c.type === "text")];
  // 行ごとの、比べる列の値の組の番号（前の列まで）
  let group = new Float64Array(n);
  let groups = 1;
  for (const column of ordered) {
    const ids = valueIds(order, n, column.type, column.data, blank);
    const next = new Float64Array(n);
    const seen = new Map<number, number>();
    const width = ids.count + 1;
    for (let i = 0; i < n; i++) {
      const key = group[i]! * width + ids.ids[i]!;
      let id = seen.get(key);
      if (id === undefined) {
        id = seen.size;
        seen.set(key, id);
      }
      next[i] = id;
    }
    group = next;
    groups = seen.size;
    // どの行もほかの行と違う：重複はない（残りの列を見ないので blank は途中までだが、重複がなければ要らない）
    if (groups === n) return [];
  }
  const first = new Uint8Array(groups);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    if (blank[i]) continue;
    const g = group[i]!;
    if (first[g]) out.push(i);
    else first[g] = 1;
  }
  return out;
}

/** 1列の、表示順の位置ごとの値の番号（空のセルは 0、値は 1 から）。値のあるセルの行は blank を 0 にする */
function valueIds(order: Uint32Array, n: number, type: string, data: Column, blank: Uint8Array): { ids: Uint32Array; count: number } {
  const ids = new Uint32Array(n);
  if (type === "text") {
    const text = data as TextColumn;
    const seen = new Map<string, number>();
    for (let i = 0; i < n; i++) {
      const slot = order[i]!;
      if (text.isNull(slot)) continue;
      const value = text.get(slot);
      let id = seen.get(value);
      if (id === undefined) {
        id = seen.size + 1;
        seen.set(value, id);
      }
      ids[i] = id;
      blank[i] = 0;
    }
    return { ids, count: seen.size + 1 };
  }
  // 数値・通貨・日付・日時・真偽値・選択肢（選択肢は番号）。Map は -0 と 0 を同じに扱う
  const values = (data as TypedColumn).values;
  const seen = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const slot = order[i]!;
    if (data.isNull(slot)) continue;
    const value = values[slot]!;
    let id = seen.get(value);
    if (id === undefined) {
      id = seen.size + 1;
      seen.set(value, id);
    }
    ids[i] = id;
    blank[i] = 0;
  }
  return { ids, count: seen.size + 1 };
}
