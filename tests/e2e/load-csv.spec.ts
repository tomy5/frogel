import { expect, test } from "@playwright/test";
import { SMALL_CSV, csv, importCsv, openApp, waitForGridDrawn } from "./helpers";

test("CSVを読み込むと、型を確かめてから一覧と表に出る", async ({ page }) => {
  const errors = await openApp(page);
  await page.getByTestId("csv-input").setInputFiles(SMALL_CSV);
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("「sales-small」の列の型を確かめてください");
  await expect(dialog.getByRole("combobox", { name: "「日付」の型" })).toHaveValue("date");
  await expect(dialog.getByRole("combobox", { name: "「金額」の型" })).toHaveValue("number");
  await expect(dialog).toContainText("文字コード：UTF-8");
  await dialog.getByRole("button", { name: "読み込む" }).click();

  await expect(page.getByRole("button", { name: /sales-small\s*5行/ })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "テーブル名" })).toHaveValue("sales-small");
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await expect(page.getByTestId("load-time")).toBeVisible();
  await waitForGridDrawn(page);
  await expect(page.getByText("CSVファイルをここにドロップするか")).toBeHidden();
  expect(errors).toEqual([]);
});

test("型に合わない値があれば、空値にして読み込むか、型を選び直すかを選べる", async ({ page }) => {
  await openApp(page);
  await page.getByTestId("csv-input").setInputFiles(csv("在庫.csv", "品名,数量\nりんご,10\nみかん,なし\nぶどう,3\nなし,5\n"));
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "「品名」の型" }).selectOption("number");
  await dialog.getByRole("button", { name: "読み込む" }).click();

  await expect(dialog).toContainText("型に合わない値がありました");
  await expect(dialog).toContainText("「品名」（数値）：4件");
  await expect(dialog).toContainText("1行目「りんご」");
  await dialog.getByRole("button", { name: "型を選び直す" }).click();

  await expect(dialog).toContainText("列の型を確かめてください");
  await dialog.getByRole("combobox", { name: "「品名」の型" }).selectOption("text");
  // 「なし」があるので数量はテキストと推定されている。数値にすると「なし」は読めない
  await expect(dialog.getByRole("combobox", { name: "「数量」の型" })).toHaveValue("text");
  await dialog.getByRole("combobox", { name: "「数量」の型" }).selectOption("number");
  await dialog.getByRole("button", { name: "読み込む" }).click();
  await expect(dialog).toContainText("「数量」（数値）：1件");
  await dialog.getByRole("button", { name: "空値にして読み込む" }).click();
  await expect(page.getByTestId("table-size")).toHaveText("4行 × 2列");
});

test("型の確認でキャンセルすると、何も読み込まない", async ({ page }) => {
  await openApp(page);
  await page.getByTestId("csv-input").setInputFiles(SMALL_CSV);
  await page.getByRole("dialog").getByRole("button", { name: "キャンセル" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  // 最初からある空のテーブルだけが残る
  await expect(page.getByRole("navigation", { name: "テーブル" }).getByRole("button")).toHaveText([/テーブル1/]);
});

test("2つ目のCSVを読み込むと一覧に足され、クリックで切り替えられる", async ({ page }) => {
  await openApp(page);
  await importCsv(page, SMALL_CSV);
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await importCsv(page, csv("顧客.csv", "顧客,地域\nA社,東京\nB社,大阪\n"));
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 2列");
  await page.getByRole("button", { name: /sales-small/ }).click();
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await expect(page.getByRole("textbox", { name: "テーブル名" })).toHaveValue("sales-small");
});

test("Shift_JIS のCSVも読み込める", async ({ page }) => {
  await openApp(page);
  // "名前,値\r\n東京,1\r\n" を Shift_JIS で表したもの
  const sjis = Buffer.from([
    0x96, 0xbc, 0x91, 0x4f, 0x2c, 0x92, 0x6c, 0x0d, 0x0a, 0x93, 0x8c, 0x8b, 0x9e, 0x2c, 0x31, 0x0d, 0x0a,
  ]);
  await page.getByTestId("csv-input").setInputFiles({ name: "sjis.csv", mimeType: "text/csv", buffer: sjis });
  await expect(page.getByRole("dialog")).toContainText("文字コード：Shift_JIS");
  await page.getByRole("dialog").getByRole("button", { name: "読み込む" }).click();
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 2列");
});

test("壊れたCSVは、行番号付きの日本語のエラーを出す", async ({ page }) => {
  await openApp(page);
  await page.getByTestId("csv-input").setInputFiles(csv("broken.csv", 'a,b\n1,2\n"3,4\n'));
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("「broken.csv」を読み込めませんでした。2行目：引用符（\"）が閉じられていません");
  await alert.getByRole("button", { name: "閉じる" }).click();
  await expect(alert).toBeHidden();
});

test("CSV以外のファイルは読み込まずにエラーを出す", async ({ page }) => {
  await openApp(page);
  await page.getByTestId("csv-input").setInputFiles({ name: "memo.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF") });
  await expect(page.getByRole("alert")).toContainText("「memo.pdf」は読み込めません。CSVファイル（.csv）を選んでください");
});

test("ホイールとキーボードでスクロールできる", async ({ page }) => {
  await openApp(page);
  const rows = Array.from({ length: 5000 }, (_, i) => `${i + 1},行${i + 1}`).join("\n");
  await importCsv(page, csv("many.csv", `番号,名前\n${rows}\n`));
  await expect(page.getByTestId("table-size")).toHaveText("5,000行 × 2列");
  const grid = page.getByRole("grid", { name: "表" });
  const scrollY = () => page.evaluate(() => window.__sheetless!.grid!.scrollPosition.y);

  await grid.hover();
  await page.mouse.wheel(0, 600);
  await expect.poll(scrollY).toBe(600);

  // ⌘/Ctrl+↓ で最後の行へ、⌘/Ctrl+↑ で最初の行へ
  await page.keyboard.press("ControlOrMeta+ArrowDown");
  await expect.poll(scrollY).toBeGreaterThan(5000 * 28 - 1000);
  await expect.poll(() => page.evaluate(() => window.__sheetless!.grid!.selection.anchor.row)).toBe(4999);
  await waitForGridDrawn(page);

  await page.keyboard.press("ControlOrMeta+ArrowUp");
  await expect.poll(scrollY).toBe(0);
});
