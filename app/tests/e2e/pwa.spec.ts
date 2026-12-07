import { expect, test } from "@playwright/test";
import { HEADER_HEIGHT } from "./helpers";

test("アプリとしてインストールできる情報（manifest）とアイコンがある", async ({ page, request }) => {
  await page.goto("/");
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(href).toBe("/manifest.webmanifest");
  const manifest = (await (await request.get(href!)).json()) as { name: string; display: string; start_url: string; icons: { src: string; sizes: string }[] };
  expect(manifest).toMatchObject({ name: "INOSHIKA", display: "standalone", start_url: "./" });
  expect(manifest.icons.map((i) => i.sizes)).toEqual(["192x192", "512x512", "any"]);
  for (const icon of manifest.icons) expect((await request.get(`/${icon.src}`)).ok()).toBe(true);
});

test("一度開けば、ネットにつながっていなくても開いて使える", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.getByText("計算エンジン：準備完了")).toBeVisible();
  // Service Worker が動き出し、画面と計算エンジンのファイルを取り置くまで待つ
  await expect
    .poll(() =>
      page.evaluate(async () => {
        // 取り置きの名前は「inoshika-（ビルドの版）」
        const name = (await caches.keys()).find((k) => k.startsWith("inoshika-"));
        const keys = name ? await (await caches.open(name)).keys() : [];
        const names = keys.map((k) => new URL(k.url).pathname);
        return {
          controlled: !!navigator.serviceWorker.controller,
          page: names.includes("/"),
          app: names.some((n) => /\/assets\/index-.*\.js$/.test(n)),
          engine: names.some((n) => /\/assets\/worker-.*\.js$/.test(n)),
          licenses: names.includes("/licenses.txt"),
        };
      }),
    )
    .toEqual({ controlled: true, page: true, app: true, engine: true, licenses: true });

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("計算エンジン：準備完了")).toBeVisible();
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 1列");
  // 入力もできる（計算エンジンが動いている）
  const grid = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await page.mouse.click(grid.x + 48 + 60, grid.y + HEADER_HEIGHT + 14);
  await page.keyboard.type("1.5");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("save-status")).toHaveText("保存していない変更があります");
  await context.setOffline(false);
});
