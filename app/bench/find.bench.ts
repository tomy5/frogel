import { existsSync, openAsBlob } from "node:fs";
import { test } from "vitest";
import { importCsv, previewCsv } from "../src/engine/io/csvLoader";
import { findInTable, replacementsInTable, type JobControl } from "../src/engine/search/find";
import { LocalRunner } from "../src/engine/search/runner";
import { defaultContext } from "../src/engine/types/values";

// 100万行×20列の表全体の検索（エンジン側だけ。正規表現も同じスレッドで照らし合わせた時間で、
// ブラウザでは検索用の Worker との受け渡しの分が加わる）。目標は「最初の1件を選ぶまで 200ms」（全部を数え終えるまでは測って報告するだけ）
const FILE = "../samples/large/売上_100万行.csv";
const once = { time: 0, warmup: true, warmupTime: 0 };
const control: JobControl = { shouldStop: () => false, pause: () => Promise.resolve() };

test.skipIf(!existsSync(FILE))("検索（100万行×20列）", async ({ bench }) => {
  const blob = await openAsBlob(FILE);
  const ctx = defaultContext();
  const preview = await previewCsv(blob, ctx);
  const { table } = await importCsv(blob, preview.columns, { id: "t1", name: "sales", ctx });
  const runner = new LocalRunner();

  const cases: [string, string, boolean][] = [
    ["ふつうの検索：見つからない文字", "存在しない文字", false],
    ["ふつうの検索：よくある文字（10万件で打ち切り）", "1", false],
    ["ふつうの検索：まれな文字", "999999", false],
    ["正規表現：^\\d{4}-12-31$", "^\\d{4}-12-31$", true],
  ];
  for (const [label, query, regex] of cases) {
    let found = 0;
    await bench(label, async () => {
      found = (await findInTable(table, { query, regex }, runner, control))!.total;
    }).run({ ...once, iterations: 3, warmupIterations: 1 });
    console.log(`${label}：${found.toLocaleString("ja-JP")}件`);
  }
  // 最初の1件を選ぶまで（真ん中の行を起点に、下へ探して最初に当たったセルを知らせるまで）
  for (const [label, query] of [["100件ほどある文字", "C08711"], ["1件だけの文字（起点から50万行先）", "999999"], ["見つからない文字", "存在しない文字"]] as const) {
    let firstMs = 0;
    await bench(`最初の1件まで：${label}`, async () => {
      const t0 = performance.now();
      firstMs = -1;
      await findInTable(table, { query, regex: false }, runner, control, undefined, {
        row: 500_000,
        col: 0,
        onFirst: () => (firstMs = performance.now() - t0),
      });
    }).run({ ...once, iterations: 3, warmupIterations: 1 });
    console.log(`最初の1件まで：${label}：${firstMs < 0 ? "見つからない" : `${firstMs.toFixed(0)}ms`}`);
  }
  await bench("すべて置換の値づくり：まれな文字", async () => {
    await replacementsInTable(table, { query: "999999", regex: false }, "x", runner, control);
  }).run({ ...once, iterations: 3, warmupIterations: 1 });
});
