import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

// フェーズ1の完了条件：100万行を3秒で表示、スクロール60fps
const FILE = "bench/data/sales-1m.csv";
const LOAD_TARGET_SECONDS = 3;
const FPS_TARGET = 60;

type ScrollResult = {
  frames: number;
  fps: number;
  p95FrameMs: number;
  maxFrameMs: number;
  /** 値の届いていないセルを描いたフレームの割合 */
  blankFrameRatio: number;
  maxDrawMs: number;
};

/** 毎フレーム deltaY だけホイールを回し、durationMs のあいだのフレームの間隔を測る */
async function measureScroll(page: Page, deltaY: number, durationMs: number): Promise<ScrollResult> {
  return page.evaluate(
    ({ deltaY, durationMs }) =>
      new Promise<ScrollResult>((resolve) => {
        const debug = window.__sheetless!;
        const canvas = debug.grid!.canvas;
        const rect = canvas.getBoundingClientRect();
        const times: number[] = [];
        let blank = 0;
        let maxDraw = 0;
        const start = performance.now();
        const tick = (now: number) => {
          times.push(now);
          const frame = debug.lastFrame;
          if (frame) {
            if (frame.missingCells > 0) blank++;
            maxDraw = Math.max(maxDraw, frame.drawMs);
          }
          if (now - start >= durationMs) {
            const gaps = times.slice(1).map((t, i) => t - times[i]!).sort((a, b) => a - b);
            const elapsed = times.at(-1)! - times[0]!;
            resolve({
              frames: gaps.length,
              fps: (gaps.length / elapsed) * 1000,
              p95FrameMs: gaps[Math.floor(gaps.length * 0.95)]!,
              maxFrameMs: gaps.at(-1)!,
              blankFrameRatio: blank / times.length,
              maxDrawMs: maxDraw,
            });
            return;
          }
          canvas.dispatchEvent(
            new WheelEvent("wheel", {
              deltaY,
              clientX: rect.left + rect.width / 2,
              clientY: rect.top + rect.height / 2,
              bubbles: true,
              cancelable: true,
            }),
          );
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    { deltaY, durationMs },
  );
}

/** 離れた位置へ飛んだとき（スクロールバーのドラッグなど）に、値がそろうまでの時間 */
async function measureJumps(page: Page, count: number): Promise<{ avgMs: number; maxMs: number }> {
  return page.evaluate(async (count) => {
    const debug = window.__sheetless!;
    const grid = debug.grid as unknown as { scrollTo(x: number, y: number): void };
    const waits: number[] = [];
    let seed = 7;
    for (let i = 0; i < count; i++) {
      seed = (seed * 48271) % 2147483647;
      const y = (seed / 2147483647) * 28_000_000;
      const start = performance.now();
      grid.scrollTo(0, y);
      await new Promise<void>((resolve) => {
        const check = () => {
          const frame = debug.lastFrame;
          if (frame && frame.missingCells === 0 && performance.now() > start) resolve();
          else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      });
      waits.push(performance.now() - start);
    }
    return { avgMs: waits.reduce((a, b) => a + b, 0) / waits.length, maxMs: Math.max(...waits) };
  }, count);
}

test("100万行×20列の読み込みとスクロール", async ({ page, browserName }, testInfo) => {
  const sizeMb = statSync(FILE).size / 1024 / 1024;
  await page.goto("/?debug");
  await expect(page.getByText("計算エンジン：準備完了")).toBeVisible();

  await page.getByTestId("csv-input").setInputFiles(FILE);
  const loadTime = page.getByTestId("load-time");
  await expect(loadTime).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId("table-size")).toHaveText("1,000,000行 × 20列");
  const loadSeconds = Number(await loadTime.getAttribute("data-seconds"));

  const normal = await measureScroll(page, 120, 3000); // ホイールを普通に回す（毎秒約250行）
  const fast = await measureScroll(page, 2000, 3000); // 大きく速く回す（毎秒約4,300行）
  const jumps = await measureJumps(page, 20);

  const results = {
    measuredAt: new Date().toISOString(),
    browser: browserName,
    headless: testInfo.project.use.headless !== false,
    file: { path: FILE, sizeMb: Number(sizeMb.toFixed(1)) },
    loadSeconds,
    scrollNormal: normal,
    scrollFast: fast,
    jumps,
  };
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/perf-results.json", JSON.stringify(results, null, 2));
  process.stdout.write(`\n性能計測の結果\n${JSON.stringify(results, null, 2)}\n`);

  expect.soft(loadSeconds, "読み込みから表示まで（秒）").toBeLessThan(LOAD_TARGET_SECONDS);
  // rAF の間隔の誤差を見込み、平均 58fps 以上を 60fps 相当とみなす
  expect.soft(normal.fps, "普通のスクロールの fps").toBeGreaterThanOrEqual(FPS_TARGET - 2);
  expect.soft(fast.fps, "速いスクロールの fps").toBeGreaterThanOrEqual(FPS_TARGET - 2);
});
