import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { ZipReader } from "../../src/engine/file/zip";
import { SMALL_CSV, cellText, clickCell, importCsv, openApp, saveBook, activeTable, downloadAs, ribbonButton } from "./helpers";

const W = [120, 160, 160, 120];

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

/** 「開く」→「ファイルから開く…」でファイルを選ぶ */
async function openFromFile(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) {
  await (await ribbonButton(page, "開く")).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("dialog", { name: "ブックを開く" }).getByRole("button", { name: "ファイルから開く…" }).click();
  await (await chooser).setFiles(file);
}

test("「ダウンロード」で .sheetless をダウンロードし、「開く」からそのファイルを開ける", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  await clickCell(page, 0, 1, W);
  await page.keyboard.type("仙台");
  await page.keyboard.press("Enter");
  await saveBook(page, "12月の売上");

  // マウスを当てると形式のメニューが出る
  const download = await downloadAs(page, "Sheetless");
  expect(download.suggestedFilename()).toBe("12月の売上.sheetless");
  await expect(page.getByTestId("notice")).toHaveText("「12月の売上.sheetless」をダウンロードしました");
  const saved = await download.path();

  // 新しいブックにしてから、保存したファイルを開く
  await (await ribbonButton(page, "新規")).click();
  await expect(page.getByTestId("book-name")).toHaveText("ブック1");
  await openFromFile(page, { name: "12月の売上.sheetless", mimeType: "application/zip", buffer: readFileSync(saved) });
  // ファイルの名前がブックの名前になる。ブラウザの中にはまだ保存していない
  await expect(page.getByTestId("book-name")).toHaveText("12月の売上");
  await expect(page.getByTestId("save-status")).toBeEmpty();
  await expect(activeTable(page)).toHaveText("sales-small");
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await expect.poll(() => cellText(page, 0, 1)).toBe("仙台");
  expect(await cellText(page, 0, 3)).toBe("9,600");
  // 開いただけなので、元に戻す操作はない
  await expect((await ribbonButton(page, "元に戻す"))).toBeDisabled();
});

test("「ダウンロード」で CSV を選ぶと、開いているテーブルだけを元の値で書き出す。読み込み直すと同じ値に戻る", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  await (await ribbonButton(page, "ダウンロード")).hover();
  await expect(page.getByRole("menu", { name: "ダウンロードする形式" })).toContainText("開いているテーブル「sales-small」の値だけを、カンマ区切りで");
  const download = await downloadAs(page, "CSV");
  expect(download.suggestedFilename()).toBe("sales-small.csv");
  await expect(page.getByTestId("notice")).toHaveText("「sales-small.csv」をダウンロードしました");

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
  await expect(page.getByTestId("save-status")).toBeEmpty();

  // 書き出した CSV を開き直すと、同じ表になる
  await openFromFile(page, { name: "戻し.csv", mimeType: "text/csv", buffer: bytes });
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await expect.poll(() => cellText(page, 0, 3)).toBe("9,600");
});

test("「ダウンロード」にフォーカスを移すとメニューが出て、キーボードで TSV を選べる。Esc でボタンへ戻る", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  const button = await ribbonButton(page, "ダウンロード");
  const menu = page.getByRole("menu", { name: "ダウンロードする形式" });
  await button.focus();
  await expect(menu).toBeVisible();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(menu.getByRole("menuitem")).toHaveText([/^Sheetless 形式（\.sheetless）/, /^Excel 形式（\.xlsx）/, /^CSV 形式（\.csv）/, /^TSV 形式（\.tsv）/]);

  // ↓ でメニューへ。Esc でボタンへ戻り、メニューは閉じる
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(button).toBeFocused();

  // ↓↓↓↓ で TSV、Enter でダウンロード
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: /^TSV/ })).toBeFocused();
  const downloading = page.waitForEvent("download");
  await page.keyboard.press("Enter");
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("sales-small.tsv");
  await expect(menu).toBeHidden();
  const text = readFileSync(await download.path()).subarray(3).toString("utf-8");
  expect(text.split("\r\n")[0]).toBe(readFileSync(SMALL_CSV, "utf-8").split(/\r?\n/)[0]!.replaceAll(",", "\t"));
  expect(text).toContain("\t9600\r\n");

  // ダウンロードした TSV は「開く」から開き直せる
  await openFromFile(page, { name: "戻し.tsv", mimeType: "text/tab-separated-values", buffer: readFileSync(await download.path()) });
  await expect(page.getByTestId("book-name")).toHaveText("戻し");
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await expect.poll(() => cellText(page, 0, 3)).toBe("9,600");

  // フォーカスを外すと閉じる。⌥⌘S（Ctrl+Alt+S）でも開いて最初の項目へ移る
  await page.getByRole("tab", { name: "ホーム" }).click();
  await page.keyboard.press("ControlOrMeta+Alt+KeyS");
  await expect(page.getByRole("tab", { name: "ファイル" })).toHaveAttribute("aria-selected", "true");
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
});

test("Excel 形式でダウンロードすると、テーブルごとのシートに Excel のテーブルを作る。使えない名前は変えて知らせる", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  const download = await downloadAs(page, "Excel");
  expect(download.suggestedFilename()).toBe("sales-small.xlsx");
  await expect(page.getByTestId("notice")).toHaveText(
    "「sales-small.xlsx」をダウンロードしました。Excel で使えない名前は、Excel の中だけ変えています：テーブル名「sales-small」→「sales_small」",
  );
  const zip = await ZipReader.open(new Blob([readFileSync(await download.path())]));
  const read = async (name: string) => new TextDecoder().decode(await zip.read(name));
  expect(await read("xl/workbook.xml")).toContain('<sheet name="sales-small" sheetId="1" r:id="rId1"/>');
  const table = await read("xl/tables/table1.xml");
  expect(table).toContain('displayName="sales_small" ref="A1:D6"');
  expect(await read("xl/worksheets/sheet1.xml")).toMatch(/<row r="2">(?:(?!<\/row>).)*<c s="\d+"><v>9600<\/v><\/c><\/row>/);
  // 保存したのはファイルだけで、ブラウザの中の保存の状態は変わらない
  await expect(page.getByTestId("save-status")).toBeEmpty();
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
  await expect(page.getByRole("navigation", { name: "テーブル" }).getByRole("button")).toHaveText([/sales-small$/]);
  await expect(page.getByTestId("save-status")).toBeEmpty();

  // 保存したブックは「開く」の一覧に残っている
  await (await ribbonButton(page, "開く")).click();
  await expect(page.getByRole("dialog", { name: "ブックを開く" }).getByRole("button", { name: /^メモ帳/ })).toBeVisible();
});

test("開けないファイルは、理由と選べるファイルを示す", async ({ page }) => {
  await openFromFile(page, { name: "メモ.txt.docx", mimeType: "application/octet-stream", buffer: Buffer.from("x") });
  await expect(page.getByRole("alert")).toContainText(
    "「メモ.txt.docx」は開けません。Sheetless のファイル（.sheetless）か、CSV ファイル（.csv）・TSV ファイル（.tsv）を選んでください",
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
