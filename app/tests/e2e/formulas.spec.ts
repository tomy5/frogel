import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { activeTable, cellText, csv, dropFile, importCsv, openApp, ribbonButton, selection, waitForGridDrawn } from "./helpers";

// 計算列：列の設定で数式を書くと、その列のすべての行に同じ式がかかる
const DATA = "商品,単価,数量\nりんご,100,3\nみかん,200,0\nぶどう,,2\n";

const panel = (page: Page) => page.getByRole("complementary", { name: "列の設定" });
const formulaInput = (page: Page) => panel(page).getByRole("textbox", { name: "数式" });

async function cellPoint(page: Page, row: number, col: number): Promise<{ x: number; y: number }> {
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const cell = await page.evaluate(([r, c]) => window.__inoshika!.grid!.cellBox(r!, c!), [row, col]);
  expect(cell).not.toBeNull();
  return { x: box.x + cell!.x + 20, y: box.y + cell!.y + cell!.height / 2 };
}

/** 挿入タブの「計算列を追加」で右に列を足し、数式を書いて確定する */
async function addFormulaColumn(page: Page, formula: string): Promise<void> {
  await (await ribbonButton(page, "計算列を追加")).click();
  await expect(formulaInput(page)).toBeFocused();
  await formulaInput(page).fill(formula);
  await expect(panel(page).getByTestId("formula-type")).toBeVisible();
  await formulaInput(page).press("ControlOrMeta+Enter");
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("売上.csv", DATA));
  await waitForGridDrawn(page);
  // 一番右の列（数量）を選んでおく（計算列はその右に足す）
  await page.getByRole("grid", { name: "表" }).press("ArrowRight");
  await page.getByRole("grid", { name: "表" }).press("ArrowRight");
});

test("計算列を追加して数式を書くと、すべての行を計算する。計算できない行は赤い印と理由を出す", async ({ page }) => {
  await (await ribbonButton(page, "計算列を追加")).click();
  await expect(formulaInput(page)).toBeFocused();
  await formulaInput(page).fill("[単価] * [数量]");
  await expect(panel(page).getByTestId("formula-type")).toHaveText("結果の型：数値");
  await formulaInput(page).press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 3)).toBe("300");
  await waitForGridDrawn(page);
  expect(await cellText(page, 1, 3)).toBe("0");
  expect(await cellText(page, 2, 3)).toBe("");
  expect(await page.evaluate(() => window.__inoshika!.grid!.cellError(2, 3))).toBe("[単価] が空のため計算できません");
  expect(await page.evaluate(() => window.__inoshika!.grid!.typeIconName(3))).toBe("数式（結果は数値）");
  await expect(panel(page).getByTestId("formula-error-count")).toContainText("1行は計算できません");
  // 印のセルにマウスを乗せると理由が出る
  const p = await cellPoint(page, 2, 3);
  await page.mouse.move(p.x, p.y);
  await expect(page.getByRole("grid", { name: "表" })).toHaveAttribute("title", "計算できません：[単価] が空のため計算できません");
});

test("使っている列の値を変えると計算し直す", async ({ page }) => {
  await addFormulaColumn(page, "[単価] * [数量]");
  await expect.poll(() => cellText(page, 0, 3)).toBe("300");
  // ぶどうの単価を入れる
  const p = await cellPoint(page, 2, 1);
  await page.mouse.click(p.x, p.y);
  await page.keyboard.type("50");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 2, 3)).toBe("100");
  expect(await page.evaluate(() => window.__inoshika!.grid!.cellError(2, 3))).toBeNull();
});

test("正しくない数式は、理由を出して付けない", async ({ page }) => {
  await (await ribbonButton(page, "計算列を追加")).click();
  await formulaInput(page).fill("[単価] + [ない列]");
  await expect(panel(page).getByTestId("formula-error")).toContainText("「ない列」という列はありません");
  await formulaInput(page).press("ControlOrMeta+Enter");
  await expect(page.getByRole("button", { name: "計算列にする" })).toBeVisible();
  expect(await page.evaluate(() => window.__inoshika!.grid!.typeIconName(3))).not.toContain("数式");
});

