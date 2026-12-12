import { expect, test } from "@playwright/test";
import { HEADER_HEIGHT } from "./helpers";

test("アプリとしてインストールできる情報（manifest）とアイコンがある", async ({ page, request }) => {
  await page.goto("/");
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  // 置く場所のパスによらず動くよう、相対パス
  expect(href).toBe("./manifest.webmanifest");
  const manifest = (await (await request.get(href!)).json()) as { name: string; display: string; start_url: string; icons: { src: string; sizes: string }[] };
  expect(manifest).toMatchObject({ name: "Frogel", display: "standalone", start_url: "./" });
  expect(manifest.icons.map((i) => i.sizes)).toEqual(["192x192", "512x512", "any"]);
  for (const icon of manifest.icons) expect((await request.get(`/${icon.src}`)).ok()).toBe(true);
});

test("一度開けば、ネットにつながっていなくても開いて使える", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  // Service Worker が動き出し、画面と計算エンジンのファイルを取り置くまで待つ
  await expect
    .poll(() =>
      page.evaluate(async () => {
        // 取り置きの名前は「frogel-（ビルドの版）」
        const name = (await caches.keys()).find((k) => k.startsWith("frogel-"));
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
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 1列");
  // 入力もできる（計算エンジンが動いている）
  const grid = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await page.mouse.click(grid.x + 48 + 60, grid.y + HEADER_HEIGHT + 14);
  await page.keyboard.type("1.5");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("save-status")).toHaveText("保存していない変更があります");
  await context.setOffline(false);
});

test("紹介ページ（about/・英語版 about/en/）とハンドブック（docs/）を一緒に載せる。開いても、オフライン用のアプリの画面は置き換わらない", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  // 紹介ページの訪問数を数えるスクリプト（GoatCounter）は、テストでは読まない
  await page.route("https://gc.zgo.at/**", (route) => route.abort());
  await page.goto("/about/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("どんなデータも");
  // 写真とアイコンが届く
  for (const img of await page.locator("img").all()) {
    const src = await img.evaluate((el: HTMLImageElement) => el.src);
    expect((await request.get(src)).ok(), src).toBe(true);
  }
  // アプリとサンプルへのリンクは公開した場所の URL（ファイルのまま開いても、手元のパスに飛ばない）。
  // 同じ中身がこのビルドの中にもあることを確かめる
  const PUBLIC = "https://tomy5.github.io/frogel/";
  await expect(page.getByRole("link", { name: "アプリを開く" }).first()).toHaveAttribute("href", PUBLIC);
  for (const link of await page.locator(".downloads a").all()) {
    const href = (await link.getAttribute("href"))!;
    expect(href.startsWith(`${PUBLIC}samples/`), href).toBe(true);
    const local = `/${href.slice(PUBLIC.length)}`;
    expect((await request.get(local)).ok(), local).toBe(true);
  }
  // ハンドブックも docs/ に載る
  // 左の目次の上のリンクで3つのページを行き来でき、どれも見た目（handbook.css）と写真が届く
  await page.goto("/docs/");
  for (const [name, id] of [["ハンドブック（使い方）", "performance"], ["設計思想と決めたこと", "decisions-policy"], ["企業で使うとき", "intranet"]] as const) {
    await page.locator(".pages").getByRole("link", { name }).click();
    await expect(page.locator(".pages [aria-current]")).toHaveText(name);
    await expect(page.locator(`#${id}`)).toBeVisible();
    await expect(page.locator(".layout")).toHaveCSS("display", "grid");
    const favicon = await page.locator('link[rel="icon"]').evaluate((el: HTMLLinkElement) => el.href);
    expect((await request.get(favicon)).ok(), favicon).toBe(true);
    for (const img of await page.locator("img").all()) {
      const src = await img.evaluate((el: HTMLImageElement) => el.src);
      expect((await request.get(src)).ok(), src).toBe(true);
    }
  }
  // 前の URL で来ても、案内から移した先へ進める
  for (const [from, to] of [["enterprise", "enterprise.html"], ["screens-intranet", "enterprise.html#intranet"], ["decisions", "philosophy.html"], ["decisions-data", "philosophy.html#decisions-data"]] as const) {
    await page.goto(`/docs/#${from}`);
    const heading = page.locator(`#${from}`);
    const link = from === "decisions-data" ? heading.locator("a") : heading.locator("xpath=following-sibling::p[1]//a");
    await expect(link).toHaveAttribute("href", to);
  }
  await page.goto("/about/");

  // 英語版と行き来できる
  await page.getByRole("link", { name: "English" }).first().click();
  await expect(page).toHaveURL(/\/about\/en\/index\.html$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Any data");

  // 取り置いたアプリの画面は、アプリのまま（紹介ページで上書きしていない）
  const cached = await page.evaluate(async () => {
    const name = (await caches.keys()).find((k) => k.startsWith("frogel-"));
    const cache = await caches.open(name!);
    const keys = (await cache.keys()).map((k) => new URL(k.url).pathname);
    const top = await cache.match("/", { ignoreVary: true });
    return { keys, top: top ? await top.text() : "" };
  });
  expect(cached.keys.some((k) => ["/about/", "/docs/", "/images/", "/videos/", "/samples/"].some((dir) => k.startsWith(dir)))).toBe(false);
  expect(cached.top).not.toContain("どんなデータも");
  expect(cached.top).toContain("<title>Frogel</title>");
});
