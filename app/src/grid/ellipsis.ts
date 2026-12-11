/**
 * 列の幅に入りきらない文字を、入るところまで残して最後を「…」にする（値そのものは変えない。描くときだけ）。
 * 100万行のスクロールでも重くならないよう、測る回数を減らす：
 * - 1文字を最大の幅（文字の大きさと同じ。全角の文字が 1em）と見ても入りきる文字は、測らずにそのまま返す
 * - 測って作った結果は、フォント・幅・文字の組で覚えておく（数が増えすぎたら捨てて覚え直す）
 */

export const ELLIPSIS = "…";

/** 覚えておく数の上限（超えたら全部捨てる。画面に見えるセルの数よりずっと多くしておく） */
const CACHE_LIMIT = 20_000;

/**
 * text を幅 max に収める。入りきれば text のまま。入らなければ、先頭から入るだけ残して「…」を付ける。
 * 「…」だけでも入らなければ空。measure は文字の幅を返す関数（今のフォントで）。
 * 文字の途中（サロゲートペア）では切らない
 */
export function fitText(text: string, max: number, measure: (s: string) => number): string {
  if (text === "" || measure(text) <= max) return text;
  if (measure(ELLIPSIS) > max) return "";
  const chars = Array.from(text);
  // 残す文字の数を二分探索で決める（lo は入る、hi は入らない）
  let lo = 0;
  let hi = chars.length;
  while (hi - lo > 1) {
    const n = (lo + hi) >> 1;
    if (measure(chars.slice(0, n).join("") + ELLIPSIS) <= max) lo = n;
    else hi = n;
  }
  return chars.slice(0, lo).join("").trimEnd() + ELLIPSIS;
}

/** フォントの文字の大きさ（px）。"600 13px ..." の 13。見つからなければ 16 */
export function fontSize(font: string): number {
  const m = /(\d+(?:\.\d+)?)px/.exec(font);
  return m ? Number(m[1]) : 16;
}

/** fitText を、測らずに済む場合の近道と、結果の覚えおきつきで使う */
export class TextFitter {
  private cache = new Map<string, string>();

  /** ctx の今のフォントで、text を幅 max に収める */
  fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
    if (text === "") return text;
    const font = ctx.font;
    // UTF-16 の長さで数える（絵文字などの2単位の文字は2文字分と見るので、広めに見積もることになる）
    if (text.length * fontSize(font) <= max) return text;
    const key = `${font}\u0001${Math.floor(max * 2)}\u0001${text}`;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    const result = fitText(text, max, (s) => ctx.measureText(s).width);
    if (this.cache.size >= CACHE_LIMIT) this.cache.clear();
    this.cache.set(key, result);
    return result;
  }
}
