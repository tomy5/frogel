import { expect, test } from "@playwright/test";

test("空の表（1行1列）が開き、計算エンジンが起動する", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/");

  await expect(page).toHaveTitle("Sheetless");
  await expect(page.getByRole("heading", { name: "Sheetless" })).toBeVisible();
  await expect(page.getByText("計算エンジン：準備完了")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "テーブル名" })).toHaveValue("テーブル1");
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 1列");
  await expect(page.getByRole("button", { name: "新しいテーブル" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "開く", exact: true })).toBeEnabled();
  expect(errors).toEqual([]);
});

test("タブのアイコン（水たまりに飛び込むカエル）が読める", async ({ page, request }) => {
  await page.goto("/");
  const href = await page.locator('link[rel="icon"]').getAttribute("href");
  expect(href).toBe("/icon.svg");
  const icon = await request.get(href!);
  expect(icon.ok()).toBe(true);
  expect(icon.headers()["content-type"]).toContain("image/svg+xml");
  const touch = await request.get((await page.locator('link[rel="apple-touch-icon"]').getAttribute("href"))!);
  expect(touch.ok()).toBe(true);
});
