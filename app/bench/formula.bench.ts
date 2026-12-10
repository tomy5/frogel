import { existsSync, openAsBlob } from "node:fs";
import { test } from "vitest";
import { importCsv, previewCsv } from "../src/engine/io/csvLoader";
import { defaultContext } from "../src/engine/types/values";
import { Workbook } from "../src/engine/workbook";
import { Table } from "../src/engine/store/table";
import { createColumn } from "../src/engine/store/column";
import { DEFAULT_FORMAT } from "../src/shared/schema";

// 100万行×20列での計算列の再計算。目標は 200ms 以内（エンジン側だけの時間）。
// 値を1つ変えると、テーブルの計算列をすべて計算し直す（今は全行。変わった行だけにする工夫はまだ）。
// 1回に「値を変える」と「元に戻す」の2回の再計算が入るので、再計算1回はおよそ半分
const FILE = "../samples/large/売上_100万行.csv";
const once = { time: 0, warmup: true, warmupTime: 0 };

test.skipIf(!existsSync(FILE))("計算列の再計算（100万行×20列）", async ({ bench }) => {
  const blob = await openAsBlob(FILE);
  const ctx = defaultContext();
  const preview = await previewCsv(blob, ctx);
  const { table } = await importCsv(blob, preview.columns, { id: "t1", name: "sales", ctx });
  const wb = new Workbook(defaultContext);
  wb.addTable(table);
  const idOf = (name: string) => table.columns.find((c) => c.meta.name === name)!.meta.id;

  const formulas: [string, string][] = [
    ["掛け算", "[単価] * [数量]"],
    ["IF と比較", 'IF([金額] >= 10000, "大口", "小口")'],
    ["文字をつなぐ", '[支店] & "-" & [担当者]'],
    ["日付の差", 'DATEDIFF([日付], [納期], "day")'],
    // 集計の関数：列全体を1回なめてから、行ごとに割る
    ["構成比", "[金額] / SUM([金額])"],
    ["条件付きの件数", "COUNT([金額] >= 10000)"],
  ];
  for (const [label, formula] of formulas) {
    // 「メモ」の列を計算列にし、使っている列の値を1つ変えたときの時間を測る
    wb.setFormula("t1", idOf("メモ"), formula);
    const col = formula.includes("[単価]") ? "単価" : formula.includes("[金額]") ? "金額" : formula.includes("[支店]") ? "支店" : "納期";
    const value = col === "単価" ? "300" : col === "金額" ? "20000" : col === "支店" ? "福岡" : "2025-03-01";
    await bench(`${label}：${formula}`, () => {
      wb.setCell("t1", 0, idOf(col), value);
      wb.undo();
    }).run({ ...once, iterations: 3, warmupIterations: 1 });
    wb.undo();
  }
});

// LOOKUP：100万行の表から、ほかのテーブルの値を引く。引く先の値から行への表は、引く列と行が変わらないあいだ取っておく
test.skipIf(!existsSync(FILE))("LOOKUP の再計算（100万行×20列）", async ({ bench }) => {
  const blob = await openAsBlob(FILE);
  const ctx = defaultContext();
  const preview = await previewCsv(blob, ctx);
  const { table } = await importCsv(blob, preview.columns, { id: "t1", name: "sales", ctx });
  const wb = new Workbook(defaultContext);
  wb.addTable(table);
  const idOf = (name: string) => table.columns.find((c) => c.meta.name === name)!.meta.id;

  // 支店の一覧（支店・地域）。小さい表から引く
  const branch = table.columns.find((c) => c.meta.name === "支店")!;
  const names = new Set<string>();
  for (let r = 0; r < table.rowCount; r++) {
    // 支店は選択肢の列（値は選択肢の番号）
    const v = branch.data.value(table.slot(r));
    const label = typeof v === "number" ? branch.meta.options.find((o) => o.id === v)?.label : v;
    if (typeof label === "string") names.add(label);
  }
  const master = new Table("t2", "支店一覧");
  for (const [id, name, values] of [
    ["c1", "支店", [...names]],
    ["c2", "地域", [...names].map((n, i) => `地域${i % 5}-${n}`)],
  ] as const) {
    const data = createColumn("text");
    for (const v of values) data.push(v);
    master.columns.push({ meta: { id, name, type: "text", format: { ...DEFAULT_FORMAT }, options: [], width: 120 }, data });
  }
  master.nextColumnId = 3;
  master.resetOrder(names.size);
  wb.addTable(master);

  const formulas: [string, string][] = [
    [`小さい表（${names.size}行）から引く`, "LOOKUP([支店], 支店一覧[支店], 支店一覧[地域])"],
    ["100万行の表から引く", "LOOKUP([ID], sales[ID], sales[金額])"],
    ["100万行の表にあるか", "EXISTS([ID] + 1, sales[ID])"],
  ];
  for (const [label, formula] of formulas) {
    wb.setFormula("t1", idOf("メモ"), formula);
    await bench(`${label}：${formula}`, () => {
      wb.setCell("t1", 0, idOf("単価"), "300");
      wb.undo();
    }).run({ ...once, iterations: 3, warmupIterations: 1 });
    wb.undo();
  }
});
