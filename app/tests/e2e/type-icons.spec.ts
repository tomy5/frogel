import { expect, test, type Page } from "@playwright/test";
import { cellText, csv, importCsv, openApp, waitForGridDrawn } from "./helpers";

// 支店（テキスト）・金額（数値）・日付・済（真偽値）
const SALES = "支店,金額,日付,済\n東京,1200,2026-12-01,TRUE\n大阪,300,2026-12-02,FALSE\n";

const iconName = (page: Page, col: number) => page.evaluate((c) => window.__inoshika!.grid!.typeIconName(c), col);

/** 見出しの型のアイコンを押す */
async function clickTypeIcon(page: Page, col: number) {
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const icon = (await page.evaluate((c) => window.__inoshika!.grid!.typeIconBox(c), col))!;
  await page.mouse.click(box.x + icon.x + icon.width / 2, box.y + icon.y + icon.height / 2);
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("売上.csv", SALES));
  await waitForGridDrawn(page);
});

test("見出しの型は、列名の左のアイコンで見せ、マウスを乗せると名前が出る", async ({ page }) => {
  expect(await Promise.all([0, 1, 2, 3].map((c) => iconName(page, c)))).toEqual(["テキスト", "数値", "日付", "真偽値"]);
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const icon = (await page.evaluate(() => window.__inoshika!.grid!.typeIconBox(1)))!;
  await page.mouse.move(box.x + icon.x + icon.width / 2, box.y + icon.y + icon.height / 2);
  await expect(page.getByRole("grid", { name: "表" })).toHaveAttribute("title", "型：数値（押すと型を変えられます）");
});

test("アイコンを押すと型のメニューが出て、選ぶと型が変わる。値が消えるときは先に確かめる", async ({ page }) => {
  await clickTypeIcon(page, 1);
  const menu = page.getByTestId("type-menu");
  await expect(menu).toContainText("「金額」の型");
  // 今の型に印が付いていて、そこにフォーカスがある
  await expect(menu.getByRole("radio", { checked: true })).toHaveAccessibleName("数値");
  await expect(menu.getByRole("radio", { name: "数値" })).toBeFocused();
  await menu.getByRole("radio", { name: "通貨（¥）" }).click();
  await expect(menu).toHaveCount(0);
  await expect.poll(() => iconName(page, 1)).toBe("通貨（¥）");
  await expect.poll(() => cellText(page, 0, 1)).toBe("¥1,200");

  // テキストを日付にすると読めない値が空になるので、先に確かめる。やめれば変わらない
  await clickTypeIcon(page, 0);
  await page.getByTestId("type-menu").getByRole("radio", { name: "日付", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "型の変更" });
  await expect(dialog).toContainText("2行の値が日付として読めないため、空値になります");
  await dialog.getByRole("button", { name: "やめる" }).click();
  expect(await iconName(page, 0)).toBe("テキスト");

  // Esc で閉じる
  await clickTypeIcon(page, 2);
  await expect(page.getByTestId("type-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("type-menu")).toHaveCount(0);
});

test("ヘルプの「INOSHIKA について」に、型のアイコンの一覧を載せる", async ({ page }) => {
  await page.getByRole("tab", { name: "ヘルプ" }).click();
  await page.getByRole("button", { name: "INOSHIKA について" }).click();
  await expect(page.getByTestId("type-legend").locator("li > span")).toHaveText([
    "テキスト",
    "数値",
    "通貨（¥）。列の通貨の記号（¥ $ €）",
    "日付",
    "日時",
    "真偽値",
    "選択肢",
    "自動（最初の値で決める）",
    "数式（計算列）。値の型は数式の結果で決まります",
  ]);
});
