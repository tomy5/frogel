import { existsSync, openAsBlob } from "node:fs";
import { test } from "vitest";
import { importCsv, previewCsv } from "../src/engine/io/csvLoader";
import { defaultContext } from "../src/engine/types/values";
import { Workbook } from "../src/engine/workbook";

// 100万行×20列での並べ替え（1列と、複数の列）。目標は 500ms 以内。型ごとに測る（エンジン側だけの時間）
const FILE = "../samples/large/売上_100万行.csv";
const once = { time: 0, warmup: true, warmupTime: 0 };

test.skipIf(!existsSync(FILE))("並べ替え（100万行×20列）", async ({ bench }) => {
  const blob = await openAsBlob(FILE);
  const ctx = defaultContext();
  const preview = await previewCsv(blob, ctx);
  const { table } = await importCsv(blob, preview.columns, { id: "t1", name: "sales", ctx });
  const wb = new Workbook(defaultContext);
  wb.addTable(table);
  const byName = (name: string) => {
    const column = table.columns.find((c) => c.meta.name === name)!;
    return { id: column.meta.id, label: `${name}（${column.meta.type}）` };
  };

  for (const name of ["金額", "日付", "状態", "担当者", "メモ"]) {
    const { id, label } = byName(name);
    for (const direction of ["asc", "desc"] as const) {
      await bench(`${label}で${direction === "asc" ? "昇順" : "降順"}`, () => {
        wb.sortRows("t1", [{ columnId: id, direction }]);
        wb.undo();
      }).run({ ...once, iterations: 3, warmupIterations: 1 });
    }
  }

  // 複数の列：1つ目が同じ行を2つ目、3つ目で並べる
  const multi = [
    ["担当者", "日付", "金額"],
    ["状態", "担当者", "メモ"],
  ];
  for (const names of multi) {
    const keys = names.map((name, i) => ({ columnId: byName(name).id, direction: i === 0 ? ("asc" as const) : ("desc" as const) }));
    await bench(`${names.join("→")}`, () => {
      wb.sortRows("t1", keys);
      wb.undo();
    }).run({ ...once, iterations: 3, warmupIterations: 1 });
  }
});
