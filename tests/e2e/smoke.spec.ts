import { expect, test } from "@playwright/test";
import { activeTable } from "./helpers";

test("空の表（1行1列）が開き、計算エンジンが起動する", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Sheetless" })).toBeVisible();
  await expect(page.getByText("計算エンジン：準備完了")).toBeVisible();
  // タブの名前は「ブックの名前 - Sheetless」（起動の途中は「Sheetless」）
  await expect(page).toHaveTitle("ブック1 - Sheetless");
  await expect(activeTable(page)).toHaveText("テーブル1");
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

test("ボタンは上のリボンに、まとまりごとに並ぶ", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("計算エンジン：準備完了")).toBeVisible();
  const ribbon = page.getByRole("banner").getByRole("toolbar", { name: "メニュー" });
  const groups: Record<string, string[]> = {
    ブック: ["開く", "新規", "保存", "名前を付けて保存", "ファイルに保存"],
    編集: ["元に戻す", "やり直す"],
    行: ["行を追加", "行を削除"],
    列: ["列を追加", "列の設定"],
  };
  for (const [group, buttons] of Object.entries(groups)) {
    await expect(ribbon.getByRole("group", { name: group }).getByRole("button")).toHaveText(buttons);
  }
  // 「列の設定」は押すたびに開け閉めする
  const settings = ribbon.getByRole("button", { name: "列の設定" });
  await settings.click();
  await expect(settings).toHaveAttribute("aria-pressed", "true");
  await settings.click();
  await expect(settings).toHaveAttribute("aria-pressed", "false");
});
