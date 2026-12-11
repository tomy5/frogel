import { existsSync, openAsBlob } from "node:fs";
import { test } from "vitest";
import { importCsv, previewCsv } from "../src/engine/io/csvLoader";
import { defaultContext } from "../src/engine/types/values";
import { Workbook } from "../src/engine/workbook";
import { macroBook } from "../src/macro/api";

// マクロの API で、100万行×20列の列をまとめて読み書きする時間（エンジン側だけ。.frogel を開く・書く時間は file.bench.ts で測る）
const FILE = "../samples/large/売上_100万行.csv";
const once = { time: 0, warmup: true, warmupTime: 0 };

test.skipIf(!existsSync(FILE))("マクロ（100万行×20列）", async ({ bench }) => {
  const blob = await openAsBlob(FILE);
  const ctx = defaultContext();
  const preview = await previewCsv(blob, ctx);
  const { table } = await importCsv(blob, preview.columns, { id: "t1", name: "sales", ctx });
  const wb = new Workbook(defaultContext);
  wb.addTable(table);
  const book = macroBook(wb);
  const sales = book.table("sales");
  const numberName = table.columns.find((c) => c.meta.type === "number" || c.meta.type === "currency")!.meta.name;
  const textName = table.columns.find((c) => c.meta.type === "text")!.meta.name;
  const amount = sales.column(numberName);
  const text = sales.column(textName);
  const values = amount.values() as (number | null)[];
  const doubled = values.map((v) => (v === null ? null : v * 2));

  await bench("数値の列を読む（values）", () => {
    amount.values();
  }).run({ ...once, iterations: 10, warmupIterations: 2 });

  await bench("テキストの列を読む（values）", () => {
    text.values();
  }).run({ ...once, iterations: 10, warmupIterations: 2 });

  await bench("rowsWhere（数値の列の条件）", () => {
    sales.rowsWhere((i) => (values[i] ?? 0) > 1000);
  }).run({ ...once, iterations: 10, warmupIterations: 2 });

  await bench("数値の列をすべて書き換える（setValues と元に戻す）", () => {
    amount.setValues(doubled);
    wb.undo();
  }).run({ ...once, iterations: 5, warmupIterations: 1 });
});
