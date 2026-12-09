import { expect, test, type Page } from "@playwright/test";
import { clickCell, csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "./helpers";

// 表の下の集計行。列ごとに集計を選び、いつも表示範囲の一番下に出す
const SALES = "支店,金額,日付\n東京,1200,2026-12-01\n大阪,300,2026-12-03\n東京,800,2026-12-02\n名古屋,500,\n";
const W = [120, 120, 120];

const summaryCell = (page: Page, col: number) => page.evaluate((c) => window.__inoshika!.grid!.summaryCell(c), col);

/** 集計行の列 col を押す */
async function clickSummary(page: Page, col: number): Promise<void> {
  await expect.poll(() => page.evaluate((c) => window.__inoshika!.grid!.summaryScreenRect(c), col)).not.toBeNull();
  const rect = await page.evaluate((c) => window.__inoshika!.grid!.summaryScreenRect(c), col);
  await page.mouse.click((rect!.left + rect!.right) / 2, (rect!.top + rect!.bottom) / 2);
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("売上.csv", SALES));
  await waitForGridDrawn(page);
});

test("表示タブの「集計行」で表の下に出し、列を押して集計を選ぶ。元に戻せる", async ({ page }) => {
  const button = await ribbonButton(page, "集計行");
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");

  // 数値の列：選べるのは なし・合計・平均・中央値・最小・最大・件数・空の数
  await clickSummary(page, 1);
  const menu = page.getByRole("menu", { name: "集計のメニュー" });
  await expect(menu.locator(".menu-label")).toHaveText(["なし", "合計", "平均", "中央値", "最小", "最大", "件数", "空の数"]);
  await expect(menu.getByRole("menuitemradio", { name: "なし" })).toHaveAttribute("aria-checked", "true");
  // 中央値：1200, 300, 800, 500 → (500 + 800) / 2
  await menu.getByRole("menuitemradio", { name: "中央値" }).click();
  await expect.poll(() => summaryCell(page, 1)).toEqual({ label: "中央値", text: "650", excluded: 0 });
  await clickSummary(page, 1);
  await expect(menu.getByRole("menuitemradio", { name: "中央値" })).toHaveAttribute("aria-checked", "true");
  await menu.getByRole("menuitemradio", { name: "合計" }).click();
  await expect.poll(() => summaryCell(page, 1)).toEqual({ label: "合計", text: "2800", excluded: 0 });

  // 日付の列は「いちばん前・中央値・いちばん後」
  await clickSummary(page, 2);
  await expect(menu.locator(".menu-label")).toHaveText(["なし", "いちばん前", "中央値", "いちばん後", "件数", "空の数"]);
  await menu.getByRole("menuitemradio", { name: "いちばん後" }).click();
  await expect.poll(() => summaryCell(page, 2)).toEqual({ label: "いちばん後", text: "2026-12-03", excluded: 0 });

  // 集計の変更は元に戻せる
  await (await ribbonButton(page, "元に戻す")).click();
  await expect.poll(() => summaryCell(page, 2)).toBeNull();
  expect(await summaryCell(page, 1)).toEqual({ label: "合計", text: "2800", excluded: 0 });

  // 値を変えると計算し直す
  await clickCell(page, 1, 1, W);
  await page.keyboard.type("1000");
  await page.keyboard.press("Enter");
  await expect.poll(() => summaryCell(page, 1)).toEqual({ label: "合計", text: "3500", excluded: 0 });

  // 隠すと押せなくなり、もう一度出すと前の集計のまま（「元に戻す」でホームのタブに移ったので、表示のタブに戻る）
  await (await ribbonButton(page, "集計行")).click();
  await expect(button).toHaveAttribute("aria-pressed", "false");
  expect(await page.evaluate(() => window.__inoshika!.grid!.summaryScreenRect(1))).toBeNull();
  await button.click();
  await expect.poll(() => summaryCell(page, 1)).toEqual({ label: "合計", text: "3500", excluded: 0 });
});

test("集計行は表示範囲の一番下にあり、縦にスクロールしても動かない", async ({ page }) => {
  await (await ribbonButton(page, "集計行")).click();
  await expect.poll(() => page.evaluate(() => window.__inoshika!.grid!.summaryScreenRect(0))).not.toBeNull();
  const canvas = await page.locator("canvas").first().boundingBox();
  const before = await page.evaluate(() => window.__inoshika!.grid!.summaryScreenRect(0));
  // 表示範囲の下端（横のスクロールバーの上）にある
  expect(Math.abs(before!.bottom + 12 - (canvas!.y + canvas!.height))).toBeLessThan(2);
  await page.evaluate(() => window.__inoshika!.grid!.scrollTo(0, 10_000));
  expect(await page.evaluate(() => window.__inoshika!.grid!.summaryScreenRect(0))).toEqual(before);
});

test("絞り込み中は見えている行だけを集計し、マウスを乗せるとそう出る", async ({ page }) => {
  await (await ribbonButton(page, "集計行")).click();
  await clickSummary(page, 1);
  await page.getByRole("menuitemradio", { name: "合計" }).click();
  await expect.poll(() => summaryCell(page, 1)).toEqual({ label: "合計", text: "2800", excluded: 0 });

  await clickCell(page, 0, 0, W);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  const popover = page.getByTestId("filter-popover");
  await popover.getByRole("checkbox", { name: /大阪/ }).uncheck();
  await popover.getByRole("checkbox", { name: /名古屋/ }).uncheck();
  await page.getByTestId("filter-apply").click();
  await expect.poll(() => summaryCell(page, 1)).toEqual({ label: "合計", text: "2000", excluded: 0 });

  const rect = await page.evaluate(() => window.__inoshika!.grid!.summaryScreenRect(1));
  await page.mouse.move((rect!.left + rect!.right) / 2, (rect!.top + rect!.bottom) / 2);
  await expect(page.locator("canvas").first()).toHaveAttribute("title", /絞り込み中：見えている 2 行だけを集計しています/);
});

test("計算列の計算できない行は除き、印と理由を出す", async ({ page }) => {
  // 右端の列を選んでから足すと、4列目にできる
  await clickCell(page, 0, 2, W);
  await (await ribbonButton(page, "計算列を追加")).click();
  const input = page.getByRole("complementary", { name: "列の設定" }).getByRole("textbox", { name: "数式" });
  await input.fill("[金額] / ([金額] - 500)");
  await input.press("Enter");
  await (await ribbonButton(page, "集計行")).click();
  await clickSummary(page, 3);
  await page.getByRole("menuitemradio", { name: "件数" }).click();
  // 名古屋（500）は 0 で割るので除く
  await expect.poll(() => summaryCell(page, 3)).toEqual({ label: "件数", text: "3", excluded: 1 });
  const rect = await page.evaluate(() => window.__inoshika!.grid!.summaryScreenRect(3));
  await page.mouse.move((rect!.left + rect!.right) / 2, (rect!.top + rect!.bottom) / 2);
  await expect(page.locator("canvas").first()).toHaveAttribute("title", /1行は計算できないため除いています/);
});

test("行と列を入れ替えた表示では集計行を出さず、ボタンも押せない", async ({ page }) => {
  await (await ribbonButton(page, "集計行")).click();
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyX");
  await expect.poll(() => page.evaluate(() => window.__inoshika!.grid!.isTransposed)).toBe(true);
  expect(await page.evaluate(() => window.__inoshika!.grid!.summaryScreenRect(0))).toBeNull();
  await expect(await ribbonButton(page, "集計行")).toBeDisabled();
});
