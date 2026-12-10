// 紹介ページに載せる30秒ほどの紹介動画（日本語の画面と英語の画面）。npm run docs:video で撮り直す。
// 100万行の CSV を開く → スクロール → 並べ替え → 数値の列に文字を入れようとして止まる → 計算列、の順に見せ、字幕を重ねる。
// 録画は Playwright の動画で、マウスの指先は映らないので、ページの上に丸い印を重ねて動きを見せる。
// 撮れた動画は test-results/video/ に置き、scripts/video.ts が頭の待ち時間を切って ../docs/images/intro-ja.mp4・intro-en.mp4 にする
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { openApp } from "../e2e/helpers";
import { ja } from "../../src/shared/i18n/ja";
import en from "../../src/shared/i18n/en";

const FILE = "../samples/large/売上_100万行.csv";
const OUT = "test-results/video";

const CAPTIONS = {
  ja: {
    title: "どんなデータも、速く・見やすく・壊さずに。",
    open: "100万行 × 20列の CSV を開く",
    opened: (s: string) => `${s}秒で開けました`,
    scroll: "100万行でも、なめらかにスクロール",
    sort: "100万行の並べ替えも、待たずに",
    typed: "数値の列に文字は入らない。理由を示して止めます",
    formula: "数式は列の名前で書き、100万行をすぐ計算",
    end: "無料・インストール不要。ブラウザで開くだけ",
  },
  en: {
    title: "Any data — fast, clear and intact.",
    open: "Open a CSV with 1,000,000 rows × 20 columns",
    opened: (s: string) => `Opened in ${s} seconds`,
    scroll: "Smooth scrolling, even with a million rows",
    sort: "Sort a million rows without waiting",
    typed: "Text can’t get into a number column — you’re told why",
    formula: "Formulas use column names — a million rows at once",
    end: "Free. Nothing to install — just open it in your browser",
  },
} as const;

/** 字幕とマウスの印を、ページの上に重ねる（アプリの外の飾り。style は CSSOM で付けるので CSP に触れない） */
async function addOverlay(page: Page) {
  await page.addInitScript(() => {
    const ready = () => {
      const cursor = document.createElement("div");
      Object.assign(cursor.style, {
        position: "fixed", left: "0", top: "0", width: "22px", height: "22px", margin: "-11px 0 0 -11px", borderRadius: "50%",
        background: "rgba(220, 38, 38, 0.35)", border: "2px solid rgba(220, 38, 38, 0.9)", zIndex: "2147483647", pointerEvents: "none",
        transition: "transform 0.12s", display: "none",
      });
      const caption = document.createElement("div");
      Object.assign(caption.style, {
        position: "fixed", left: "50%", bottom: "56px", transform: "translateX(-50%)", width: "max-content", maxWidth: "1180px", padding: "14px 28px", borderRadius: "12px",
        background: "rgba(17, 24, 39, 0.88)", color: "#fff", font: "600 30px/1.4 system-ui, -apple-system, 'Hiragino Sans', sans-serif",
        textAlign: "center", zIndex: "2147483646", pointerEvents: "none", opacity: "0", transition: "opacity 0.3s", whiteSpace: "pre-line",
      });
      document.body.append(cursor, caption);
      addEventListener("mousemove", (e) => {
        cursor.style.display = "block";
        cursor.style.left = `${e.clientX}px`;
        cursor.style.top = `${e.clientY}px`;
      }, true);
      addEventListener("mousedown", () => (cursor.style.transform = "scale(0.7)"), true);
      addEventListener("mouseup", () => (cursor.style.transform = ""), true);
      (window as unknown as { __caption: (text: string, big?: boolean) => void }).__caption = (text, big = false) => {
        caption.style.opacity = text === "" ? "0" : "1";
        if (text === "") return;
        caption.textContent = text;
        caption.style.fontSize = big ? "40px" : "30px";
        caption.style.bottom = big ? "300px" : "56px";
      };
    };
    if (document.readyState === "loading") addEventListener("DOMContentLoaded", ready);
    else ready();
  });
}

const caption = (page: Page, text: string, big = false) =>
  page.evaluate(([t, b]) => (window as unknown as { __caption: (text: string, big?: boolean) => void }).__caption(t as string, b as boolean), [text, big] as const);

/** 印をなめらかに動かす（Playwright のマウスは今の位置から steps 回に分けて動く） */
const moveTo = (page: Page, x: number, y: number) => page.mouse.move(x, y, { steps: 25 });

test.skip(!existsSync(FILE), "100万行の CSV がない（npm run bench で作る）");