test("計算列のセルに打とうとすると、入力を始めずに理由を出す", async ({ page }) => {
  await addFormulaColumn(page, "[数量] * 2");
  await expect.poll(() => cellText(page, 0, 3)).toBe("6");
  const p = await cellPoint(page, 0, 3);
  await page.mouse.click(p.x, p.y);
  await page.keyboard.type("9");
  await expect(page.getByTestId("notice")).toContainText("数式で計算している列なので、セルの値は直接変えられません");
  await expect(page.getByTestId("cell-editor")).toHaveClass(/idle/);
  expect(await cellText(page, 0, 3)).toBe("6");
});

test("値のある列を計算列にするときは、置き換わる数を出して確かめる。数式をやめると値を残す", async ({ page }) => {
  // 商品の列を選び、列の設定の型で「数式」を選ぶ
  await page.evaluate(() => window.__inoshika!.grid!.select({ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } }));
  await (await ribbonButton(page, "列の設定")).click();
  await panel(page).getByRole("radio", { name: "数式" }).click();
  await formulaInput(page).fill('[数量] & "個"');
  await expect(panel(page).getByTestId("formula-type")).toHaveText("結果の型：テキスト");
  await panel(page).getByRole("button", { name: "計算列にする" }).click();
  const dialog = page.getByRole("dialog", { name: "計算列にする" });
  await expect(dialog).toContainText("3行の値を、数式の結果で置き換えます");
  await dialog.getByRole("button", { name: "置き換える" }).click();
  await expect.poll(() => cellText(page, 0, 0)).toBe("3個");
  // ほかの型は選べない
  await expect(panel(page).getByRole("radio", { name: "数値" })).toBeDisabled();
  await panel(page).getByRole("button", { name: "数式をやめる" }).click();
  await expect(panel(page).getByRole("radio", { name: "数値" })).toBeEnabled();
  expect(await cellText(page, 0, 0)).toBe("3個");
  expect(await selection(page)).toMatchObject({ anchor: { row: 0, col: 0 } });
});

test("FULLWIDTH で全角に、HALFWIDTH で半角にする（HALFWIDTH はカタカナを全角のまま残す）", async ({ page }) => {
  await addFormulaColumn(page, '[商品] & FULLWIDTH(" ｶﾞｽ1")');
  await expect.poll(() => cellText(page, 0, 3)).toBe("りんご　ガス１");
  await addFormulaColumn(page, 'HALFWIDTH([商品] & "　ＡＢ－１ガス")');
  await expect.poll(() => cellText(page, 0, 4)).toBe("りんご AB-1ガス");
});

test("ヘルプの「数式の書き方」に関数の一覧を出す。列の設定の数式の欄からも開ける", async ({ page }) => {
  await (await ribbonButton(page, "数式の書き方")).click();
  const dialog = page.getByRole("dialog", { name: "数式の書き方" });
  await expect(dialog.getByRole("table").filter({ hasText: "ROUND(数, 小数の桁数)" })).toBeVisible();
  await expect(dialog.getByRole("table").filter({ hasText: "SUM(値[, 条件])" })).toBeVisible();
  await expect(dialog.getByRole("table").filter({ hasText: "PI()" })).toContainText("円周率");
  await expect(dialog).not.toContainText("準備中");
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await expect(dialog).toHaveCount(0);
  await (await ribbonButton(page, "計算列を追加")).click();
  await panel(page).getByRole("button", { name: "数式の書き方と関数の一覧" }).click();
  await expect(dialog).toBeVisible();
});

test("計算列のサンプル（samples/15_数式.ishk）を開くと、計算した値と、わざと入れた計算できない行が出る", async ({ page }) => {
  await openApp(page);
  const buffer = readFileSync(new URL("../../../samples/15_数式.ishk", import.meta.url));
  await dropFile(page, { name: "15_数式.ishk", mimeType: "application/zip", buffer });
  await expect(page.getByTestId("book-name")).toHaveText("15_数式");
  await expect(activeTable(page)).toHaveText("見積の明細");
  await expect(page.getByRole("navigation", { name: "テーブル" }).locator(".table-name")).toHaveText(["見積の明細", "在庫", "社員名簿", "受注"]);
  await waitForGridDrawn(page);
  // 小計（7列目）と区分（10列目）。8行目は単価が空なので計算できない
  await expect.poll(() => cellText(page, 0, 6)).toBe("¥9,600");
  expect(await cellText(page, 0, 9)).toBe("大口");
  expect(await page.evaluate(() => window.__inoshika!.grid!.cellError(7, 6))).toBe("[単価] が空のため計算できません");
});
