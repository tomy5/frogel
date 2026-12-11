import { existsSync, openAsBlob } from "node:fs";
import { test } from "vitest";
import { importCsv, previewCsv } from "../src/engine/io/csvLoader";
import { defaultContext } from "../src/engine/types/values";
import { Workbook } from "../src/engine/workbook";

// 100万行×20列での重複の削除（数えるだけと、消して元に戻すまで）。目標は並べ替えと同じ 500ms 以内（エンジン側だけの時間）
const FILE = "../samples/large/売上_100万行.csv";
const once = { time: 0, warmup: true, warmupTime: 0 };

test.skipIf(!existsSync(FILE))("重複の削除（100万行×20列）", async ({ bench }) => {
  const blob = await openAsBlob(FILE);
  const ctx = defaultContext();
  const preview = await previewCsv(blob, ctx);
  const { table } = await importCsv(blob, preview.columns, { id: "t1", name: "sales", ctx });
  const wb = new Workbook(defaultContext);
  wb.addTable(table);
  const idsOf = (names: string[]) => names.map((name) => table.columns.find((c) => c.meta.name === name)!.meta.id);
  const all = table.columns.filter((c) => c.meta.formula === undefined).map((c) => c.meta.id);

  const cases: [string, string[]][] = [
    ["すべての列（20列）", all],
    ["支店・担当者（重複が多い）", idsOf(["支店", "担当者"])],
    ["メモ（テキスト1列）", idsOf(["メモ"])],
  ];
  for (const [label, ids] of cases) {
    await bench(`数える：${label}`, () => {
      wb.countDuplicates("t1", ids);
    }).run({ ...once, iterations: 3, warmupIterations: 1 });
  }
  const many = idsOf(["支店", "担当者"]);
  await bench("消して元に戻す：支店・担当者", () => {
    if (wb.removeDuplicates("t1", many) > 0) wb.undo();
  }).run({ ...once, iterations: 3, warmupIterations: 1 });
});
