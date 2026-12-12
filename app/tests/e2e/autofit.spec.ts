import { expect, test, type Page } from "@playwright/test";
import { csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "./helpers";

// 列の右端のダブルクリックとリボンの「幅を合わせる」で、列の幅を中身（列名とすべての行の値）に合わせる。広すぎる列は 400px で止める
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

test("リボンの「幅を合わせる」：列を丸ごと選んでいなければ、すべての列を合わせる。離れた行の値も入る", async ({ page }) => {
  const rows = Array.from({ length: 3000 }, (_, i) => `A,${i === 2800 ? "離れた行にある、少し長い値" : "短い"}`);
  await importCsv(page, csv("離れた行.csv", `記号,説明\n${rows.join("\n")}\n`));
  await waitForGridDrawn(page);
  await page.evaluate(() => window.__frogel!.grid!.select({ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } }));
  await (await ribbonButton(page, "幅を合わせる")).click();
  await expect(page.getByTestId("notice")).toHaveText("2列の幅を中身に合わせました");
  expect(await widthOf(page, 0)).toBeLessThan(120);
  // 全角13字（169px）と左右の余白が入る幅
  expect(await widthOf(page, 1)).toBeGreaterThanOrEqual(169 + 20);
  expect(await widthOf(page, 1)).toBeLessThan(220);
});

test("リボンの「幅を合わせる」：列を丸ごと選んでいれば、その列だけを合わせる", async ({ page }) => {
  const before = await widthOf(page, 0);
  await page.evaluate(() => window.__frogel!.grid!.select({ anchor: { row: 0, col: 1 }, focus: { row: 1, col: 1 } }));
  await (await ribbonButton(page, "幅を合わせる")).click();
  await expect.poll(() => widthOf(page, 1)).toBe(400);
  expect(await widthOf(page, 0)).toBe(before);
});

test("行が多い表では、時間がかかることを先に伝える。やめれば幅は変わらない", async ({ page }) => {
  await importCsv(page, csv("多い.csv", `記号,数\n${"A,1\n".repeat(1_000_000)}`));
  await waitForGridDrawn(page);
  const before = await widthOf(page, 0);
  await (await ribbonButton(page, "幅を合わせる")).click();
  const dialog = page.getByRole("dialog", { name: "列の幅を中身に合わせますか？" });
  await expect(dialog).toContainText("この表は1,000,000行あります。2列のすべての行の値を調べるので、時間がかかることがあります。");
  await dialog.getByRole("button", { name: "やめる" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await widthOf(page, 0)).toBe(before);
  await (await ribbonButton(page, "幅を合わせる")).click();
  await dialog.getByRole("button", { name: "幅を合わせる" }).click();
  await expect(page.getByTestId("notice")).toHaveText("2列の幅を中身に合わせました");
  expect(await widthOf(page, 0)).toBeLessThan(before);
  await expect(page.getByTestId("cell-editor")).toBeFocused();
});
