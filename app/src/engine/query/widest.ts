// 列の幅を中身に合わせるとき（GridView.fitWidth）に測る値を選ぶ。
//
// 文字の幅は画面側の Canvas でしか正しく測れない。すべての行の文字を画面に送ると重いので、
// Worker でおおよその幅を見積もり、広そうな値だけを返す（画面側が、その中からいちばん広いものを測って決める）。
// 隠れている行（絞り込み中）も含めて、すべての行を見る。絞り込みをやめても幅が足りるように。

import { formatValue, type CellRaw } from "../types/values";
import type { Table, TableColumn } from "../store/table";

/** 返す値の数。見積もりの誤差で本当にいちばん広い値を落とさないように、いくつか返す */
export const WIDEST_COUNT = 50;

/** 1つの値について見る文字数。幅の上限（400px）はこれよりずっと短い文字で埋まるので、先は見なくてよい */
const LOOK_LENGTH = 200;

/** 全角の字（等幅のフォントで、英数字より幅が広いもの） */
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/;

/** 文字のおおよその幅（全角の字を 1 とする）。どの文字も、UTF-16 の1単位あたり 1 を超えない */
export function roughWidth(text: string): number {
  let width = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    // 絵文字などの2単位の文字は、合わせて 2 と広めに見る
    width += code < 0x1100 ? 0.6 : (code >= 0xd800 && code <= 0xdfff) || WIDE.test(text[i]!) ? 1 : 0.6;
  }
  return width;
}

/** おおよその幅が広い順に、違う値を WIDEST_COUNT 個まで残す */
class Widest {
  private readonly kept = new Map<string, number>();
  private narrowest = 0;

  add(value: string): void {
    const text = value.length > LOOK_LENGTH ? value.slice(0, LOOK_LENGTH) : value;
    // 1単位あたりの幅は 1 までなので、長さが足りなければ数えずに飛ばす
    if (text.length <= this.narrowest || this.kept.has(text)) return;
    const width = roughWidth(text);
    if (width <= this.narrowest) return;
    this.kept.set(text, width);
    if (this.kept.size > WIDEST_COUNT) {
      let drop = "";
      let least = Infinity;
      let next = Infinity;
      for (const [t, w] of this.kept) {
        if (w < least) {
          next = least;
          least = w;
          drop = t;
        } else if (w < next) next = w;
      }
      this.kept.delete(drop);
      this.narrowest = next;
    }
  }

  list(): string[] {
    return [...this.kept].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  }
}

/** 列の中で、見た目の幅が広そうな値（表示用の文字）。空なら値がない。真偽値はチェックの絵なので、いつも空 */
export function widestTexts(table: Table, column: TableColumn): string[] {
  const { meta, data } = column;
  if (meta.type === "boolean") return [];
  const widest = new Widest();
  if (meta.type === "text") {
    for (let r = 0; r < table.rowCount; r++) {
      const slot = table.slot(r);
      if (!data.isNull(slot)) widest.add(data.get(slot) as string);
    }
    return widest.list();
  }
  if (meta.type === "choice") {
    const used = new Set<CellRaw>();
    for (let r = 0; r < table.rowCount; r++) {
      const slot = table.slot(r);
      if (!data.isNull(slot)) used.add(data.get(slot));
    }
    for (const id of used) widest.add(formatValue(meta, id));
    return widest.list();
  }
  // 数・通貨・日付・日時：小数の桁数も日付の形も列でそろうので、幅が広いのは端の値のどれかになる。
  // 指数の形では 0 に近い値ほど指数の桁が増えるので、正と負それぞれの 0 に近い値も見る
  let max = -Infinity;
  let min = Infinity;
  let smallPositive = Infinity;
  let smallNegative = -Infinity;
  for (let r = 0; r < table.rowCount; r++) {
    const slot = table.slot(r);
    if (data.isNull(slot)) continue;
    const v = data.get(slot) as number;
    if (v > max) max = v;
    if (v < min) min = v;
    if (v > 0 && v < smallPositive) smallPositive = v;
    if (v < 0 && v > smallNegative) smallNegative = v;
  }
  const decimals = table.autoDecimals(column);
  const exponent = meta.type === "number" ? table.autoExponent(column) : undefined;
  for (const v of [max, min, smallPositive, smallNegative]) {
    if (Number.isFinite(v)) widest.add(formatValue(meta, v, decimals, exponent));
  }
  return widest.list();
}
