import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { activeTable, cellText, dropFile, openApp, ribbonButton, startFormulaColumn, waitForGridDrawn } from "./helpers";

// ほかのテーブルから値を引く（LOOKUP・EXISTS）。サンプルの samples/frogel/15_数式.frogel の「受注」は、在庫と社員名簿から引く
// 受注の列：受注番号・受注日・商品コード・数量・担当・商品名・在庫で足りるか・担当者・担当を確認

const grid = (page: Page) => page.getByRole("grid", { name: "表" });
const list = (page: Page) => page.getByRole("navigation", { name: "テーブル" });
const panel = (page: Page) => page.getByRole("complementary", { name: "列の設定" });
const formulaInput = (page: Page) => panel(page).getByRole("textbox", { name: "数式" });

async function openTable(page: Page, name: string) {
  await list(page).getByRole("button", { name, exact: true }).click();
  await expect(activeTable(page)).toHaveText(name);
  await waitForGridDrawn(page);
}

/** 列の見出しを押して、列の設定を開く */
async function openColumn(page: Page, col: number) {
  const box = (await grid(page).boundingBox())!;
  const cell = (await page.evaluate((c) => window.__frogel!.grid!.cellBox(0, c), col))!;
  // 列番号を押す（段の左端は絞り込みのボタン、右端は並べ替えのボタン）
  await page.mouse.click(box.x + cell.x + cell.width / 2, box.y + 10);
  await expect(panel(page)).toBeVisible();
}

async function tableMenu(page: Page, name: string, item: string) {
  await list(page).getByRole("button", { name, exact: true }).click({ button: "right" });
  await page.getByRole("menu", { name: "テーブルのメニュー" }).getByRole("menuitem", { name: item }).click();
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  const buffer = readFileSync(new URL("../../../samples/frogel/15_数式.frogel", import.meta.url));
  await dropFile(page, { name: "15_数式.frogel", mimeType: "application/zip", buffer });
  await expect(page.getByTestId("book-name")).toHaveText("15_数式");
  await openTable(page, "受注");
});

test("ほかのテーブルから値を引き、引いた先を変えると計算し直す。見つからない行は理由を出す", async ({ page }) => {
  await expect.poll(() => cellText(page, 0, 5)).toBe("コピー用紙 A4");
  expect(await cellText(page, 3, 5)).toBe("電卓 12桁");
  expect(await cellText(page, 5, 7)).toBe("（未登録）");
  expect(await cellText(page, 0, 7)).toBe("山田 太郎");
  // 5行目の商品コード 0999 は在庫にない
  expect(await cellText(page, 4, 5)).toBe("");
  await openColumn(page, 5);
  await expect(panel(page).getByTestId("formula-error-count")).toBeVisible();

  // 在庫の商品名を変えると、受注も変わる
  await openTable(page, "在庫");
  const box = (await grid(page).boundingBox())!;
  const cell = (await page.evaluate(() => window.__frogel!.grid!.cellBox(0, 1)))!;
  await page.mouse.click(box.x + cell.x + 20, box.y + cell.y + cell.height / 2);
  await page.keyboard.type("コピー用紙 A4 再生紙");
  await page.keyboard.press("Enter");
  await openTable(page, "受注");
  await expect.poll(() => cellText(page, 0, 5)).toBe("コピー用紙 A4 再生紙");
});

test("引いているテーブルの名前を変えると数式も書き換わり、使っているあいだは削除できない", async ({ page }) => {
  await tableMenu(page, "在庫", "名前を変更");
  const input = list(page).getByRole("textbox", { name: "テーブル名の変更" });
  await input.fill("在庫 12月");
  await input.press("Enter");
  await expect(list(page).getByRole("button", { name: "在庫 12月", exact: true })).toBeVisible();
  await openColumn(page, 5);
  await expect(formulaInput(page)).toHaveValue("LOOKUP([商品コード], '在庫 12月'[商品コード], '在庫 12月'[商品名])");
  await expect.poll(() => cellText(page, 0, 5)).toBe("コピー用紙 A4");

  await tableMenu(page, "社員名簿", "テーブルを削除");
  await page.getByRole("dialog").getByRole("button", { name: "削除する" }).click();
  await expect(page.getByRole("alert")).toContainText("「社員名簿」は2つの列の数式（「受注」の「担当者」・「受注」の「担当を確認」）で使っているので削除できません");
  await expect(list(page).getByRole("button", { name: "社員名簿", exact: true })).toBeVisible();
});

test("数式の欄でテーブル名を打つと候補に出て、選ぶとそのテーブルの列名の候補が出る", async ({ page }) => {
  // 一番左の列を選んでいるので、計算列はそのすぐ右（2列目）に入る
  await grid(page).focus();
  await startFormulaColumn(page);
  await formulaInput(page).fill("");
  await formulaInput(page).pressSequentially("LOOKUP([担当], 社員");
  const table = page.locator(".formula-suggestion", { hasText: "社員名簿[" });
  await expect(table).toBeVisible();
  await table.click();
  await expect(formulaInput(page)).toHaveValue("LOOKUP([担当], 社員名簿[");
  await expect(page.locator(".formula-suggestion", { hasText: "[入社日]" })).toBeVisible();
  await formulaInput(page).pressSequentially("社員番号], 社員名簿[部署])");
  await expect(panel(page).locator(".fx-column", { hasText: "社員名簿[社員番号]" })).toBeVisible();
  await formulaInput(page).press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("営業");
});

test("ヘルプの「数式の書き方」に LOOKUP・EXISTS と、例で引くテーブルを出す", async ({ page }) => {
  await (await ribbonButton(page, "数式の書き方")).click();
  const dialog = page.getByRole("dialog", { name: "数式の書き方" });
  await expect(dialog.getByTestId("formula-lookup-sample")).toContainText("価格表");
  await expect(dialog.getByRole("table").filter({ hasText: "LOOKUP(探す値, テーブル[探す列], テーブル[返す列][, 見つからないときの値])" })).toContainText("¥1,000");
});
