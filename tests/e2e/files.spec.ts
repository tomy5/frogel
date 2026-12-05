import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { SMALL_CSV, cellText, clickCell, importCsv, openApp, saveBook, activeTable } from "./helpers";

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

  // 形式を選ぶ画面が出る。最初は Sheetless のファイルが選ばれている
  await page.getByRole("button", { name: "ファイルに保存" }).click();
  const formatDialog = page.getByRole("dialog", { name: "ファイルに保存" });
  await expect(formatDialog.getByRole("radio", { name: /^Sheetless のファイル（12月の売上\.sheetless）/ })).toBeChecked();
  const downloading = page.waitForEvent("download");
  await formatDialog.getByRole("button", { name: "保存", exact: true }).click();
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
  await expect(activeTable(page)).toHaveText("sales-small");
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await expect.poll(() => cellText(page, 0, 1)).toBe("仙台");
  expect(await cellText(page, 0, 3)).toBe("9,600");
  // 開いただけなので、元に戻す操作はない
  await expect(page.getByRole("button", { name: "元に戻す" })).toBeDisabled();
});

test("「ファイルに保存」で CSV を選ぶと、開いているテーブルだけを元の値で書き出す。読み込み直すと同じ値に戻る", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  await page.getByRole("button", { name: "ファイルに保存" }).click();
  const dialog = page.getByRole("dialog", { name: "ファイルに保存" });
  const csvOption = dialog.getByRole("radio", { name: /^CSV（sales-small\.csv）/ });
  await expect(dialog).toContainText("開いているテーブル「sales-small」だけを、値だけで保存します");
  await csvOption.check();
  const downloading = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("sales-small.csv");
  await expect(page.getByTestId("notice")).toHaveText("「sales-small.csv」に保存しました（ダウンロード）");

  const bytes = readFileSync(await download.path());
  // BOM 付き UTF-8・CRLF。金額は桁区切りなしの元の値
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const text = bytes.subarray(3).toString("utf-8");
  const lines = text.split("\r\n");
  expect(lines[0]).toBe(readFileSync(SMALL_CSV, "utf-8").split(/\r?\n/)[0]);
  expect(lines).toHaveLength(7);
  expect(text).toContain("9600");
  expect(text).not.toContain("9,600");
  // 保存したのはファイルだけで、ブラウザの中の保存の状態は変わらない
  await expect(page.getByTestId("save-status")).toHaveText("まだ保存していません");

  // 書き出した CSV を開き直すと、同じ表になる
  await openFromFile(page, { name: "戻し.csv", mimeType: "text/csv", buffer: bytes });
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await expect.poll(() => cellText(page, 0, 3)).toBe("9,600");
});

test("「ファイルに保存」の形式選びは、キャンセルできる", async ({ page }) => {
  await page.getByRole("button", { name: "ファイルに保存" }).click();
  const dialog = page.getByRole("dialog", { name: "ファイルに保存" });
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "ファイルに保存" }).click();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("「開く」から CSV を選ぶと新しいブックとして開く。今のブックの変更は先に聞く", async ({ page }) => {
  await clickCell(page, 0, 0, [120]);
  await page.keyboard.type("メモ");
  await page.keyboard.press("Enter");

  await openFromFile(page, SMALL_CSV);
  const ask = page.getByRole("dialog", { name: "保存していない変更があります" });
  await ask.getByRole("button", { name: "保存する" }).click();
  const saveDialog = page.getByRole("dialog", { name: "ブックを保存" });
  await saveDialog.getByRole("textbox", { name: "ブックの名前" }).fill("メモ帳");
  await saveDialog.getByRole("button", { name: "保存", exact: true }).click();

  await expect(page.getByTestId("book-name")).toHaveText("sales-small");
  await expect(page.getByRole("navigation", { name: "テーブル" }).getByRole("button")).toHaveText([/sales-small\s*5行/]);
  await expect(page.getByTestId("save-status")).toHaveText("まだ保存していません");

  // 保存したブックは「開く」の一覧に残っている
  await page.getByRole("button", { name: "開く", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "ブックを開く" }).getByRole("button", { name: /^メモ帳/ })).toBeVisible();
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
