import { expect, test } from "@playwright/test";
import { waitForGridDrawn } from "./helpers";

// 画面の言葉の切り替え（src/shared/i18n）。訳がそろうまでは、URL の ?lang= で開いたときだけ一覧に出る

test("訳がそろうまでは、表示タブに言語の切り替えを出さない（日本語だけ）", async ({ page }) => {
  await page.goto("/?debug");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await page.getByRole("tab", { name: "表示" }).click();
  await expect(page.getByTestId("locale-select")).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
});

test("?lang=fr で開くとフランス語。表示タブの言語の一覧で日本語に戻すと、覚えて次も日本語で開く", async ({ page }) => {
  await page.goto("/?debug&lang=fr");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await waitForGridDrawn(page);
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await expect(page.getByRole("tab", { name: "Accueil" })).toBeVisible();
  await page.getByRole("tab", { name: "Affichage" }).click();
  const select = page.getByTestId("locale-select");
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
