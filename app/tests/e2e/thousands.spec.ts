import { expect, test } from "@playwright/test";
import { cellText, clickCell, csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "./helpers";

// 数値の列は、初めは 3桁ごとに区切らない（年の 2026 が 2,026 にならないように）。ホームタブの「桁区切り」で付け外しする
const W = [120, 120, 120, 120];
const DATA = "年,数量,単価,商品\n2026,1200,¥1500,りんご\n2025,30,¥80,みかん\n";

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("年別.csv", DATA));
  await waitForGridDrawn(page);
});

test("数値の列は初めは区切らない。通貨の列はいつも区切る", async ({ page }) => {
  await expect.poll(() => cellText(page, 0, 0)).toBe("2026");
  await expect.poll(() => cellText(page, 0, 1)).toBe("1200");
  await expect.poll(() => cellText(page, 0, 2)).toBe("¥1,500");
});

test("ホームタブの「桁区切り」で、選んだ数値の列の区切りを付け外しする。通貨・テキストの列では押せない", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  const button = await ribbonButton(page, "桁区切り");
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await button.click();
  await expect.poll(() => cellText(page, 0, 1)).toBe("1,200");
  await expect(button).toHaveAttribute("aria-pressed", "true");
  // ほかの列は変わらない
  expect(await cellText(page, 0, 0)).toBe("2026");
  await button.click();
  await expect.poll(() => cellText(page, 0, 1)).toBe("1200");

  // 年と数量の2列を選んでまとめて付ける
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("Shift+ArrowRight");
  await button.click();
  await expect.poll(() => cellText(page, 0, 0)).toBe("2,026");
  expect(await cellText(page, 0, 1)).toBe("1,200");

  await clickCell(page, 0, 2, W);
  await expect(button).toBeDisabled();
  await expect(button).toHaveAttribute("title", /数値の列で切り替えられます/);
});
