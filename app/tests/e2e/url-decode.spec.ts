import { expect, test, type Page } from "@playwright/test";
import { cellText, chooseFileToOpen, clickCell, csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "./helpers";

// http・https のアドレスの %xx（日本語などの部分だけ）を読める形に戻す。右クリックと「操作を探す」から
const DATA = [
  "名前,URL",
  "東,https://ja.wikipedia.org/wiki/%E6%9D%B1",
  "検索,https://example.com/search?q=%E4%BA%AC%20%E9%83%BD&page=2",
  "古い,https://example.com/%82%A0",
  "文字,%E6%9D%B1",
].join("\n");
const W = [120, 120];

const urls = (page: Page) => Promise.all([0, 1, 2, 3].map((r) => cellText(page, r, 1)));

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("リンク.csv", DATA));
  await waitForGridDrawn(page);
});

test("列を選んで右クリックで戻す。記号と空白は残し、読めないものは理由を出す。元に戻せる", async ({ page }) => {
  await page.evaluate(() => window.__frogel!.grid!.select({ anchor: { row: 0, col: 1 }, focus: { row: 3, col: 1 } }));
  await expect(page.getByTestId("selection-size")).toHaveText("選択：4行 × 1列");
  const box = (await page.evaluate(() => window.__frogel!.grid!.cellBox(1, 1)))!;
  const canvas = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  // 選んだ範囲の中で右クリックすると、選択はそのまま
  await page.mouse.click(canvas.x + box.x + box.width / 2, canvas.y + box.y + box.height / 2, { button: "right" });
  const item = page.getByRole("menu", { name: "セルのメニュー" }).getByRole("menuitem", { name: "デコード" });
  // マウスを乗せると、どういう処理かが出る
  await expect(item).toHaveAttribute("title", "URL の %E6%9D%B1 のような部分を、読める日本語に戻します");
  await item.click();

  await expect.poll(() => urls(page)).toEqual([
    "https://ja.wikipedia.org/wiki/東",
    "https://example.com/search?q=京%20都&page=2",
    "https://example.com/%82%A0",
    "%E6%9D%B1",
  ]);
  await expect(page.getByTestId("notice")).toHaveText("2セルをデコードしました");
  await expect(page.getByRole("alert")).toContainText("1セルは UTF-8 として読めないため、デコードしませんでした（3行目の「URL」");
  await (await ribbonButton(page, "元に戻す")).click();
  await expect.poll(() => cellText(page, 0, 1)).toBe("https://ja.wikipedia.org/wiki/%E6%9D%B1");
});

test("「操作を探す」からも戻せる。戻すものがなければそう出す", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  await page.keyboard.press("ControlOrMeta+KeyK");
  const palette = page.getByRole("dialog", { name: "操作を探す" });
  await page.keyboard.type("デコード");
  await expect(palette.getByRole("option", { selected: true })).toContainText("デコード");
  await expect(palette.getByRole("option", { selected: true })).toHaveAttribute("title", "URL の %E6%9D%B1 のような部分を、読める日本語に戻します");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("https://ja.wikipedia.org/wiki/東");

  await clickCell(page, 0, 0, W);
  await page.keyboard.press("ControlOrMeta+KeyK");
  await page.keyboard.type("デコード");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("notice")).toContainText("デコードできる URL はありません");
});

test("サンプル（samples/csv/16_リンクとメールアドレス.csv）の10行目のアドレスを戻すと …/wiki/東京都 になる", async ({ page }) => {
  await chooseFileToOpen(page, "../samples/csv/16_リンクとメールアドレス.csv");
  await expect(page.getByTestId("book-name")).toHaveText("16_リンクとメールアドレス");
  await waitForGridDrawn(page);
  await page.evaluate(() => window.__frogel!.grid!.select({ anchor: { row: 0, col: 3 }, focus: { row: 14, col: 3 } }));
  await expect(page.getByTestId("selection-size")).toHaveText("選択：15行 × 1列");
  await page.keyboard.press("ControlOrMeta+KeyK");
  await page.keyboard.type("デコード");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("notice")).toHaveText("1セルをデコードしました");
  await expect.poll(() => cellText(page, 9, 3)).toBe("https://ja.wikipedia.org/wiki/東京都");
});
