import { createServer, type Server } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { SMALL_CSV, cellText, chooseFileToOpen, waitForGridDrawn, withoutFilePickers } from "./helpers";

// 社内のサーバーの途中のパス（https://intra.example.co.jp/tools/inoshika/ のような所）に、ビルドしたファイル（dist/）を
// そのまま置いたときに動くことを確かめる。ほかのテストと同じ dist/ を、ここで作る小さな静的ファイルのサーバーで配る
// （置き方の手順書に書く MIME の設定と同じものを返す）

const BASE = "/tools/inoshika/";

/** 拡張子ごとの MIME（置き方の手順書の表と同じ） */
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".ishk": "application/octet-stream",
};

let server: Server;
let origin = "";
/** サーバーに届いたパス */
const served: string[] = [];

test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url!, "http://x").pathname);
    served.push(path);
    if (!path.startsWith(BASE)) {
      res.writeHead(404).end();
      return;
    }
    let file = normalize(join("dist", path.slice(BASE.length)));
    if (!file.startsWith("dist")) {
      res.writeHead(404).end();
      return;
    }
    try {
      if ((await stat(file)).isDirectory()) file = join(file, "index.html");
      const body = await readFile(file);
      res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "application/octet-stream" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
  const address = server.address();
  origin = `http://localhost:${typeof address === "object" && address ? address.port : 0}`;
});

test.afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

async function openAt(page: Page) {
  await withoutFilePickers(page);
  await page.goto(`${origin}${BASE}?debug`);
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await waitForGridDrawn(page);
}

test("途中のパスに置いても、CSV を開き、フォント・アイコン・ライセンスの一覧がその場所から届く", async ({ page, request }) => {
  served.length = 0;
  await openAt(page);
  await chooseFileToOpen(page, SMALL_CSV);
  await expect(page.getByTestId("book-name")).toHaveText("sales-small");
  await expect.poll(() => cellText(page, 0, 1)).toBe("東京");

  // 表の値のフォント（Noto Sans Mono）とアイコンが届く
  await expect.poll(() => page.evaluate(() => document.fonts.check('13px "Noto Sans Mono"'))).toBe(true);
  expect(await page.locator("img.app-icon").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);

  // ヘルプの「INOSHIKA について」のライセンスの一覧は、同じ場所に一緒に載っているもの
  // （紹介ページへのリンクは、公開の場所（GitHub Pages）の絶対アドレスのまま）
  await page.getByRole("tab", { name: "ヘルプ" }).click();
  await page.getByRole("banner").getByRole("toolbar", { name: "メニュー" }).getByRole("button", { name: "INOSHIKA について" }).click();
  const about = page.getByRole("dialog", { name: "INOSHIKA について" });
  const licenses = new URL((await about.locator('a[href*="licenses.txt"]').getAttribute("href"))!, page.url()).href;
  expect(licenses).toBe(`${origin}${BASE}licenses.txt`);
  expect((await request.get(licenses)).ok()).toBe(true);

  // Service Worker はこの場所を受け持つ
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.scope)).toBe(`${origin}${BASE}`);
  // 置いた場所の外は読みにいかない
  expect(served.filter((path) => !path.startsWith(BASE))).toEqual([]);
});

test("途中のパスに置いても、一度開けばネットにつながっていなくても開いて使える", async ({ page, context }) => {
  await openAt(page);
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const name = (await caches.keys()).find((k) => k.startsWith("inoshika-"));
        const keys = name ? (await (await caches.open(name)).keys()).map((k) => new URL(k.url).pathname) : [];
        return !!navigator.serviceWorker.controller && keys.some((k) => /\/assets\/worker-.*\.js$/.test(k)) && keys.some((k) => k.endsWith(".woff2"));
      }),
    )
    .toBe(true);

  await context.setOffline(true);
  await openAt(page);
  await chooseFileToOpen(page, SMALL_CSV);
  await expect.poll(() => cellText(page, 0, 1)).toBe("東京");
  await context.setOffline(false);
});
