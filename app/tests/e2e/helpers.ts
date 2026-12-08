import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";

export const SMALL_CSV = "tests/fixtures/sales-small.csv";

/** グリッドの寸法（src/grid/theme.ts と合わせる） */
export const HEADER_HEIGHT = 48;
export const ROW_HEIGHT = 28;

/** アプリを開き、計算エンジンの起動を待つ。ページのエラーを集める */
/**
 * アプリを開く。初めは、手元のファイルに保存できないブラウザ（Safari・Firefox）と同じにする
 * （ファイルを選ぶ画面の関数を消し、ブラウザの中への保存とダウンロードで確かめる）。
 * fileSave を付けると、Chrome のまま開く（選ぶ画面は、テストの中で置き換える）
 */
export async function openApp(page: Page, { fileSave = false }: { fileSave?: boolean } = {}): Promise<string[]> {
  if (!fileSave) await withoutFilePickers(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?debug");
  await expect(page.getByText("計算エンジン：準備完了")).toBeVisible();
  // 最初の表が描けるまで待つ（描く前にセルを押すと、入力が表に届かないことがある）
  await waitForGridDrawn(page);
  // 起動したら表にフォーカスが移る（次のフレームで移すので、その前にキーを押すと、開いた欄のフォーカスを奪われることがある）
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  return errors;
}

/** ファイルを選ぶ画面の関数を消し、手元のファイルに保存できないブラウザ（Safari・Firefox）と同じにする。開く前に呼ぶ */
export async function withoutFilePickers(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    for (const name of ["showSaveFilePicker", "showOpenFilePicker"]) {
      delete w[name];
      // 消せなかったとき（関数が祖先にあるとき）は、ないことにする
      if (name in w) Object.defineProperty(window, name, { value: undefined, configurable: true });
    }
  });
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

/** CSV・TSV を「開く」から新しいブックとして開き、その表が開くのを待つ（型は値から推測される） */
export async function importCsv(page: Page, file: FileInput): Promise<void> {
  await chooseFileToOpen(page, file);
  const name = (typeof file === "string" ? file.split("/").at(-1)! : file.name).replace(/\.(csv|tsv|txt)$/i, "");
  await expect(page.getByTestId("book-name")).toHaveText(name);
  await expect(activeTable(page)).toHaveText(name);
}

export function csv(name: string, text: string): { name: string; mimeType: string; buffer: Buffer } {
  return { name, mimeType: "text/csv", buffer: Buffer.from(text) };
}

/** 表の見えている範囲が、値の届いていないセルなしで描かれるまで待つ */
export async function waitForGridDrawn(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => window.__inoshika?.lastFrame?.missingCells)).toBe(0);
}

export function cellText(page: Page, row: number, col: number): Promise<string | undefined> {
  return page.evaluate(([r, c]) => window.__inoshika!.grid!.cellText(r!, c!), [row, col]);
}

/** 「上と同じ値を隠す」で、そのセルの値を描いていないか */
export function cellHidden(page: Page, row: number, col: number): Promise<boolean> {
  return page.evaluate(([r, c]) => window.__inoshika!.grid!.isRepeatHidden(r!, c!), [row, col]);
}

export function selection(page: Page) {
  return page.evaluate(() => window.__inoshika!.grid!.selection);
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
  await (await ribbonButton(page, "保存")).click();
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
  await (await ribbonButton(page, "開く")).click();
  const dialog = page.getByRole("dialog", { name: "ブックを開く" });
  await dialog.getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("book-name")).toHaveText(name);
}

/** リボンのボタンがあるタブ */
const RIBBON_TAB: Record<string, string> = {
  新規: "ファイル",
  開く: "ファイル",
  保存: "ファイル",
  名前を付けて保存: "ファイル",
  ダウンロード: "ファイル",
  元に戻す: "ホーム",
  やり直す: "ホーム",
  貼り付け: "ホーム",
  切り取り: "ホーム",
  コピー: "ホーム",
  列の設定: "ホーム",
  テーマ: "表示",
  検索: "ホーム",
  置換: "ホーム",
  昇順: "ホーム",
  降順: "ホーム",
  絞り込み: "ホーム",
  すべて表示: "ホーム",
  新しいテーブル: "挿入",
  上に行を追加: "挿入",
  下に行を追加: "挿入",
  左に列を追加: "挿入",
  右に列を追加: "挿入",
  計算列を追加: "挿入",
  数式の書き方: "ヘルプ",
  拡大: "表示",
  縮小: "表示",
  "100%": "表示",
  同じ値を隠す: "表示",
  すべての列で隠す: "表示",
  行の縞: "表示",
  列の縞: "表示",
  全文: "表示",
  行と列を入れ替え: "表示",
  GitHub: "ヘルプ",
};

/** リボンのボタン。そのボタンのあるタブを開いてから返す（「2行を削除」などの削除はホーム） */
export async function ribbonButton(page: Page, name: string) {
  await page.getByRole("tab", { name: RIBBON_TAB[name] ?? (name.endsWith("を削除") ? "ホーム" : "") }).click();
  // 「テーマ」はスイッチ（role="switch"）
  return page.getByRole("banner").getByRole("toolbar", { name: "メニュー" }).getByRole(name === "テーマ" ? "switch" : "button", { name, exact: true });
}

/** 「ダウンロード」にマウスを当てて出るメニューから形式を選ぶ。ダウンロードが始まるのを待つ */
export async function downloadAs(page: Page, format: "INOSHIKA" | "Excel" | "CSV" | "TSV", timeout?: number) {
  await (await ribbonButton(page, "ダウンロード")).hover();
  const downloading = page.waitForEvent("download", timeout === undefined ? {} : { timeout });
  await page.getByRole("menu", { name: "ダウンロードする形式" }).getByRole("menuitem", { name: new RegExp(`^${format} 形式`) }).click();
  return downloading;
}
