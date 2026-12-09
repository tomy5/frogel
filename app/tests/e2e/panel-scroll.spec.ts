import { expect, test, type Page } from "@playwright/test";
import { csv, importCsv, openApp, waitForGridDrawn } from "./helpers";

// 右のパネルを開け閉めしても、表が左右に動かない（閉じて広くなったら、右に空いた分は空白で見せる）
// 20列：偶数番目（0, 2, …）はテキスト、奇数番目は数値
const HEAD = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? `文${i}` : `数${i}`)).join(",");
const ROW = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? `あ${i}` : `${i}`)).join(",");
const DATA = `${HEAD}\n${ROW}\n${ROW}\n`;

const panel = (page: Page) => page.getByRole("complementary", { name: "全文" });
const scrollX = (page: Page) => page.evaluate(() => window.__inoshika!.grid!.scrollPosition.x);
const select = (page: Page, col: number) =>
  page.evaluate((c) => window.__inoshika!.grid!.select({ anchor: { row: 0, col: c }, focus: { row: 0, col: c } }), col);

/** パネルの開け閉めで表の広さが変わり終わるのを待つ */
const frames = (page: Page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("広い表.csv", DATA));
  await waitForGridDrawn(page);
});

test("右端までスクロールしてから全文のパネルを閉じても、表は左右に動かない。左へスクロールすれば右の空きは詰まる", async ({ page }) => {
  // 右端の数値の列を選び、その左のテキストの列へ移ってパネルを開く
  await select(page, 19);
  await expect(panel(page)).toBeHidden();
  await page.keyboard.press("ArrowLeft");
  await expect(panel(page)).toBeVisible();
  await expect.poll(() => scrollX(page)).toBeGreaterThan(0);
  await frames(page);
  // 右端までスクロールしてから、数値の列へ移ってパネルを閉じる
  await page.evaluate(() => window.__inoshika!.grid!.scrollTo(1e9, 0));
  const before = await scrollX(page);
  await page.keyboard.press("ArrowRight");
  await expect(panel(page)).toBeHidden();
  await frames(page);
  expect(await scrollX(page)).toBe(before);
  // 右へはそれ以上進まない。左へ戻すと詰まり、そのあとはふつうの右の端まで
  await page.evaluate(() => window.__inoshika!.grid!.scrollTo(1e9, 0));
  expect(await scrollX(page)).toBe(before);
  await page.evaluate(() => window.__inoshika!.grid!.scrollTo(0, 0));
  await page.evaluate(() => window.__inoshika!.grid!.scrollTo(1e9, 0));
  expect(await scrollX(page)).toBeLessThan(before);
});

test("パネルを開いて選んだセルが右に隠れたら、見えるところまでスクロールする", async ({ page }) => {
  // 読み込んだ直後はテキストの列を選んでいてパネルが開いている。数値の列へ移ってパネルを閉じ、
  // 表が広くなってから右端の数値の列を選んで右端までスクロールする。すぐ左（右から2番目）はテキストの列
  await select(page, 1);
  await expect(panel(page)).toBeHidden();
  await frames(page);
  await select(page, 19);
  await expect.poll(() => scrollX(page)).toBeGreaterThan(0);
  const before = await scrollX(page);
  const shown = (c: number) =>
    page.evaluate((col) => {
      const r = window.__inoshika!.grid!.headerScreenRect(col);
      const canvas = document.querySelector<HTMLCanvasElement>("canvas[role=grid]")!.getBoundingClientRect();
      return r !== null && r.right <= canvas.right;
    }, c);
  expect(await shown(18)).toBe(true);
  // テキストの列へ移るとパネルが開いて表が狭くなる。その列が隠れないよう右へスクロールする
  await page.keyboard.press("ArrowLeft");
  await expect(panel(page)).toBeVisible();
  await expect.poll(() => scrollX(page)).toBeGreaterThan(before);
  await expect.poll(() => shown(18)).toBe(true);
});
