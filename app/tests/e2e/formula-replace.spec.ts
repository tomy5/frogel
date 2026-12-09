import { expect, test, type Page } from "@playwright/test";
import { cellText, csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "./helpers";

// REPLACE は文字で探して置き換える。数式の文字の中では、改行を \n（¥n でも）と書ける
// メモの列：Windows の改行（CR+LF）と、LF だけの改行が混ざっている
const DATA = '番号,メモ\r\n1,"1行目\r\n2行目"\r\n2,"a\nb\nc"\r\n';

const panel = (page: Page) => page.getByRole("complementary", { name: "列の設定" });
const formulaInput = (page: Page) => panel(page).getByRole("textbox", { name: "数式" });

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("メモ.csv", DATA));
  await waitForGridDrawn(page);
  await page.getByRole("grid", { name: "表" }).press("ArrowRight");
});

test("REPLACE と \\n で、どの形の改行も消せる。¥n と書いても同じ", async ({ page }) => {
  await (await ribbonButton(page, "計算列を追加")).click();
  await expect(formulaInput(page)).toBeFocused();
  await formulaInput(page).fill('REPLACE([メモ], "¥n", " / ")');
  await expect(panel(page).getByTestId("formula-type")).toHaveText("結果の型：テキスト");
  await formulaInput(page).press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 2)).toBe("1行目 / 2行目");
  expect(await cellText(page, 1, 2)).toBe("a / b / c");
});

test("前の書き方（位置で置き換える REPLACE・SUBSTITUTE）は、理由と正しい書き方を出す", async ({ page }) => {
  await (await ribbonButton(page, "計算列を追加")).click();
  await formulaInput(page).fill('REPLACE([メモ], 1, 2, "x")');
  await expect(panel(page)).toContainText("LEFT・MID・RIGHT と & を使ってください");
  await formulaInput(page).fill('SUBSTITUTE([メモ], "a", "b")');
  await expect(panel(page)).toContainText("SUBSTITUTE ではなく REPLACE");
});
