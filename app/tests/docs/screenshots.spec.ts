// 人向けの説明（../docs/）に載せる画面の写真を撮る。画面を変えたら npm run docs:screenshots で撮り直す。
// 写真は ../docs/images/ に置く。説明に要る場面だけを撮る。
import { expect, test, type Page } from "@playwright/test";
import { chooseFileToOpen, openApp, ribbonButton, waitForGridDrawn } from "../e2e/helpers";

const OUT = "../docs/images";

async function open(page: Page, sample: string) {
  await openApp(page);
  await chooseFileToOpen(page, `../samples/${sample}`);
  await expect(page.getByTestId("book-name")).toHaveText(sample.replace(/\.csv$/, ""));
  await waitForGridDrawn(page);
}

/** 表（グリッド）の左上の範囲だけを撮る */
async function shootGrid(page: Page, path: string, width: number, height: number) {
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await page.screenshot({ path, clip: { x: box.x, y: box.y, width, height } });
}

test("画面の全体", async ({ page }) => {
  await open(page, "01_売上_基本.csv");
  await page.screenshot({ path: `${OUT}/overview.png` });
});

test("列の設定", async ({ page }) => {
  await open(page, "01_売上_基本.csv");
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  // 2列目（支店）の列名を押す
  await page.mouse.click(box.x + 48 + 120 + 60, box.y + 34);
  await expect(page.getByRole("complementary", { name: "列の設定" })).toBeVisible();
  await page.screenshot({ path: `${OUT}/column-panel.png` });
});

test("計算列", async ({ page }) => {
  await open(page, "01_売上_基本.csv");
  // 一番右の列（状態）を選び、その右に計算列を足す
  await page.evaluate(() => window.__inoshika!.grid!.select({ anchor: { row: 0, col: 8 }, focus: { row: 0, col: 8 } }));
  await (await ribbonButton(page, "計算列を追加")).click();
  const input = page.getByRole("textbox", { name: "数式" });
  await input.fill('IF([金額] >= 100000, "大口", "小口")');
  await expect(page.getByTestId("formula-type")).toBeVisible();
  await input.press("ControlOrMeta+Enter");
  await expect.poll(() => page.evaluate(() => window.__inoshika!.grid!.cellText(0, 9))).toBe("大口");
  // 足した列が見えるよう、表を右端までスクロールする
  await page.evaluate(() => window.__inoshika!.grid!.scrollTo(100000, 0));
  await waitForGridDrawn(page);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${OUT}/formula.png` });
});

test("定数", async ({ page }) => {
  await open(page, "01_売上_基本.csv");
  // 定数「税率」を足し、それを使う計算列を一番右に足してから、定数の設定を開く
  await page.getByRole("button", { name: "新しい定数" }).click();
  const panel = page.getByTestId("constant-panel");
  await expect(panel.locator("[data-field=name]")).toHaveValue("定数1");
  await panel.locator("[data-field=name]").fill("税率");
  await panel.locator("[data-field=name]").press("Enter");
  await panel.locator("[data-field=value]").fill("0.1");
  await panel.locator("[data-field=value]").press("Enter");
  await panel.locator("[data-field=memo]").fill("消費税の標準税率。変わったらここだけ直す");
  await panel.locator("[data-field=memo]").blur();
  await page.evaluate(() => window.__inoshika!.grid!.select({ anchor: { row: 0, col: 8 }, focus: { row: 0, col: 8 } }));
  await (await ribbonButton(page, "計算列を追加")).click();
  const input = page.getByRole("textbox", { name: "数式" });
  await input.fill("ROUND([金額] * (1 + {税率}), 0)");
  await input.press("ControlOrMeta+Enter");
  await expect.poll(() => page.evaluate(() => window.__inoshika!.grid!.cellText(0, 9))).not.toBe("");
  await page.locator(".constant-item", { hasText: "税率" }).click();
  await expect(panel.getByTestId("constant-users")).toBeVisible();
  await page.evaluate(() => window.__inoshika!.grid!.scrollTo(100000, 0));
  await waitForGridDrawn(page);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${OUT}/constant.png` });
});

