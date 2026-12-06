import { existsSync, openAsBlob } from "node:fs";
import { test } from "vitest";
import { readSheetlessInto, writeSheetless } from "../src/engine/file/sheetless";
import { writeXlsx } from "../src/engine/file/xlsx";
import { importCsv, previewCsv } from "../src/engine/io/csvLoader";
import { writeCsv } from "../src/engine/io/csvWriter";
import { defaultContext } from "../src/engine/types/values";
import { Workbook } from "../src/engine/workbook";

// 100万行×20列の専用ファイル（.sheetless）の書き出しと読み込み、CSV・Excel 形式の書き出し（エンジン側だけ。画面を含む時間は bench:browser）
const FILE = "../samples/large/売上_100万行.csv";
const once = { time: 0, warmup: true, warmupTime: 0 };

test.skipIf(!existsSync(FILE))("専用ファイル（100万行×20列）", async ({ bench }) => {
  const blob = await openAsBlob(FILE);
  const ctx = defaultContext();
  const preview = await previewCsv(blob, ctx);
  const { table } = await importCsv(blob, preview.columns, { id: "t1", name: "sales", ctx });
  const wb = new Workbook(defaultContext);
  wb.addTable(table);
  const file = await writeSheetless(wb);
  process.stdout.write(`\n.sheetless の大きさ：${(file.size / 1024 / 1024).toFixed(1)}MB（CSV は ${(blob.size / 1024 / 1024).toFixed(1)}MB）\n`);

  await bench("ファイルに保存（ZIP を作る）", async () => {
    await writeSheetless(wb);
  }).run({ ...once, iterations: 3, warmupIterations: 1 });

  await bench("ファイルから開く", async () => {
    await readSheetlessInto(new Workbook(defaultContext), file);
  }).run({ ...once, iterations: 3, warmupIterations: 1 });

  const csv = await writeCsv(table);
  process.stdout.write(`\n書き出した CSV の大きさ：${(csv.size / 1024 / 1024).toFixed(1)}MB\n`);
  await bench("CSV に書き出す", async () => {
    await writeCsv(table);
  }).run({ ...once, iterations: 3, warmupIterations: 1 });

});

test.skipIf(!existsSync(FILE))("Excel 形式（100万行×20列）", { timeout: 300_000 }, async ({ bench }) => {
  const blob = await openAsBlob(FILE);
  const ctx = defaultContext();
  const preview = await previewCsv(blob, ctx);
  const { table } = await importCsv(blob, preview.columns, { id: "t1", name: "sales", ctx });
  const xlsx = await writeXlsx([table]);
  process.stdout.write(`\n書き出した xlsx の大きさ：${(xlsx.file.size / 1024 / 1024).toFixed(1)}MB\n`);
  await bench("Excel 形式に書き出す", async () => {
    await writeXlsx([table]);
  }).run({ ...once, iterations: 3, warmupIterations: 1 });
});
