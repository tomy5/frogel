import { expect, test, type Page } from "@playwright/test";
import { cellText, csv, importCsv, openApp, ribbonButton, selection, waitForGridDrawn } from "./helpers";

// 数式を打っている途中に表の列を押すと、その列名が入る（Excel でセルを押すと A1 が入るのと同じ）
const DATA = "商品,単価,数量\nりんご,100,3\nみかん,200,0\n";

const grid = (page: Page) => page.getByRole("grid", { name: "表" });
const panel = (page: Page) => page.getByRole("complementary", { name: "列の設定" });
const formulaInput = (page: Page) => panel(page).getByRole("textbox", { name: "数式" });
const editor = (page: Page) => page.getByTestId("cell-editor");

/** セル（row が -1 なら見出し）を押す */
async function press(page: Page, row: number, col: number) {
  const box = (await grid(page).boundingBox())!;
  if (row < 0) {
    const r = (await page.evaluate((c) => window.__inoshika!.grid!.headerScreenRect(c), col))!;
    await page.mouse.click(r.left + 12, (r.top + r.bottom) / 2);
    return;
  }
  const cell = (await page.evaluate(([r, c]) => window.__inoshika!.grid!.cellBox(r!, c!), [row, col]))!;
  await page.mouse.click(box.x + cell.x + 12, box.y + cell.y + cell.height / 2);
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("売上.csv", DATA));
  await waitForGridDrawn(page);
});

test("列の設定の数式の欄：表の列を押すと列名が入り、選んだセルは動かない", async ({ page }) => {
  await grid(page).press("ArrowRight");
  await grid(page).press("ArrowRight");
  await (await ribbonButton(page, "計算列を追加")).click();
  await expect(formulaInput(page)).toBeFocused();
  const before = await selection(page);

  await press(page, 1, 1);
  await expect(formulaInput(page)).toHaveValue("[単価]");
  await expect(formulaInput(page)).toBeFocused();
  await page.keyboard.type(" * ");
  // 見出しを押しても入る。続けて別の列を押すと、いま入れた列名と置き換わる
  await press(page, -1, 0);
  await expect(formulaInput(page)).toHaveValue("[単価] * [商品]");
  await press(page, 0, 2);
  await expect(formulaInput(page)).toHaveValue("[単価] * [数量]");
  expect(await selection(page)).toEqual(before);
  await expect(page.getByRole("complementary", { name: "全文" })).toHaveCount(0);

  // この列自身は入れない
  await page.keyboard.type(" + ");
  await press(page, 0, 3);
  await expect(panel(page).getByRole("alert")).toContainText("この列自身は数式で使えません");
  await expect(formulaInput(page)).toHaveValue("[単価] * [数量] + ");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 3)).toBe("300");
});

test("列の設定の数式の欄：値を置けない位置で押すと、欄から抜けて押したセルを選ぶ", async ({ page }) => {
  await grid(page).press("ArrowRight");
  await grid(page).press("ArrowRight");
  await (await ribbonButton(page, "計算列を追加")).click();
  await formulaInput(page).fill("[単価]");
  await press(page, 1, 2);
  await expect.poll(async () => (await selection(page)).anchor).toEqual({ row: 1, col: 2 });
  await expect(formulaInput(page)).toHaveCount(0);
});

test("セルで「=」から打つ数式：表の列を押すと列名が入り、Enter で計算列になる", async ({ page }) => {
  await page.evaluate(() => window.__inoshika!.grid!.select({ anchor: { row: 0, col: 3 }, focus: { row: 0, col: 3 } }));
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type("=");
  await press(page, 1, 1);
  await expect(editor(page)).toHaveValue("=[単価]");
  await page.keyboard.type("*");
  await press(page, -1, 2);
  await expect(editor(page)).toHaveValue("=[単価]*[数量]");
  expect((await selection(page)).anchor).toEqual({ row: 0, col: 3 });
  // 入力中の列そのものは入れない（セルの下には数式の案内が重なっているので、見出しを押す）
  await page.keyboard.type("+");
  await press(page, -1, 3);
  await expect(page.getByRole("alert")).toContainText("この列自身は数式で使えません");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 3)).toBe("300");
});
