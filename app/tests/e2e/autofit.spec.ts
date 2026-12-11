import { expect, test, type Page } from "@playwright/test";
import { csv, importCsv, openApp, waitForGridDrawn } from "./helpers";

// 列の右端のダブルクリックで、列の幅を中身（列名と値）に合わせる。広すぎる列は 400px で止める
const LONG = "とても長い説明の文です。".repeat(20);
const DATA = `記号,説明,数\nA,${LONG},1\nB,短い,22\n`;

const widthOf = (page: Page, col: number) => page.evaluate((c) => window.__frogel!.grid!.cellBox(0, c)!.width, col);

/** 列 col の見出しの右端（列名の段の高さ）をダブルクリックする */
async function dblclickEdge(page: Page, col: number) {
  const canvas = (await page.locator("canvas").first().boundingBox())!;
  const cell = (await page.evaluate((c) => window.__frogel!.grid!.cellBox(0, c), col))!;
  await page.mouse.dblclick(canvas.x + cell.x + cell.width, canvas.y + 36);
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("説明.csv", DATA));
  await waitForGridDrawn(page);
});

test("列の右端をダブルクリックすると、列名と値がちょうど入る幅になる。長すぎる列は 400px で止める", async ({ page }) => {
  // テキストの列は初め 160px。「記号」と1文字の値なら狭くなる
  expect(await widthOf(page, 0)).toBe(160);
  await dblclickEdge(page, 0);
  await expect.poll(() => widthOf(page, 0)).toBeLessThan(120);
  expect(await widthOf(page, 0)).toBeGreaterThanOrEqual(48);
  // 長い文の列は上限の 400px
  await dblclickEdge(page, 1);
  await expect.poll(() => widthOf(page, 1)).toBe(400);
  // 列名の入力欄は開かない
  await expect(page.getByRole("textbox", { name: "列名の変更" })).toHaveCount(0);
});

test("列を丸ごと選んでいるときは、選んだ列をそれぞれ合わせる", async ({ page }) => {
  const canvas = (await page.locator("canvas").first().boundingBox())!;
  const header = async (col: number) => {
    const cell = (await page.evaluate((c) => window.__frogel!.grid!.cellBox(0, c), col))!;
    return { x: canvas.x + cell.x + cell.width / 2, y: canvas.y + 36 };
  };
  const a = await header(0);
  await page.mouse.click(a.x, a.y);
  const b = await header(1);
  await page.keyboard.down("Shift");
  await page.mouse.click(b.x, b.y);
  await page.keyboard.up("Shift");
  await dblclickEdge(page, 0);
  await expect.poll(() => widthOf(page, 1)).toBe(400);
  expect(await widthOf(page, 0)).toBeLessThan(120);
});