test("紹介動画", async ({ page }, info) => {
  const lang = info.project.name as "ja" | "en";
  const t = lang === "ja" ? ja : en;
  const c = CAPTIONS[lang];
  const pause = (ms: number) => page.waitForTimeout(ms);
  const started = Date.now();

  await addOverlay(page);
  await openApp(page);
  const grid = page.locator('[role="grid"]');
  await expect(grid).toBeVisible();
  await page.mouse.move(640, 400);
  await pause(300);
  // ここから使う（頭の読み込みの時間は切る）
  const begin = (Date.now() - started) / 1000;

  // 題名
  await caption(page, `INOSHIKA\n${c.title}`, true);
  await pause(2600);
  await caption(page, "");

  // 100万行の CSV を開く（ファイルを選ぶ窓は映らないので、「開く」へ印を動かしてから選んだことにする）
  await caption(page, c.open);
  await page.getByRole("tab", { name: t.ribbon.tabs.file }).click();
  const openButton = page.getByRole("banner").getByRole("button", { name: t.commands.open, exact: true }).first();
  const ob = (await openButton.boundingBox())!;
  await moveTo(page, ob.x + ob.width / 2, ob.y + ob.height / 2);
  await pause(400);
  const t0 = Date.now();
  await page.getByTestId("open-file-input").setInputFiles(FILE);
  await expect(page.getByTestId("table-size")).toContainText("1,000,000", { timeout: 60_000 });
  const seconds = ((Date.now() - t0) / 1000).toFixed(1);
  await expect.poll(() => page.evaluate(() => window.__inoshika?.lastFrame?.missingCells)).toBe(0);
  await caption(page, c.opened(seconds));
  await pause(1800);

  // スクロール
  await caption(page, c.scroll);
  const box = (await grid.boundingBox())!;
  await moveTo(page, box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 60; i++) {
    await page.mouse.wheel(0, 900);
    await pause(30);
  }
  await page.keyboard.press("ControlOrMeta+ArrowDown");
  await pause(1500);
  await page.keyboard.press("ControlOrMeta+ArrowUp");
  await pause(400);

  // 並べ替え：金額（10列目）が見えるまで横にスクロールし、見出しの ▲▼ を押す
  await caption(page, c.sort);
  const amount = 9;
  const visible = () => page.evaluate(([col, w]) => {
    const b = window.__inoshika!.grid!.cellBox(0, col as number);
    return b !== null && b.x + b.width <= (w as number) - 40;
  }, [amount, box.width] as const);
  for (let i = 0; i < 40 && !(await visible()); i++) {
    await page.mouse.wheel(60, 0);
    await pause(25);
  }
  await pause(300);
  const header = (await page.evaluate((col) => window.__inoshika!.grid!.cellBox(0, col), amount))!;
  await moveTo(page, box.x + header.x + header.width / 2, box.y + 20);
  await pause(300);
  const sort = (await page.evaluate((col) => window.__inoshika!.grid!.sortButtonBox(col), amount))!;
  await moveTo(page, box.x + sort.x + sort.width / 2, box.y + sort.y + sort.height / 2);
  // 1回目で昇順、2回目で降順（大きい金額を上に）
  for (const want of ["asc", "desc"]) {
    await page.mouse.down();
    await page.mouse.up();
    await expect.poll(() => page.evaluate((col) => window.__inoshika!.grid!.sortButtonState(col), amount)).toBe(want);
    await pause(500);
  }
  await expect.poll(() => page.evaluate(() => window.__inoshika?.lastFrame?.missingCells)).toBe(0);
  await pause(1800);

  // 数値の列（金額）に文字を入れようとする
  await caption(page, c.typed);
  const cell = (await page.evaluate((col) => window.__inoshika!.grid!.cellBox(1, col), amount))!;
  await moveTo(page, box.x + cell.x + cell.width / 2, box.y + cell.y + cell.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.type(lang === "ja" ? "千円" : "1k yen", { delay: 120 });
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toBeVisible();
  await pause(2600);
  await page.keyboard.press("Escape");
  await pause(300);

  // 計算列：一番右の列を選び、その右に足して [単価] * [数量] と書く
  await caption(page, c.formula);
  await page.evaluate(() => window.__inoshika!.grid!.select({ anchor: { row: 0, col: 19 }, focus: { row: 0, col: 19 } }));
  await page.getByRole("tab", { name: t.ribbon.tabs.insert }).click();
  const add = page.getByRole("banner").getByRole("button", { name: t.commands.addFormulaColumn, exact: true }).first();
  const ab = (await add.boundingBox())!;
  await moveTo(page, ab.x + ab.width / 2, ab.y + ab.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  const input = page.getByRole("textbox", { name: t.columnPanel.formula });
  await input.fill("");
  const ib = (await input.boundingBox())!;
  await moveTo(page, ib.x + 40, ib.y + ib.height / 2);
  await input.pressSequentially("[単価] * [数量]", { delay: 110 });
  await pause(500);
  await input.press("ControlOrMeta+Enter");
  await page.evaluate(() => window.__inoshika!.grid!.scrollTo(100000, 0));
  await expect.poll(() => page.evaluate(() => window.__inoshika!.grid!.cellText(0, 20))).not.toBe("");
  await expect.poll(() => page.evaluate(() => window.__inoshika?.lastFrame?.missingCells)).toBe(0);
  await pause(2600);

  // 終わり
  await caption(page, `INOSHIKA\n${c.end}\ntomy5.github.io/inoshika`, true);
  await pause(3200);

  const end = (Date.now() - started) / 1000;
  const video = page.video()!;
  await page.close();
  mkdirSync(OUT, { recursive: true });
  await video.saveAs(`${OUT}/intro-${lang}.webm`);
  writeFileSync(`${OUT}/intro-${lang}.json`, JSON.stringify({ begin, end }));
});
