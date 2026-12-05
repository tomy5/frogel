import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";

export const SMALL_CSV = "tests/fixtures/sales-small.csv";

/** グリッドの寸法（src/grid/theme.ts と合わせる） */
export const HEADER_HEIGHT = 44;
export const ROW_HEIGHT = 28;

/** アプリを開き、計算エンジンの起動を待つ。ページのエラーを集める */
export async function openApp(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?debug");
  await expect(page.getByText("計算エンジン：準備完了")).toBeVisible();
  // 最初の表が描けるまで待つ（描く前にセルを押すと、入力が表に届かないことがある）
  await waitForGridDrawn(page);
  return errors;
}

type FileInput = string | { name: string; mimeType: string; buffer: Buffer };

/** 「開く」の「ファイルから開く…」で選んだことにする（新しいブックとして開く） */
export async function chooseFileToOpen(page: Page, file: FileInput): Promise<void> {
  await page.getByTestId("open-file-input").setInputFiles(file);
}

/** ファイルを表の上にドロップする（「開く」から選んだときと同じく、新しいブックとして開く） */
export async function dropFile(page: Page, file: { name: string; mimeType: string; buffer: Buffer } | string): Promise<void> {
  const f = typeof file === "string" ? { name: file.split("/").at(-1)!, mimeType: "text/csv", buffer: readFileSync(file) } : file;
  const dataTransfer = await page.evaluateHandle(
    ({ name, mimeType, bytes }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(bytes)], name, { type: mimeType }));
      return dt;
    },
    { name: f.name, mimeType: f.mimeType, bytes: [...f.buffer] },
  );
  await page.locator("main.main").dispatchEvent("drop", { dataTransfer });
}

/** 開いているテーブルの名前（左の一覧で選ばれている行） */
export function activeTable(page: Page) {
  return page.getByRole("navigation", { name: "テーブル" }).locator('[aria-current="page"] .table-name');
}

/** CSV を「開く」から新しいブックとして開き、その表が開くのを待つ（型は値から推測される） */
export async function importCsv(page: Page, file: FileInput): Promise<void> {
  await chooseFileToOpen(page, file);
  const name = (typeof file === "string" ? file.split("/").at(-1)! : file.name).replace(/\.csv$/i, "");
  await expect(page.getByTestId("book-name")).toHaveText(name);
  await expect(activeTable(page)).toHaveText(name);
}

export function csv(name: string, text: string): { name: string; mimeType: string; buffer: Buffer } {
  return { name, mimeType: "text/csv", buffer: Buffer.from(text) };
}

/** 表の見えている範囲が、値の届いていないセルなしで描かれるまで待つ */
export async function waitForGridDrawn(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => window.__sheetless?.lastFrame?.missingCells)).toBe(0);
}

export function cellText(page: Page, row: number, col: number): Promise<string | undefined> {
  return page.evaluate(([r, c]) => window.__sheetless!.grid!.cellText(r!, c!), [row, col]);
}

export function selection(page: Page) {
  return page.evaluate(() => window.__sheetless!.grid!.selection);
}

/** セルの中心の画面上の位置。widths は左からの列幅 */
export async function cellCenter(page: Page, row: number, col: number, widths: number[]): Promise<{ x: number; y: number }> {
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const rowNumberWidth = 48;
  const left = widths.slice(0, col).reduce((a, b) => a + b, 0);
  return {
    x: box.x + rowNumberWidth + left + widths[col]! / 2,
    y: box.y + HEADER_HEIGHT + row * ROW_HEIGHT + ROW_HEIGHT / 2,
  };
}

export async function clickCell(page: Page, row: number, col: number, widths: number[]): Promise<void> {
  const { x, y } = await cellCenter(page, row, col, widths);
  await page.mouse.click(x, y);
}

/** 上の「保存」を押す。新しいブックなら名前を入れて保存する */
export async function saveBook(page: Page, name?: string): Promise<void> {
  await page.getByRole("banner").getByRole("button", { name: "保存", exact: true }).click();
  if (name !== undefined) {
    const dialog = page.getByRole("dialog", { name: "ブックを保存" });
    await dialog.getByRole("textbox", { name: "ブックの名前" }).fill(name);
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await expect(dialog).toBeHidden();
  }
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "saved", { timeout: 120_000 });
}

/** 「開く」の一覧から、保存してあるブックを開く */
export async function openBook(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "開く", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "ブックを開く" });
  await dialog.getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("book-name")).toHaveText(name);
}
