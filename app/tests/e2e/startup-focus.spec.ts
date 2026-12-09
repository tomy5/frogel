import { expect, test } from "@playwright/test";
import { cellText, newBookTab, openApp } from "./helpers";

test("起動したら、セルを押さずにすぐ1つ目のセルに打てる", async ({ page }) => {
  await openApp(page);
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  await page.keyboard.type("りんご");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("りんご");
});

test("「新規」で開いた新しいタブでも、すぐ1つ目のセルに打てる", async ({ page }) => {
  await openApp(page);
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  const tab = await newBookTab(page);
  await expect(tab.getByTestId("cell-editor")).toBeFocused();
  await tab.keyboard.type("2");
  await tab.keyboard.press("Enter");
  await expect.poll(() => cellText(tab, 0, 0)).toBe("2");
});

test("キーを長押しすると、同じ文字が続けて入る（くり返しのキーをアプリが文字にする。二重には入らない）", async ({ page }) => {
  await openApp(page);
  const editor = page.getByTestId("cell-editor");
  // keyboard.down を続けると、2回目からは長押しのくり返し（repeat）として届く
  for (let i = 0; i < 5; i++) await page.keyboard.down("a");
  await page.keyboard.up("a");
  for (let i = 0; i < 3; i++) await page.keyboard.down("1");
  await page.keyboard.up("1");
  await expect(editor).toHaveValue("aaaaa111");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("aaaaa111");
});
