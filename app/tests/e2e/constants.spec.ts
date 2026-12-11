import { expect, test, type Page } from "@playwright/test";
import { cellText, csv, importCsv, newBookTab, openApp, openSaved, saveBook, startFormulaColumn, waitForGridDrawn } from "./helpers";

// 定数：左の一覧の下に並べ、押すと右に「定数の設定」を開く。数式では {名前} で使う。
// 名前を変えると使っている数式も書き換わり、値を変えると計算し直す。使っている定数は削除できない
const DATA = "商品,単価\nりんご,100\nみかん,200\n";

const grid = (page: Page) => page.getByRole("grid", { name: "表" });
const constantPanel = (page: Page) => page.getByTestId("constant-panel");
const columnPanel = (page: Page) => page.getByRole("complementary", { name: "列の設定" });
const formulaInput = (page: Page) => columnPanel(page).getByRole("textbox", { name: "数式" });
const field = (page: Page, name: string) => constantPanel(page).locator(`[data-field=${name}]`);

async function addConstant(page: Page, name: string, value: string) {
  await page.getByRole("button", { name: "新しい定数" }).click();
  await expect(field(page, "name")).toHaveValue(/^定数\d+$/);
  await expect(field(page, "name")).toBeFocused();
  // 名前の欄は全部を選ばず、カーソルは仮の名前の右端。選んでから打って置き換える
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(name);
  await page.keyboard.press("Enter");
  await field(page, "value").fill(value);
  await field(page, "value").press("Enter");
  await expect(page.locator(".constant-item", { hasText: name })).toContainText(value);
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("売上.csv", DATA));
  await waitForGridDrawn(page);
});

test("定数を足して数式で {名前} と使う。{ で候補が出て、値を変えると計算し直し、元に戻せる", async ({ page }) => {
  await addConstant(page, "税率", "0.1");
  await grid(page).focus();
  await grid(page).press("ArrowRight");
  await startFormulaColumn(page);
  await formulaInput(page).fill("");
  await formulaInput(page).pressSequentially("[単価] * (1 + {税");
  const suggestion = page.locator(".formula-suggestion", { hasText: "{税率}" });
  await expect(suggestion).toContainText("定数　0.1");
  await formulaInput(page).press("Enter");
  await formulaInput(page).pressSequentially(")");
  await expect(formulaInput(page)).toHaveValue("[単価] * (1 + {税率})");
  await expect(columnPanel(page).locator(".fx-constant")).toHaveText("{税率}");
  await formulaInput(page).press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("110");

  await page.locator(".constant-item", { hasText: "税率" }).click();
  await expect(constantPanel(page).getByTestId("constant-users")).toContainText("「売上」の");
  await field(page, "value").fill("0.08");
  await field(page, "value").press("Enter");
  await expect.poll(() => cellText(page, 1, 1)).toBe("216");
  await grid(page).focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => cellText(page, 1, 1)).toBe("220");
});

test("名前を変えると使っている数式も書き換わる。使っているあいだは削除できず、外すと削除できる", async ({ page }) => {
  await addConstant(page, "送料", "500");
  await grid(page).focus();
  await grid(page).press("ArrowRight");
  await startFormulaColumn(page);
  await formulaInput(page).fill("[単価] + {送料}");
  await formulaInput(page).press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("600");

  await page.locator(".constant-item", { hasText: "送料" }).click();
  await field(page, "name").fill("配送料");
  await field(page, "name").press("Enter");
  await expect(page.locator(".constant-item", { hasText: "配送料" })).toBeVisible();
  const remove = constantPanel(page).getByRole("button", { name: "この定数を削除" });
  await expect(remove).toBeDisabled();
  await expect(constantPanel(page)).toContainText("1つの計算列で使っているので削除できません");

  // 列の設定を開くと、数式が新しい名前に書き換わっている
  const header = (await grid(page).boundingBox())!;
  const cell = (await page.evaluate(() => window.__frogel!.grid!.cellBox(0, 1)))!;
  // 列番号を押す（段の左端は絞り込みのボタン、右端は並べ替えのボタン）
  await page.mouse.click(header.x + cell.x + cell.width / 2, header.y + 10);
  await expect(formulaInput(page)).toHaveValue("[単価] + {配送料}");
  await formulaInput(page).fill("[単価] + 1");
  await formulaInput(page).press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("101");

  await page.locator(".constant-item", { hasText: "配送料" }).click();
  await expect(remove).toBeEnabled();
  await remove.click();
  await page.getByRole("button", { name: "削除する" }).click();
  await expect(page.locator(".constant-item")).toHaveCount(0);
  await expect(constantPanel(page)).toHaveCount(0);
});

test("同じ名前の定数は作れず、型に合わない値は理由を出して止める", async ({ page }) => {
  await addConstant(page, "税率", "0.1");
  await page.getByRole("button", { name: "新しい定数" }).click();
  await expect(field(page, "name")).toHaveValue("定数1");
  await field(page, "name").fill("税率");
  await field(page, "name").press("Enter");
  await expect(constantPanel(page).getByRole("alert")).toContainText("同じ名前の定数がすでにあります");
  await expect(field(page, "name")).not.toHaveValue("税率");
  await field(page, "value").fill("abc");
  await field(page, "value").press("Enter");
  await expect(constantPanel(page).getByRole("alert").filter({ hasText: "abc" })).toBeVisible();
  await expect(field(page, "value")).toHaveValue("");
});

test("定数はブックといっしょに保存され、開き直すと戻る", async ({ page }) => {
  await addConstant(page, "税率", "0.1");
  await field(page, "memo").fill("2026年の消費税");
  await field(page, "memo").blur();
  const saved = await saveBook(page);
  const tab = await newBookTab(page);
  await expect(tab.locator(".constant-item")).toHaveCount(0);
  await openSaved(tab, saved);
  await tab.locator(".constant-item", { hasText: "税率" }).click();
  await expect(tab.getByTestId("constant-panel").locator("[data-field=value]")).toHaveValue("0.1");
  await expect(tab.getByTestId("constant-panel").locator("[data-field=memo]")).toHaveValue("2026年の消費税");
});
