import { expect, test } from "@playwright/test";

test("空の画面が開き、計算エンジンが起動する", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/");

  await expect(page).toHaveTitle("Sheetless");
  await expect(page.getByRole("heading", { name: "Sheetless" })).toBeVisible();
  await expect(page.getByText("CSVファイルをここにドロップするか、「CSVを読み込む」を押してください")).toBeVisible();
  await expect(page.getByText("計算エンジン：準備完了")).toBeVisible();
  await expect(page.getByRole("button", { name: "CSVを読み込む" })).toBeEnabled();
  expect(errors).toEqual([]);
});
