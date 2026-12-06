import { existsSync, openAsBlob } from "node:fs";
import { test } from "vitest";
import type { ColumnFilter } from "../src/shared/protocol";
import { importCsv, previewCsv } from "../src/engine/io/csvLoader";
import { matchRows, predicateForAll } from "../src/engine/query/filter";
import type { JobControl } from "../src/engine/search/find";
import { defaultContext } from "../src/engine/types/values";

// 100万行×20列の絞り込み（エンジン側だけ）。目標は「フィルタ・検索 200ms」。
// 時間は「すべての行を照らし合わせて見せる行を決める」と「見えている行の一覧を作る」の合計
const FILE = "../samples/large/売上_100万行.csv";
const once = { time: 0, warmup: true, warmupTime: 0 };
const control: JobControl = { shouldStop: () => false, pause: () => Promise.resolve() };

test.skipIf(!existsSync(FILE))("絞り込み（100万行×20列）", async ({ bench }) => {
  const blob = await openAsBlob(FILE);
  const ctx = defaultContext();
  const preview = await previewCsv(blob, ctx);
  const { table } = await importCsv(blob, preview.columns, { id: "t1", name: "sales", ctx });
  const id = (name: string) => table.columns.find((c) => c.meta.name === name)!.meta.id;
  const types = Object.fromEntries(table.columns.map((c) => [c.meta.name, `${c.meta.type}${"encoding" in c.data ? `/${(c.data as { encoding: string }).encoding}` : ""}`]));
  console.log(JSON.stringify(types));

  const cases: [string, ColumnFilter[]][] = [
    ["数値の範囲：金額 10000 以上", [{ columnId: id("金額"), condition: { kind: "range", min: "10000", max: "" } }]],
    ["日付の範囲：日付 2026-01-01〜2026-03-31", [{ columnId: id("日付"), condition: { kind: "range", min: "2026-01-01", max: "2026-03-31" } }]],
    ["値の一覧：支店 = 東京・大阪", [{ columnId: id("支店"), condition: { kind: "values", values: ["東京", "大阪"], empty: false } }]],
    ["テキストを含む（同じ値の多い列）：メモに「確認」", [{ columnId: id("メモ"), condition: { kind: "contains", text: "確認" } }]],
    ["テキストを含む（値の重ならない列）：電話番号に「1234」", [{ columnId: id("電話番号"), condition: { kind: "contains", text: "1234" } }]],
    ["空のセル：評価", [{ columnId: id("評価"), condition: { kind: "empty" } }]],
    [
      "3列の組み合わせ：支店・金額・日付",
      [
        { columnId: id("支店"), condition: { kind: "values", values: ["東京"], empty: false } },
        { columnId: id("金額"), condition: { kind: "range", min: "10000", max: "" } },
        { columnId: id("日付"), condition: { kind: "range", min: "2026-01-01", max: "" } },
      ],
    ],
  ];
  for (const [label, filters] of cases) {
    let rows = 0;
    await bench(label, async () => {
      const shown = await matchRows(table, predicateForAll(table, filters, ctx), control);
      table.setFilter(filters, shown);
      rows = table.viewCount();
    }).run({ ...once, iterations: 3, warmupIterations: 1 });
    table.setFilter([], null);
    console.log(`${label}：${rows.toLocaleString("ja-JP")}行`);
  }
});
