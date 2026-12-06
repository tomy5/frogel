import { test } from "vitest";

// 計測の仕組みが動くことを確かめる基準ベンチマーク。
// 列ストアの前提（型付き配列は通常の配列より速い）を、100万件の合計で確かめておく。
const ROWS = 1_000_000;

const typed = new Float64Array(ROWS);
const plain: number[] = new Array<number>(ROWS);
for (let i = 0; i < ROWS; i++) {
  const value = (i * 7919) % 10_007;
  typed[i] = value;
  plain[i] = value;
}

let sink = 0;

test(`数値列の合計（${ROWS.toLocaleString("ja-JP")}行）`, async ({ bench }) => {
  await bench.compare(
    bench("Float64Array", () => {
      let sum = 0;
      for (let i = 0; i < typed.length; i++) sum += typed[i]!;
      sink = sum;
    }),
    bench("number[]", () => {
      let sum = 0;
      for (let i = 0; i < plain.length; i++) sum += plain[i]!;
      sink = sum;
    }),
  );
  if (sink < 0) throw new Error("unreachable");
});
