import { expect, test, type Page } from "@playwright/test";
import { chooseFileToOpen, csv, importCsv, openApp, ribbonButton, selection, waitForGridDrawn } from "./helpers";

// テキストの列で、値の全体が Web のアドレスかメールアドレスのセルは、Ctrl+クリック（Mac は ⌘ でも）で開ける
const DATA = "名前,サイト,メール\nINOSHIKA,https://example.com/inoshika,taro@example.com\n説明,詳しくは https://example.com を参照,なし\n";

/** window.open を呼んだ先を覚えておく（本当には開かない） */
async function recordOpens(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __opened: string[] };
    w.__opened = [];
    window.open = ((url: string) => {
      w.__opened.push(String(url));
      return null;
    }) as typeof window.open;
  });
}

const opened = (page: Page) => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened);

async function cellPoint(page: Page, row: number, col: number): Promise<{ x: number; y: number }> {
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const cell = await page.evaluate(([r, c]) => window.__inoshika!.grid!.cellBox(r!, c!), [row, col]);
  expect(cell).not.toBeNull();
  return { x: box.x + cell!.x + 20, y: box.y + cell!.y + cell!.height / 2 };
}

async function clickWith(page: Page, row: number, col: number, modifier?: "Control" | "Meta"): Promise<void> {
  const { x, y } = await cellPoint(page, row, col);
  await page.mouse.move(x, y);
  if (modifier) await page.keyboard.down(modifier);
  await page.mouse.click(x, y);
  if (modifier) await page.keyboard.up(modifier);
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("リンク.csv", DATA));
  await waitForGridDrawn(page);
  await recordOpens(page);
});

test("Ctrl+クリックで Web のアドレスを開き、メールアドレスはメールのアプリ（mailto:）で開く。選択は動かない", async ({ page }) => {
  await clickWith(page, 0, 1, "Control");
  await clickWith(page, 0, 2, "Control");
  expect(await opened(page)).toEqual(["https://example.com/inoshika", "mailto:taro@example.com"]);
  expect((await selection(page)).anchor).toEqual({ row: 0, col: 0 });
  // Mac の Ctrl+クリックで出る右クリックのメニューも出さない
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("⌘+クリックでも開ける", async ({ page }) => {
  await clickWith(page, 0, 1, "Meta");
  expect(await opened(page)).toEqual(["https://example.com/inoshika"]);
});

test("ふつうのクリックは選ぶだけで開かない。値の一部だけがアドレスのセルは Ctrl+クリックしても開かない", async ({ page }) => {
  await clickWith(page, 0, 1);
  expect((await selection(page)).anchor).toEqual({ row: 0, col: 1 });
  await clickWith(page, 1, 1, "Control");
  expect(await opened(page)).toEqual([]);
});

test("リンクのセルにマウスを乗せると、行き先と開き方が出る", async ({ page }) => {
  const canvas = page.getByRole("grid", { name: "表" });
  const site = await cellPoint(page, 0, 1);
  // 値が届く前に乗せると何も出ないので、少しずつ動かしながら出るのを待つ（重いときのため）
  let nudge = 0;
  await expect(async () => {
    await page.mouse.move(site.x + (nudge++ % 2), site.y);
    await expect(canvas).toHaveAttribute("title", /^https:\/\/example\.com\/inoshika\n(⌘|Ctrl\+)クリックで開く$/, { timeout: 500 });
  }).toPass();
  const mail = await cellPoint(page, 0, 2);
  await page.mouse.move(mail.x, mail.y);
  await expect(canvas).toHaveAttribute("title", /^taro@example\.com\n/);
  const plain = await cellPoint(page, 0, 0);
  await page.mouse.move(plain.x, plain.y);
  await expect(canvas).not.toHaveAttribute("title");
});

test("行と列を入れ替えた表示でも Ctrl+クリックで開ける", async ({ page }) => {
  await (await ribbonButton(page, "行と列を入れ替え")).click();
  await expect.poll(() => page.evaluate(() => window.__inoshika!.grid!.isTransposed)).toBe(true);
  await waitForGridDrawn(page);
  await clickWith(page, 0, 1, "Control");
  expect(await opened(page)).toEqual(["https://example.com/inoshika"]);
});

test("サンプル（samples/16_リンクとメールアドレス.csv）：h で始まるメールアドレスも開き、mailto: 付きや https:// のないアドレスは開かない", async ({ page }) => {
  await chooseFileToOpen(page, "../samples/16_リンクとメールアドレス.csv");
  await expect(page.getByTestId("book-name")).toHaveText("16_リンクとメールアドレス");
  await expect(page.getByTestId("table-size")).toHaveText("15行 × 5列");
  await waitForGridDrawn(page);
  await recordOpens(page);
  // 7行目のメール（Help.Desk+inoshika@…）と、9行目の日本語を含むアドレス
  await clickWith(page, 6, 2, "Control");
  await clickWith(page, 8, 3, "Control");
  // 3行目の www.example.net と、4行目の mailto: 付きのメールは開かない
  await clickWith(page, 2, 3, "Control");
  await clickWith(page, 3, 2, "Control");
  expect(await opened(page)).toEqual(["mailto:Help.Desk+inoshika@example.co.jp", "https://ja.wikipedia.org/wiki/表計算ソフト"]);
});