test("% の表示とバー", async ({ page }) => {
  await open(page, "20_達成率.csv");
  // 達成率（5列目）の列の設定を開き、セルにバーを出す
  await page.evaluate(() => window.__inoshika!.grid!.select({ anchor: { row: 0, col: 4 }, focus: { row: 0, col: 4 } }));
  await (await ribbonButton(page, "列の設定")).click();
  const bar = page.getByTestId("percent-bar");
  await bar.click();
  await expect(bar).toBeChecked();
  // 達成率の列が見えるよう右端までスクロールし、列の設定を開いたまま撮る
  await page.evaluate(() => window.__inoshika!.grid!.scrollTo(100000, 0));
  await waitForGridDrawn(page);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${OUT}/percent-bar.png` });
});

test("集計行", async ({ page }) => {
  await open(page, "01_売上_基本.csv");
  const clickSummary = async (col: number) => {
    await expect.poll(() => page.evaluate((c) => window.__inoshika!.grid!.summaryScreenRect(c), col)).not.toBeNull();
    const r = (await page.evaluate((c) => window.__inoshika!.grid!.summaryScreenRect(c), col))!;
    await page.mouse.click((r.left + r.right) / 2, (r.top + r.bottom) / 2);
  };
  // 日付（1列目）はいちばん後、金額（8列目）は合計。最後に金額の一覧を開いたまま撮る
  await clickSummary(0);
  await page.getByRole("menuitemradio", { name: "いちばん後" }).click();
  await clickSummary(7);
  await page.getByRole("menuitemradio", { name: "合計" }).click();
  await expect.poll(() => page.evaluate(() => window.__inoshika!.grid!.summaryCell(7)?.label)).toBe("合計");
  await clickSummary(7);
  await expect(page.getByRole("menu", { name: "集計のメニュー" })).toBeVisible();
  await page.screenshot({ path: `${OUT}/summary.png` });
});

test("重複データ非表示（前と後）", async ({ page }) => {
  await open(page, "13_重複データ非表示.csv");
  // 選んだセルは隠さないので、金額の列を選んでおく
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const clickCell = (row: number, col: number) => page.mouse.click(box.x + 48 + col * 120 + 60, box.y + 48 + row * 28 + 14);
  await clickCell(0, 5);
  await shootGrid(page, `${OUT}/hide-repeats-off.png`, 48 + 120 * 3 + 2, 48 + 28 * 12);
  // 支店と担当者の2列を選んで、まとめてオンにする
  await clickCell(0, 0);
  await page.keyboard.down("Shift");
  await clickCell(0, 1);
  await page.keyboard.up("Shift");
  await (await ribbonButton(page, "重複データ非表示")).click();
  await expect(await ribbonButton(page, "重複データ非表示")).toHaveAttribute("aria-pressed", "true");
  await clickCell(0, 5);
  await expect.poll(() => page.evaluate(() => window.__inoshika!.grid!.selection.anchor)).toEqual({ row: 0, col: 5 });
  await expect.poll(() => page.evaluate(() => [window.__inoshika!.grid!.isRepeatHidden(1, 0), window.__inoshika!.grid!.isRepeatHidden(1, 1)])).toEqual([true, true]);
  await page.mouse.move(0, 0);
  await shootGrid(page, `${OUT}/hide-repeats-on.png`, 48 + 120 * 3 + 2, 48 + 28 * 12);
});

test("縞模様", async ({ page }) => {
  await open(page, "01_売上_基本.csv");
  await (await ribbonButton(page, "行の縞")).click();
  await expect(await ribbonButton(page, "行の縞")).toHaveAttribute("aria-pressed", "true");
  await page.mouse.move(0, 0);
  await shootGrid(page, `${OUT}/stripes.png`, 48 + 120 * 5 + 2, 48 + 28 * 10);
});

test("暗い画面", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await open(page, "01_売上_基本.csv");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset["theme"])).toBe("dark");
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${OUT}/dark.png` });
});

test("全文のパネル", async ({ page }) => {
  await open(page, "02_引用符と改行.csv");
  // 2行目の住所（改行を含む）を選ぶと、全文のパネルが開く（テキストの列のため）
  await page.evaluate(() => window.__inoshika!.grid!.select({ anchor: { row: 1, col: 1 }, focus: { row: 1, col: 1 } }));
  await expect(page.getByTestId("text-panel-input")).toHaveValue(/梅田ビル/);
  await page.mouse.move(0, 0);
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/text-panel.png` });
});

test("操作を探す", async ({ page }) => {
  await open(page, "01_売上_基本.csv");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("列");
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/command-palette.png` });
});

test("検索と置換", async ({ page }) => {
  await open(page, "01_売上_基本.csv");
  await page.keyboard.press("ControlOrMeta+Alt+f");
  await page.getByTestId("find-input").fill("東京");
  await expect(page.getByTestId("find-count")).toContainText("/");
  await page.getByTestId("replace-input").fill("東京本店");
  await page.getByTestId("replace-input").focus();
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/find-replace.png` });
});

test("絞り込み", async ({ page }) => {
  await open(page, "01_売上_基本.csv");
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  // 支店の列で、東京を外して絞り込んだあと、もう一度欄を開いたところ
  await page.mouse.click(box.x + 48 + 120 + 60, box.y + 48 + 14);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  const popover = page.getByTestId("filter-popover");
  await popover.getByRole("checkbox", { name: /東京/ }).uncheck();
  await page.getByTestId("filter-apply").click();
  await expect(page.getByTestId("table-size")).toContainText("/");
  await expect.poll(() => page.evaluate(() => window.__inoshika!.grid!.rowLabel(1))).toBe("3");
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await expect(page.getByTestId("filter-values")).toBeVisible();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/filter.png` });
});

test("行と列を入れ替えて表示", async ({ page }) => {
  await open(page, "01_売上_基本.csv");
  await (await ribbonButton(page, "行と列を入れ替え")).click();
  await expect.poll(() => page.evaluate(() => window.__inoshika!.grid!.isTransposed)).toBe(true);
  await page.mouse.move(0, 0);
  await page.waitForTimeout(200);
  // 上の帯（行番号）と、9つの列（左に型のアイコンと列名。幅 96px）、横に4件
  await shootGrid(page, `${OUT}/transpose.png`, 96 + 120 * 4 + 1, 28 + 28 * 9 + 2);
});
