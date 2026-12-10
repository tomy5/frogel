// public/icon.svg から、PNG のアイコン（PWA の 192・512px、iPhone のホーム画面の 180px）を作る。
// public/file-icon.svg（.frogel のファイルのアイコン。manifest の file_handlers の icons）からは 256・512px を作る。
// アイコンの絵を変えたら npm run icons で作り直す。描くのは Playwright の Chromium（ブラウザと同じ描き方にするため）
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const svg = readFileSync("public/icon.svg", "utf8");
// iPhone は角を自分で丸めるので、角を丸めず、縁も付けない四角にする
const square = svg.replace(/<rect id="bg"[^>]*\/>/, '<rect id="bg" width="128" height="128" fill="#F4ECD8"/>');

const fileIcon = readFileSync("public/file-icon.svg", "utf8");

const targets: { file: string; size: number; source: string }[] = [
  { file: "public/icon-192.png", size: 192, source: svg },
  { file: "public/icon-512.png", size: 512, source: svg },
  { file: "public/apple-touch-icon.png", size: 180, source: square },
  { file: "public/file-icon-256.png", size: 256, source: fileIcon },
  { file: "public/file-icon-512.png", size: 512, source: fileIcon },
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const { file, size, source } of targets) {
  await page.setViewportSize({ width: size, height: size });
  const sized = source.replace("<svg ", `<svg width="${size}" height="${size}" `);
  await page.setContent(`<html><body style="margin:0;background:transparent">${sized}</body></html>`);
  writeFileSync(file, await page.locator("svg").screenshot({ omitBackground: true }));
  process.stdout.write(`${file}（${size}px）\n`);
}
await browser.close();
