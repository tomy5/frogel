// 単体テストの道具（アプリからは使わない）：種から決まる乱数と、好きな位置で分かれて読まれる Blob。

/**
 * 種から決まる乱数（mulberry32）。0 以上 1 未満。同じ種なら同じ並びになるので、落ちたテストはその種で繰り返せる
 */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 0 以上 n 未満の整数 */
export const randomInt = (random: () => number, n: number): number => Math.floor(random() * n);

/** 区切ると困りやすい文字の部品。ふつうの文字・記号・改行・絵文字・Excel の _xHHHH_ に見える形 */
const PIECES = [
  "a", "Z", "0", "7", " ", "東京", "ｶﾅ", "é", "😀", "𠮷", ",", "\t", '"', '""', "\n", "\r", "\r\n", "'", "&", "<", ">", "&amp;", "]]>",
  "_", "__", "x", "_x", "x0041", "_x0041", "_x0041_", "x0042_", "_x005F_", "_x000D_", "_xD83D_", "_x00g1_", "\u0000", "\u0001", "\u001f", "=", "%",
];

/** 部品をつないだ文字（maxPieces 個まで。空になることもある） */
export function randomText(random: () => number, maxPieces: number): string {
  let s = "";
  for (let n = randomInt(random, maxPieces + 1); n > 0; n--) s += PIECES[randomInt(random, PIECES.length)]!;
  return s;
}

/** cuts の位置（バイト）で分かれて読まれる Blob */
export function splitBlob(bytes: Uint8Array, cuts: readonly number[]): Blob {
  const edges = [0, ...cuts, bytes.length];
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (let i = 1; i < edges.length; i++) if (edges[i]! > edges[i - 1]!) parts.push(bytes.slice(edges[i - 1], edges[i]) as Uint8Array<ArrayBuffer>);
  const blob = new Blob(parts);
  Object.defineProperty(blob, "stream", {
    value: () =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const p of parts) controller.enqueue(p);
          controller.close();
        },
      }),
  });
  return blob;
}
