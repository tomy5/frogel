import { existsSync, openAsBlob } from "node:fs";
import { test } from "vitest";
import { importCsv, previewCsv } from "../src/engine/io/csvLoader";
import { defaultContext } from "../src/engine/types/values";

// 100万行×20列の CSV（scripts/gen-csv.ts で作る）を読み込んで列ストアを作る時間。
// 1回に2秒ほどかかるので、回数を絞って測る。
const FILE = "../samples/large/売上_100万行.csv";

test.skipIf(!existsSync(FILE))("CSV読み込み（100万行×20列）", async ({ bench }) => {
  const blob = await openAsBlob(FILE);
  const ctx = defaultContext();
  const preview = await previewCsv(blob, ctx);
  await bench("previewCsv（先頭1000行で型を推定）", async () => {
    await previewCsv(blob, ctx);
  }).run({ iterations: 20, time: 0, warmup: true, warmupIterations: 2, warmupTime: 0 });
  await bench("importCsv", async () => {
    await importCsv(blob, preview.columns, { id: "t1", name: "sales", ctx });
  }).run({ iterations: 5, time: 0, warmup: true, warmupIterations: 1, warmupTime: 0 });
});
