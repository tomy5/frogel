import { expect, test } from "@playwright/test";
import { openApp, ribbonButton } from "./helpers";

test("見出しのアプリ名の左にアイコンを出し、ヘルプの「GitHub」で GitHub のページを新しいタブで開く", async ({ page, context }) => {
  await openApp(page);
  const icon = page.getByRole("heading", { name: "INOSHIKA" }).locator("img.app-icon");
  await expect(icon).toBeVisible();
  // 画像が読み込めている
  expect(await icon.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);

  // 外へは出ないよう、GitHub への通信は止めて、開いたタブの行き先だけを確かめる
  await context.route("https://github.com/**", (route) => route.fulfill({ status: 200, body: "ok" }));
  const opened = context.waitForEvent("page");
  await (await ribbonButton(page, "GitHub")).click();
  const tab = await opened;
  await expect.poll(() => tab.url()).toBe("https://github.com/tomy5/inoshika");
});
