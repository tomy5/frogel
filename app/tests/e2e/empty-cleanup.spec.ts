import { expect, test, type Page } from "@playwright/test";
import { SMALL_CSV, activeTable, importCsv, openApp, openBook, ribbonButton, waitForGridDrawn } from "./helpers";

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
  await (await ribbonButton(page, "新しいテーブル")).click();
  await expect(activeTable(page)).toHaveText("テーブル1");
  await expect(status(page)).toBeEmpty();
});

test("保存するとき、空のテーブル・行は確かめてから消す。「やめる」なら保存しない", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await (await ribbonButton(page, "下に行を追加")).click();
  await expect(page.getByTestId("table-size")).toHaveText("6行 × 4列");
  await (await ribbonButton(page, "新しいテーブル")).click();
  await expect(tableList(page)).toHaveText([/sales-small/, /テーブル1/]);

  // やめる：何も消さず、保存もしない
  await (await ribbonButton(page, "保存")).click();
  const confirm = page.getByRole("dialog", { name: "保存" });
  await expect(confirm).toContainText("空のテーブル・行・列は自動で削除されます。");
  await confirm.getByRole("button", { name: "やめる" }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(tableList(page)).toHaveText([/sales-small/, /テーブル1/]);

  // 削除して保存：消してから名前を聞き、保存する
  await (await ribbonButton(page, "保存")).click();
  await confirm.getByRole("button", { name: "削除して保存" }).click();
  await expect(tableList(page)).toHaveText([/sales-small/]);
  const saveDialog = page.getByRole("dialog", { name: "ブックを保存" });
  await saveDialog.getByRole("textbox", { name: "ブックの名前" }).fill("売上");
  await saveDialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(saveDialog).toBeHidden();
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  // 消したのは「元に戻す」で戻せる
  await expect(await ribbonButton(page, "元に戻す")).toHaveAttribute("title", /空のテーブル・行・列の削除/);

  // 開き直しても、空のものは出てこない
  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await openBook(page, "売上");
  await waitForGridDrawn(page);
  await expect(tableList(page)).toHaveText([/sales-small/]);
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
});
