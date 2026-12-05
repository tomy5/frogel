import { existsSync, openAsBlob } from "node:fs";
import { test } from "vitest";
import { loadCsv } from "../src/engine/io/csvLoader";

// 100万行×20列の CSV（scripts/gen-csv.ts で作る）を読み込んで列ストアを作る時間。
// 1回に2秒ほどかかるので、回数を絞って測る。
const FILE = "bench/data/sales-1m.csv";

test.skipIf(!existsSync(FILE))("CSV読み込み（100万行×20列）", async ({ bench }) => {
  const blob = await openAsBlob(FILE);
  await bench("loadCsv", async () => {
    await loadCsv(blob, { id: "t1", name: "sales" });
  }).run({ iterations: 5, time: 0, warmup: true, warmupIterations: 1, warmupTime: 0 });
});
