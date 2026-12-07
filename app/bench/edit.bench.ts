import { existsSync, openAsBlob } from "node:fs";
import { test } from "vitest";
import { importCsv, previewCsv } from "../src/engine/io/csvLoader";
import { MemoryStore, restoreInto, takeSaveBatch } from "../src/engine/persist/snapshot";
import { defaultContext } from "../src/engine/types/values";
import { Workbook } from "../src/engine/workbook";

// 100万行×20列での編集・保存・復元（エンジン側だけの時間。IndexedDB を含む時間は bench:browser で測る）
const FILE = "../samples/large/売上_100万行.csv";
const once = { time: 0, warmup: true, warmupTime: 0 };

test.skipIf(!existsSync(FILE))("編集と保存（100万行×20列）", async ({ bench }) => {
  const blob = await openAsBlob(FILE);
  const ctx = defaultContext();
  const preview = await previewCsv(blob, ctx);
  const { table } = await importCsv(blob, preview.columns, { id: "t1", name: "sales", ctx });
  const wb = new Workbook(defaultContext);
  wb.addTable(table);
  const amount = table.columns.find((c) => c.meta.type === "number" || c.meta.type === "currency")!.meta.id;
  const store = new MemoryStore();
  const first = takeSaveBatch(wb)!;
  await store.write(first.deletes, first.puts);

  let i = 0;
  await bench("1セルの編集＋その行の再取得", () => {
    const row = (i++ * 7919) % table.rowCount;
    wb.setCell("t1", row, amount, String(i));
    table.readRows(Math.max(0, row - 50), 100);
  }).run({ ...once, iterations: 1000, warmupIterations: 50 });

  await bench("1セルの編集のあとの保存の準備（変わったチャンクだけ）", () => {
    wb.setCell("t1", (i++ * 7919) % table.rowCount, amount, String(i));
    takeSaveBatch(wb);
  }).run({ ...once, iterations: 200, warmupIterations: 10 });

  await bench("テーブルのコピーと元に戻す", () => {
    wb.duplicateTable("t1");
    wb.undo();
  }).run({ ...once, iterations: 5, warmupIterations: 1 });

  await bench("1万行の削除と元に戻す", () => {
    wb.deleteRows("t1", 1000, 11_000);
    wb.undo();
  }).run({ ...once, iterations: 20, warmupIterations: 2 });

  await bench("画面に返すブックの情報（info。空のブックかを調べる分を含む）", () => {
    wb.info();
  }).run({ ...once, iterations: 200, warmupIterations: 10 });

  await bench("保存の前に空のテーブル・行・列を探す（空のものがないとき）", () => {
    wb.findBlanks();
  }).run({ ...once, iterations: 20, warmupIterations: 2 });

  // 空の行と空の列が1つずつあるとき（空の列は100万行すべてを見て、やっと空と分かる）
  wb.addRows("t1", 500_000, 1);
  wb.addColumns("t1", 0, 1);
  await bench("保存の前に空のテーブル・行・列を探す（空の行と列が1つずつあるとき）", () => {
    wb.findBlanks();
  }).run({ ...once, iterations: 20, warmupIterations: 2 });

  await bench("書き出し用に空の行・列を除いたテーブルを作る", () => {
    wb.tablesWithoutBlanks();
  }).run({ ...once, iterations: 20, warmupIterations: 2 });

  await bench("空の行と列を消して元に戻す", () => {
    wb.removeBlanks();
    wb.undo();
  }).run({ ...once, iterations: 20, warmupIterations: 2 });
  wb.undo();
  wb.undo();

  await bench("復元（メモリ上の保存先から）", async () => {
    await restoreInto(new Workbook(defaultContext), store);
  }).run({ ...once, iterations: 5, warmupIterations: 1 });
});
