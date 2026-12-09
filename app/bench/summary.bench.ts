import { existsSync, openAsBlob } from "node:fs";
import { test } from "vitest";
import type { SummaryKind } from "../src/shared/schema";
import { importCsv, previewCsv } from "../src/engine/io/csvLoader";
import { matchRows, predicateForAll } from "../src/engine/query/filter";
import { defaultContext } from "../src/engine/types/values";
import { Workbook } from "../src/engine/workbook";

// 100万行×20列での集計行。値を1つ変えたあとに、集計を選んだ列を計算し直す時間（エンジン側だけ）。
// 1回に「値を変える」と「元に戻す」の2回の集計が入るので、1回はおよそ半分
const FILE = "../samples/large/売上_100万行.csv";
const once = { time: 0, warmup: true, warmupTime: 0 };

test.skipIf(!existsSync(FILE))("集計行（100万行×20列）", async ({ bench }) => {
  const blob = await openAsBlob(FILE);
  const ctx = defaultContext();
  const preview = await previewCsv(blob, ctx);
  const { table } = await importCsv(blob, preview.columns, { id: "t1", name: "sales", ctx });
  const wb = new Workbook(defaultContext);
  wb.addTable(table);
  const idOf = (name: string) => table.columns.find((c) => c.meta.name === name)!.meta.id;

  const cases: [string, SummaryKind][] = [
    ["金額", "sum"],
    ["金額", "average"],
    ["金額", "median"],
    ["日付", "median"],
    ["日付", "max"],
    ["担当者", "distinct"],
    ["支店", "distinct"],
  ];
  for (const [name, kind] of cases) {
    wb.updateColumn("t1", idOf(name), { summary: kind });
    await bench(`${name} の ${kind}`, () => {
      wb.setCell("t1", 0, idOf(name), name === "日付" ? "2026-12-31" : name === "金額" ? "1" : "福岡");
      wb.tableInfo("t1");
      wb.undo();
      wb.tableInfo("t1");
    }).run({ ...once, iterations: 3, warmupIterations: 1 });
    wb.updateColumn("t1", idOf(name), { summary: null });
  }

  // 集計の式：条件付きの合計
  wb.setSummaryFormula("t1", idOf("金額"), 'SUM([金額], [支店] = "東京")');
  await bench('式 SUM([金額], [支店] = "東京")', () => {
    wb.setCell("t1", 0, idOf("金額"), "1");
    wb.tableInfo("t1");
    wb.undo();
    wb.tableInfo("t1");
  }).run({ ...once, iterations: 3, warmupIterations: 1 });
  wb.setSummaryFormula("t1", idOf("金額"), null);

  // 集計の一覧を開いたとき：選べる集計すべての値を1回で求める
  for (const name of ["金額", "日付", "担当者"]) {
    await bench(`${name} の一覧の値（すべての集計）`, () => {
      wb.summaryPreview("t1", idOf(name));
    }).run({ ...once, iterations: 3, warmupIterations: 1 });
  }

  // 5列すべてに集計を付け、絞り込み（約半分の行）の中で集計する
  for (const [name, kind] of cases) wb.updateColumn("t1", idOf(name), { summary: kind });
  const filters = [{ columnId: idOf("金額"), condition: { kind: "range" as const, min: "10000", max: "" } }];
  table.setFilter(filters, await matchRows(table, predicateForAll(table, filters, ctx), { shouldStop: () => false, pause: () => Promise.resolve() }));
  await bench(`5列・絞り込み中（${table.viewCount().toLocaleString("ja-JP")}行）`, () => {
    wb.setCell("t1", 0, idOf("金額"), "1");
    wb.tableInfo("t1");
    wb.undo();
    wb.tableInfo("t1");
  }).run({ ...once, iterations: 3, warmupIterations: 1 });
});
