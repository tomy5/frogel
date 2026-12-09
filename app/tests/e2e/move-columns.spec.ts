import { expect, test, type Page } from "@playwright/test";
import { cellText, clickCell, csv, importCsv, openApp, selection, waitForGridDrawn } from "./helpers";

// 列幅（商品はテキストなので広い）と、行番号の幅
const W = [160, 120, 120];
const LEFT = 48;

const SALES = "商品,金額,日付\nりんご,100,2026-01-15\nみかん,200,2026-02-01\n";

/** 1行目の値を左から（どの列がどこにあるかを見る） */
const firstRow = (page: Page) => Promise.all([0, 1, 2].map((c) => cellText(page, 0, c)));

/** 見出しの、列 col の x の割合 at（0 は左端、1 は右端）の画面上の位置 */
async function headerPoint(page: Page, col: number, at = 0.5): Promise<{ x: number; y: number }> {
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const x = LEFT + W.slice(0, col).reduce((a, b) => a + b, 0) + W[col]! * at;
  return { x: box.x + x, y: box.y + 36 };
}

async function dragHeader(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("売上.csv", SALES));
  await waitForGridDrawn(page);
});

test("選んだ列の見出しをドラッグして移す。移した列を選び、元に戻すと元の順", async ({ page }) => {
  // 商品の列を選んでから、日付の列の右半分へ
  const from = await headerPoint(page, 0);
  await page.mouse.click(from.x, from.y);
  await dragHeader(page, from, await headerPoint(page, 2, 0.8));
  await expect.poll(() => firstRow(page)).toEqual(["100", "2026-01-15", "りんご"]);
  await expect.poll(() => selection(page)).toEqual({ anchor: { row: 0, col: 2 }, focus: { row: 1, col: 2 } });

  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByTestId("notice")).toHaveText("元に戻しました：列の移動");
  await expect.poll(() => firstRow(page)).toEqual(["りんご", "100", "2026-01-15"]);
});

test("選んでいない列の見出しからのドラッグは、今までどおり列の範囲を選ぶ。続いた列はまとめて移す", async ({ page }) => {
  const a = await headerPoint(page, 0);
  await page.mouse.click(a.x, a.y);
  await dragHeader(page, await headerPoint(page, 1), await headerPoint(page, 2));
  expect(await firstRow(page)).toEqual(["りんご", "100", "2026-01-15"]);
  await expect.poll(() => selection(page)).toEqual({ anchor: { row: 0, col: 1 }, focus: { row: 1, col: 2 } });

  // 選んだ金額・日付の2列を、左端へ
  await dragHeader(page, await headerPoint(page, 2), await headerPoint(page, 0, 0.1));
  await expect.poll(() => firstRow(page)).toEqual(["100", "2026-01-15", "りんご"]);
  await expect.poll(() => selection(page)).toEqual({ anchor: { row: 0, col: 0 }, focus: { row: 1, col: 1 } });
});

test("選んだ列の見出しを押して動かさずに離すと、その列だけを選ぶ", async ({ page }) => {
  const a = await headerPoint(page, 0);
  const b = await headerPoint(page, 1);
  await page.mouse.click(a.x, a.y);
  await page.keyboard.down("Shift");
  await page.mouse.click(b.x, b.y);
  await page.keyboard.up("Shift");
  await expect.poll(() => selection(page)).toEqual({ anchor: { row: 0, col: 0 }, focus: { row: 1, col: 1 } });
  await page.mouse.click(b.x, b.y);
  await expect.poll(() => selection(page)).toEqual({ anchor: { row: 0, col: 1 }, focus: { row: 1, col: 1 } });
  // 列の設定のパネルが開いて表の幅が変わると値を読み直すので、届くのを待つ
  await expect.poll(() => firstRow(page)).toEqual(["りんご", "100", "2026-01-15"]);
});

test("ショートカットキーと右クリックのメニューで、列を左右へ移す。端では理由を出す", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("ControlOrMeta+Alt+Shift+ArrowRight");
  await expect.poll(() => firstRow(page)).toEqual(["100", "りんご", "2026-01-15"]);
  // 選択が移した先へ動いてから次を押す（先に押すと、前の位置の列を動かしてしまう）
  await expect.poll(() => selection(page).then((s) => s.anchor.col)).toBe(1);
  await page.keyboard.press("ControlOrMeta+Alt+Shift+ArrowRight");
  await expect.poll(() => firstRow(page)).toEqual(["100", "2026-01-15", "りんご"]);
  await expect.poll(() => selection(page)).toEqual({ anchor: { row: 0, col: 2 }, focus: { row: 1, col: 2 } });
  await page.keyboard.press("ControlOrMeta+Alt+Shift+ArrowRight");
  await expect(page.getByTestId("notice")).toHaveText("列を右へ移動：右端の列です");

  // 見出しを右クリックして、左へ
  const p = await headerPoint(page, 2);
  await page.mouse.click(p.x, p.y, { button: "right" });
  await page.getByRole("menu", { name: "列のメニュー" }).getByRole("menuitem", { name: "列を左へ移動" }).click();
  await expect.poll(() => firstRow(page)).toEqual(["100", "りんご", "2026-01-15"]);
});
