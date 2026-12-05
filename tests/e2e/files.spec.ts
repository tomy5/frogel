import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { SMALL_CSV, cellText, clickCell, csv, importCsv, openApp, saveBook } from "./helpers";

const W = [120, 160, 160, 120];

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

/** 「開く」→「ファイルから開く…」でファイルを選ぶ */
async function openFromFile(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) {
  await page.getByRole("button", { name: "開く", exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("dialog", { name: "ブックを開く" }).getByRole("button", { name: "ファイルから開く…" }).click();
  await (await chooser).setFiles(file);
}

test("「ファイルに保存」で .sheetless をダウンロードし、「開く」からそのファイルを開ける", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  await clickCell(page, 0, 1, W);
  await page.keyboard.type("仙台");
  await page.keyboard.press("Enter");
  await saveBook(page, "12月の売上");

  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "ファイルに保存" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("12月の売上.sheetless");
  await expect(page.getByTestId("notice")).toHaveText("「12月の売上.sheetless」に保存しました（ダウンロード）");
  const saved = await download.path();

  // 新しいブックにしてから、保存したファイルを開く
  await page.getByRole("button", { name: "新しいブック" }).click();
  await expect(page.getByTestId("book-name")).toHaveText("ブック1");
  await openFromFile(page, { name: "12月の売上.sheetless", mimeType: "application/zip", buffer: readFileSync(saved) });
  // ファイルの名前がブックの名前になる。ブラウザの中にはまだ保存していない
  await expect(page.getByTestId("book-name")).toHaveText("12月の売上");
  await expect(page.getByTestId("save-status")).toHaveText("まだ保存していません");
  await expect(page.getByRole("textbox", { name: "テーブル名" })).toHaveValue("sales-small");
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await expect.poll(() => cellText(page, 0, 1)).toBe("仙台");
  expect(await cellText(page, 0, 3)).toBe("9,600");
  // 開いただけなので、元に戻す操作はない
  await expect(page.getByRole("button", { name: "元に戻す" })).toBeDisabled();
});

test("「開く」から CSV を選ぶと、型を確かめてから新しいブックとして開く。今のブックの変更は先に聞く", async ({ page }) => {
  await clickCell(page, 0, 0, [120]);
  await page.keyboard.type("メモ");
  await page.keyboard.press("Enter");

  await openFromFile(page, SMALL_CSV);
  const ask = page.getByRole("dialog", { name: "保存していない変更があります" });
  await ask.getByRole("button", { name: "保存する" }).click();
  const saveDialog = page.getByRole("dialog", { name: "ブックを保存" });
  await saveDialog.getByRole("textbox", { name: "ブックの名前" }).fill("メモ帳");
  await saveDialog.getByRole("button", { name: "保存", exact: true }).click();

  const types = page.getByRole("dialog");
  await expect(types).toContainText("列の型を確かめてください");
  await types.getByRole("button", { name: "読み込む" }).click();
  await expect(page.getByTestId("book-name")).toHaveText("sales-small");
  await expect(page.getByRole("navigation", { name: "テーブル" }).getByRole("button")).toHaveText([/sales-small\s*5行/]);
  await expect(page.getByTestId("save-status")).toHaveText("まだ保存していません");

  // 左の欄の「CSVを読み込む」は、今のブックに表を足す
  await importCsv(page, csv("在庫.csv", "商品,数\nペン,3\n"));
  await expect(page.getByTestId("book-name")).toHaveText("sales-small");
  await expect(page.getByRole("navigation", { name: "テーブル" }).getByRole("button")).toHaveText([/sales-small/, /在庫/]);
});

test("開けないファイルは、理由と選べるファイルを示す", async ({ page }) => {
  await openFromFile(page, { name: "メモ.txt.docx", mimeType: "application/octet-stream", buffer: Buffer.from("x") });
  await expect(page.getByRole("alert")).toContainText(
    "「メモ.txt.docx」は開けません。Sheetless のファイル（.sheetless）か CSV ファイル（.csv）を選んでください",
  );

  await openFromFile(page, { name: "壊れた.sheetless", mimeType: "application/zip", buffer: Buffer.from("これは ZIP ではない") });
  await expect(page.getByRole("alert")).toContainText("「壊れた.sheetless」を開けませんでした。Sheetless のファイルとして読めません");
  await expect(page.getByTestId("book-name")).toHaveText("ブック1");
});

test("⌘O（Ctrl+O）で「開く」の画面を出す", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+o");
  const dialog = page.getByRole("dialog", { name: "ブックを開く" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "ファイルから開く…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
