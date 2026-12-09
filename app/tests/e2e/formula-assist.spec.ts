import { expect, test, type Page } from "@playwright/test";
import { cellText, clickCell, csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "./helpers";

// フェーズ3の仕上げ：関数の括弧の中で引数の説明を出す。計算できない行だけに絞り込む
const DATA = "支店,金額\n東京,1200\n大阪,300\n東京,\n名古屋,500\n";
const W = [120, 120];

const panel = (page: Page) => page.getByRole("complementary", { name: "列の設定" });
/** 列の設定の欄の引数の説明 */
const hint = (page: Page) => panel(page).getByTestId("formula-hint");
/** セルの入力欄の引数の説明 */
const cellHint = (page: Page) => page.getByTestId("formula-assist").getByTestId("formula-hint");

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("売上.csv", DATA));
  await waitForGridDrawn(page);
});

test("関数の括弧の中では、書き方と説明を出し、今打っている引数を太字にする（列の設定の欄とセルの両方）", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  await (await ribbonButton(page, "計算列を追加")).click();
  const input = panel(page).getByRole("textbox", { name: "数式" });
  await input.pressSequentially("ROUND([金額] / 3");
  await expect(hint(page).locator("code")).toHaveText("ROUND(数, 小数の桁数)");
  await expect(hint(page).locator("strong")).toHaveText("数");
  await input.pressSequentially(", ");
  await expect(hint(page).locator("strong")).toHaveText("小数の桁数");
  await expect(hint(page)).toContainText("四捨五入");
  await input.pressSequentially("1)");
  await expect(hint(page)).toHaveCount(0);
  await input.press("Escape");
  await input.press("Escape");

  // セルで「=」から打つときも出す
  await page.evaluate(() => window.__inoshika!.grid!.select({ anchor: { row: 0, col: 3 }, focus: { row: 0, col: 3 } }));
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  await page.keyboard.type('=SUM([金額], [支店] = "東京"');
  await expect(cellHint(page).locator("code")).toHaveText("SUM(値, [条件])");
  await expect(cellHint(page).locator("strong")).toHaveText("[条件]");
  await expect(cellHint(page)).toBeVisible();
});

test("計算列の「N行は計算できません」から、計算できない行だけに絞り込める。絞り込みの欄にも「計算できない行」がある", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  await (await ribbonButton(page, "計算列を追加")).click();
  const input = panel(page).getByRole("textbox", { name: "数式" });
  await input.fill("[金額] * 2");
  await input.press("ControlOrMeta+Enter");
  await expect(panel(page).getByTestId("formula-error-count")).toContainText("1行は計算できません");
  await panel(page).getByTestId("filter-formula-errors").click();
  await expect(page.getByTestId("table-size")).toContainText("1 / 4行を表示");
  await expect.poll(() => cellText(page, 0, 0)).toBe("東京");
  expect(await page.evaluate(() => window.__inoshika!.grid!.rowLabel(0))).toBe("3");

  // 絞り込みの欄でも、計算列なら「計算できない行」が選べ、今の条件として出る
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  const popover = page.getByTestId("filter-popover");
  await expect(popover.getByTestId("filter-kind")).toHaveValue("formulaErrors");
  await expect(popover.getByTestId("filter-kind").locator("option")).toContainText(["計算できない行"]);
  await page.keyboard.press("Escape");
});
