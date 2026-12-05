import { expect, test } from "@playwright/test";
import { activeTable, ribbonButton } from "./helpers";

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
  await expect((await ribbonButton(page, "開く"))).toBeEnabled();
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

test("リボンはタブ（ファイル・ホーム・挿入・表示）に分かれ、ボタンはまとまりごとに並ぶ", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("計算エンジン：準備完了")).toBeVisible();
  const tabs = page.getByRole("tablist", { name: "リボンのタブ" }).getByRole("tab");
  await expect(tabs).toHaveText(["ファイル", "ホーム", "挿入", "表示"]);
  // 初めはホーム
  await expect(page.getByRole("tab", { name: "ホーム" })).toHaveAttribute("aria-selected", "true");

  const ribbon = page.getByRole("banner").getByRole("toolbar", { name: "メニュー" });
  const layout: Record<string, Record<string, string[]>> = {
    ファイル: { ブック: ["新規", "開く"], 保存: ["保存", "名前を付けて保存", "ダウンロード"] },
    ホーム: { 編集: ["元に戻す", "やり直す"], クリップボード: ["貼り付け", "切り取り", "コピー"], 削除: ["行を削除", "列を削除"], 列: ["列の設定"] },
    挿入: { テーブル: ["新しいテーブル"], 行: ["上に行を追加", "下に行を追加"], 列: ["左に列を追加", "右に列を追加"] },
    表示: { 表示倍率: ["拡大", "縮小", "100%"] },
  };
  const gridTop = async () => (await page.getByRole("grid", { name: "表" }).boundingBox())!.y;
  const top = await gridTop();
  for (const [tab, groups] of Object.entries(layout)) {
    await page.getByRole("tab", { name: tab }).click();
    await expect(page.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
    await expect(ribbon.getByRole("group")).toHaveCount(Object.keys(groups).length);
    for (const [group, buttons] of Object.entries(groups)) {
      await expect(ribbon.getByRole("group", { name: group }).getByRole("button")).toHaveText(buttons);
    }
    // タブを切り替えても、下の表は動かない
    expect(await gridTop()).toBe(top);
  }

  // タブは ←→ でも移れる
  await page.getByRole("tab", { name: "表示" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "ファイル" })).toBeFocused();
  await expect(page.getByRole("tab", { name: "ファイル" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("tab", { name: "表示" })).toHaveAttribute("aria-selected", "true");

  // 「列の設定」は押すたびに開け閉めする
  const settings = await ribbonButton(page, "列の設定");
  await settings.click();
  await expect(settings).toHaveAttribute("aria-pressed", "true");
  await settings.click();
  await expect(settings).toHaveAttribute("aria-pressed", "false");
});
