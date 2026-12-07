import { expect, test } from "@playwright/test";
import { cellText, openApp, ribbonButton, waitForGridDrawn } from "./helpers";

test("起動したら、セルを押さずにすぐ1つ目のセルに打てる", async ({ page }) => {
  await openApp(page);
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  await page.keyboard.type("りんご");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("りんご");
});

test("新しいブックにしたあとも、すぐ1つ目のセルに打てる", async ({ page }) => {
  await openApp(page);
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await (await ribbonButton(page, "新規")).click();
  await page.getByRole("dialog", { name: "保存していない変更があります" }).getByRole("button", { name: "保存しない" }).click();
  await waitForGridDrawn(page);
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  await page.keyboard.type("2");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("2");
});
