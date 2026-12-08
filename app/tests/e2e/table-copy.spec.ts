import { expect, test, type Page } from "@playwright/test";
import { SMALL_CSV, activeTable, cellText, importCsv, openApp, ribbonButton, waitForGridDrawn } from "./helpers";

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openApp(page);
});

const tableItems = (page: Page) => page.getByRole("navigation", { name: "テーブル" }).getByRole("button");

/** クリップボードの text/plain と text/html を読む */
async function readClipboard(page: Page): Promise<{ text: string; html: string }> {
  return page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const text = await (await item!.getType("text/plain")).text();
    const html = item!.types.includes("text/html") ? await (await item!.getType("text/html")).text() : "";
    return { text, html };
  });
}

test("左の一覧で ⌘C を押すとテーブルをまるごとコピーし、⌘V で型ごと別のテーブルとして貼る。別のブックにも貼れる", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  await tableItems(page).filter({ hasText: "sales-small" }).click();
  await page.keyboard.press("ControlOrMeta+c");
  await expect(page.getByTestId("notice")).toHaveText(/^「sales-small」をコピーしました（5行）/);

  // ほかのアプリ向けのテキスト：1行目は列名、日付は 2026-12-01、数は桁区切りなし。区切り文字を含む値はそのまま
  const { text, html } = await readClipboard(page);
  expect(text.split("\n").slice(0, 3)).toEqual(["日付\t支店\t商品\t金額", "2026-12-01\t東京\tコピー用紙 A4\t9600", "2026-12-01\t大阪\tボールペン 黒\t13200"]);
  expect(html).toContain("data-inoshika=");
  expect(html).toContain("<th>日付</th>");

  // 同じブックに貼る：すぐ下に「sales-small (2)」として並び、型も同じ
  await page.keyboard.press("ControlOrMeta+v");
  await expect(tableItems(page)).toHaveText([/^sales-small$/, /^sales-small \(2\)$/]);
  await expect(activeTable(page)).toHaveText("sales-small (2)");
  await expect(page.getByTestId("notice")).toHaveText("「sales-small (2)」を貼り付けました");
  await waitForGridDrawn(page);
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
  await expect.poll(() => cellText(page, 0, 3)).toBe("9600");
  // 一覧の貼ったテーブルにフォーカスが残り、続けて貼れる。元に戻すで1回で消える
  await expect(tableItems(page).filter({ hasText: "sales-small (2)" })).toBeFocused();
  await (await ribbonButton(page, "元に戻す")).click();
  await expect(tableItems(page)).toHaveText([/^sales-small$/]);

  // 別のブック（新規）に貼る
  await (await ribbonButton(page, "新規")).click();
  await waitForGridDrawn(page);
  await tableItems(page).filter({ hasText: "テーブル1" }).click();
  await page.keyboard.press("ControlOrMeta+v");
  await expect(tableItems(page)).toHaveText([/^テーブル1$/, /^sales-small$/]);
  await waitForGridDrawn(page);
  await expect.poll(() => cellText(page, 0, 0)).toBe("2026-12-01");
  await expect.poll(() => cellText(page, 0, 3)).toBe("9600");
});

test("ほかのアプリからコピーした表（テキストだけ）を一覧で ⌘V すると、1行目を列名にした新しいテーブルになる", async ({ page }) => {
  await page.evaluate(() => navigator.clipboard.writeText("商品\t金額\nりんご\t120\nみかん\t80\n"));
  await tableItems(page).first().click();
  await page.keyboard.press("ControlOrMeta+v");
  await expect(tableItems(page)).toHaveText([/^テーブル1$/, /^テーブル2$/]);
  await expect(activeTable(page)).toHaveText("テーブル2");
  await waitForGridDrawn(page);
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 2列");
  await expect.poll(() => cellText(page, 0, 0)).toBe("りんご");
  await expect.poll(() => cellText(page, 0, 1)).toBe("120");
});

test("表の中の ⌘C・⌘V は今までどおりセルの値", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  await page.getByTestId("cell-editor").focus();
  await page.keyboard.press("ControlOrMeta+c");
  // 書き込みの途中に読むと失敗することがあるので、読めるまで待つ
  await expect.poll(async () => (await readClipboard(page).catch(() => null))?.text).toBe("2026-12-01");
  await expect(tableItems(page)).toHaveCount(1);
});
