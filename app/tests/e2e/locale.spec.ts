import { expect, test } from "@playwright/test";
import { waitForGridDrawn } from "./helpers";

// 画面の言葉の切り替え（src/shared/i18n）。E2E のブラウザの言語は日本語（playwright.config.ts）

test("ブラウザの言語（日本語）で開き、上の帯の右端に4つの言語を、それぞれの言語の名前で出す", async ({ page }) => {
  await page.goto("/?debug");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await expect(page.getByTestId("locale-select").locator("option")).toHaveText(["日本語", "English", "简体中文", "Français"]);
});

test.describe("ブラウザの言語が英語なら", () => {
  test.use({ locale: "en-US" });
  test("英語の画面で開く", async ({ page }) => {
    await page.goto("/?debug");
    await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("tab", { name: "Home" })).toBeVisible();
  });
});

test("?lang=fr で開くとフランス語。上の帯の右端の言語の一覧で日本語に戻すと、覚えて次も日本語で開く", async ({ page }) => {
  await page.goto("/?debug&lang=fr");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await waitForGridDrawn(page);
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await expect(page.getByRole("tab", { name: "Accueil" })).toBeVisible();
  // リボンのタブを開かなくても、上の帯にいつも見えている
  const select = page.getByRole("banner").getByRole("combobox", { name: "Langue" });
  await expect(select).toBeVisible();
  await expect(select.locator("option")).toHaveText(["日本語", "English", "简体中文", "Français"]);
  await expect(select).toHaveValue("fr");

  await select.selectOption("ja");
  await expect(page.getByRole("tab", { name: "表示" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  expect(await page.evaluate(() => localStorage.getItem("inoshika.locale"))).toBe("ja");

  await page.goto("/?debug");
  await expect(page.getByRole("tab", { name: "ホーム" })).toBeVisible();
});

test("中国語（簡体字）と英語でも開ける", async ({ page }) => {
  await page.goto("/?debug&lang=zh");
  await expect(page.getByRole("tab", { name: "开始" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hans");
  await page.goto("/?debug&lang=en");
  await expect(page.getByRole("tab", { name: "Home" })).toBeVisible();
});

test("英語の画面では、リボン・操作を探す・表の読み上げの名前も英語。日本語に切り替えると表の名前も戻る", async ({ page }) => {
  await page.goto("/?debug&lang=en");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await waitForGridDrawn(page);
  await expect(page.getByRole("button", { name: "Sort", exact: true })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Tables" })).toBeVisible();
  await expect(page.getByRole("grid", { name: "Table" })).toBeVisible();

  await page.keyboard.press("ControlOrMeta+KeyK");
  await expect(page.getByRole("dialog", { name: "Search commands" })).toBeVisible();
  await page.keyboard.type("insert row");
  await expect(page.getByRole("option", { name: /Insert row below/ })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByTestId("locale-select").selectOption("ja");
  await expect(page.getByRole("grid", { name: "表" })).toBeVisible();
  // 選んだあとは言語の一覧からフォーカスを外し、表に戻す
  await expect(page.getByTestId("locale-select")).not.toBeFocused();
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  await page.getByRole("tab", { name: "ホーム" }).click();
  await expect(page.getByRole("button", { name: "並べ替え", exact: true })).toBeVisible();
});

test("英語の画面では、ヘルプ（数式の書き方・INOSHIKA について）も英語。例は英語の列名で書き、新しいテーブルの名前も英語", async ({ page }) => {
  await page.goto("/?debug&lang=en");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(page.getByRole("complementary", { name: "Tables" })).toContainText("Table1");
  await page.getByRole("tab", { name: "Help" }).click();
  await page.getByRole("button", { name: "Formula guide" }).click();
  const guide = page.getByRole("dialog", { name: "Formula guide" });
  await expect(guide.getByRole("table").filter({ hasText: "ROUND(number, decimal places)" })).toBeVisible();
  await expect(guide).toContainText("[Price] * [Qty]");
  await guide.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "About INOSHIKA" }).click();
  const about = page.getByRole("dialog", { name: "About INOSHIKA" });
  await expect(about.getByRole("link", { name: "introduction page" })).toHaveAttribute("href", /\/about\/en\/$/);
});
