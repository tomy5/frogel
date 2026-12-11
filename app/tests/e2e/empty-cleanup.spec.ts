import { expect, test, type Page } from "@playwright/test";
import { SMALL_CSV, activeTable, importCsv, openApp, openSaved, ribbonButton, saveBook, waitForGridDrawn } from "./helpers";

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

const status = (page: Page) => page.getByTestId("save-status");
const tableList = (page: Page) => page.getByRole("navigation", { name: "テーブル" }).getByRole("button");

test("値が何もないブックは保存もダウンロードもできない。⌘S では理由を出す", async ({ page }) => {
  const save = await ribbonButton(page, "保存");
  await expect(save).toBeDisabled();
  await expect(save).toHaveAttribute("title", /値が何もないので、保存するものがありません/);
  await expect(await ribbonButton(page, "ダウンロード")).toBeDisabled();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByTestId("notice")).toHaveText("保存：値が何もないので、保存するものがありません");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("空の行・テーブルを足すだけなら「保存していない変更」にしない", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  await expect(status(page)).toBeEmpty();
  await (await ribbonButton(page, "下に行を追加")).click();
  await page.getByRole("button", { name: "新しいテーブル" }).click();
  await expect(activeTable(page)).toHaveText("テーブル1");
  await expect(status(page)).toBeEmpty();
});

test("保存するとき、空のテーブル・行はファイルに入れない（画面の表からは消さない）", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await (await ribbonButton(page, "下に行を追加")).click();
  await expect(page.getByTestId("table-size")).toHaveText("6行 × 4列");
  await page.getByRole("button", { name: "新しいテーブル" }).click();
  await expect(tableList(page)).toHaveText([/sales-small/, /テーブル1/]);

  // 聞かずに保存する。画面の表はそのまま
  const saved = await saveBook(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(tableList(page)).toHaveText([/sales-small/, /テーブル1/]);

  // 開き直すと、空のものは入っていない
  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await openSaved(page, saved);
  await waitForGridDrawn(page);
  await expect(tableList(page)).toHaveText([/sales-small/]);
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
});
