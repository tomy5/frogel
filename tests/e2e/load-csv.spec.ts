import { expect, test, type Page } from "@playwright/test";

const SMALL_CSV = "tests/fixtures/sales-small.csv";

async function open(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?debug");
  await expect(page.getByText("計算エンジン：準備完了")).toBeVisible();
  return errors;
}

/** 表の見えている範囲が、値の届いていないセルなしで描かれるまで待つ */
async function waitForGridDrawn(page: Page) {
  await expect
    .poll(() => page.evaluate(() => window.__sheetless?.lastFrame?.missingCells))
    .toBe(0);
}

test("CSVを読み込むと、テーブルの一覧と表に出る", async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId("csv-input").setInputFiles(SMALL_CSV);

  await expect(page.getByRole("button", { name: /sales-small\s*5行/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "sales-small" })).toBeVisible();
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await expect(page.getByTestId("load-time")).toBeVisible();
  await expect(page.getByRole("grid", { name: "表" })).toBeVisible();
  await waitForGridDrawn(page);
  await expect(page.getByText("CSVファイルをここにドロップするか")).toBeHidden();
  expect(errors).toEqual([]);
});

test("2つ目のCSVを読み込むと一覧に足され、クリックで切り替えられる", async ({ page }) => {
  await open(page);
  const input = page.getByTestId("csv-input");
  await input.setInputFiles(SMALL_CSV);
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await input.setInputFiles({
    name: "顧客.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("顧客,地域\nA社,東京\nB社,大阪\n"),
  });
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 2列");
  await page.getByRole("button", { name: /sales-small/ }).click();
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await expect(page.getByRole("heading", { name: "sales-small" })).toBeVisible();
});

test("Shift_JIS のCSVも読み込める", async ({ page }) => {
  await open(page);
  // "名前,値\r\n東京,1\r\n" を Shift_JIS で表したもの
  const sjis = Buffer.from([
    0x96, 0xbc, 0x91, 0x4f, 0x2c, 0x92, 0x6c, 0x0d, 0x0a, 0x93, 0x8c, 0x8b, 0x9e, 0x2c, 0x31, 0x0d, 0x0a,
  ]);
  await page.getByTestId("csv-input").setInputFiles({ name: "sjis.csv", mimeType: "text/csv", buffer: sjis });
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 2列");
});

test("壊れたCSVは、行番号付きの日本語のエラーを出す", async ({ page }) => {
  await open(page);
  await page.getByTestId("csv-input").setInputFiles({
    name: "broken.csv",
    mimeType: "text/csv",
    buffer: Buffer.from('a,b\n1,2\n"3,4\n'),
  });
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("「broken.csv」を読み込めませんでした。2行目：引用符（\"）が閉じられていません");
  await alert.getByRole("button", { name: "閉じる" }).click();
  await expect(alert).toBeHidden();
});

test("CSV以外のファイルは読み込まずにエラーを出す", async ({ page }) => {
  await open(page);
  await page.getByTestId("csv-input").setInputFiles({
    name: "memo.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF"),
  });
  await expect(page.getByRole("alert")).toContainText("「memo.pdf」は読み込めません。CSVファイル（.csv）を選んでください");
});

test("ホイールとキーボードでスクロールできる", async ({ page }) => {
  await open(page);
  const rows = Array.from({ length: 5000 }, (_, i) => `${i + 1},行${i + 1}`).join("\n");
  await page.getByTestId("csv-input").setInputFiles({
    name: "many.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(`番号,名前\n${rows}\n`),
  });
  await expect(page.getByTestId("table-size")).toHaveText("5,000行 × 2列");
  const grid = page.getByRole("grid", { name: "表" });
  const scrollY = () => page.evaluate(() => window.__sheetless!.grid!.scrollPosition.y);

  await grid.hover();
  await page.mouse.wheel(0, 600);
  await expect.poll(scrollY).toBe(600);

  await grid.focus();
  await page.keyboard.press("End");
  const atEnd = await scrollY();
  expect(atEnd).toBeGreaterThan(5000 * 28 - 1000);
  await waitForGridDrawn(page);

  await page.keyboard.press("Home");
  await expect.poll(scrollY).toBe(0);
});
