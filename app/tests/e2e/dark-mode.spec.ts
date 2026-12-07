import { expect, test, type Page } from "@playwright/test";
import { openApp, ribbonButton, waitForGridDrawn } from "./helpers";

const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset["theme"]);
/** 表（Canvas）の右下あたり（空のところ）の色。背景の色が変わったかを見る */
const gridBackground = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("canvas[role=grid]")!;
    const [r, g, b] = canvas.getContext("2d")!.getImageData(canvas.width - 40, canvas.height - 40, 1, 1).data;
    return `${r},${g},${b}`;
  });
const pageBackground = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test("「画面の色」で OS に合わせる・明るい・暗いを選べ、開き直しても覚えている", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openApp(page);
  // 初めは OS に合わせる（いまは明るい）
  expect(await theme(page)).toBe("light");
  const light = await gridBackground(page);
  expect(light).toBe("255,255,255");

  await page.getByRole("tab", { name: "表示" }).click();
  const button = await ribbonButton(page, "画面の色");
  await button.click();
  const menu = page.getByRole("menu", { name: "画面の色" });
  // 選んでいるものに ✓ が付く（✓ は読み上げない）
  await expect(menu.getByRole("menuitemradio")).toHaveText(["✓OS に合わせる", "明るい", "暗い"]);
  await expect(menu.getByRole("menuitemradio", { name: "OS に合わせる" })).toHaveAttribute("aria-checked", "true");
  await expect(menu.getByRole("menuitemradio", { name: "暗い" })).toHaveAttribute("aria-checked", "false");

  // 暗いを選ぶ：画面も表も暗くなる
  await menu.getByRole("menuitemradio", { name: "暗い" }).click();
  await expect(menu).toBeHidden();
  expect(await theme(page)).toBe("dark");
  await expect.poll(() => gridBackground(page)).toBe("34,39,46");
  expect(await pageBackground(page)).not.toBe("rgb(255, 255, 255)");
  await button.click();
  await expect(menu.getByRole("menuitemradio", { name: "暗い" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  // 見た目の設定なので、元に戻す記録には残さない
  await expect(await ribbonButton(page, "元に戻す")).toBeDisabled();

  // 開き直しても暗いまま（OS が明るくても）。読み込み中から暗い
  await page.reload();
  expect(await theme(page)).toBe("dark");
  await expect(page.getByText("計算エンジン：準備完了")).toBeVisible();
  await waitForGridDrawn(page);
  await expect.poll(() => gridBackground(page)).toBe("34,39,46");

  // 操作を探すからも選べる。明るいに戻す
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("画面の色：明るい");
  await page.keyboard.press("Enter");
  await expect.poll(() => theme(page)).toBe("light");
  await expect.poll(() => gridBackground(page)).toBe(light);
});

test("「OS に合わせる」のときは、OS の設定が変わるとすぐに合わせる", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await openApp(page);
  expect(await theme(page)).toBe("dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => theme(page)).toBe("light");
  await expect.poll(() => gridBackground(page)).toBe("255,255,255");

  // 明るいを選んだあとは、OS が暗くなっても明るいまま
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("画面の色：明るい");
  await page.keyboard.press("Enter");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(100);
  expect(await theme(page)).toBe("light");
});
