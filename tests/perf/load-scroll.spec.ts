import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

// フェーズ1の完了条件：100万行を3秒で表示、スクロール60fps
// フェーズ2の完了条件：1セルの編集から再描画まで50ms、起動時の100万行の復元1秒
const FILE = "bench/data/sales-1m.csv";
const LOAD_TARGET_SECONDS = 3;
const FPS_TARGET = 60;
const EDIT_TARGET_MS = 50;
const RESTORE_TARGET_SECONDS = 1;
/** 編集を測る列（9列目「数量」、数値） */
const EDIT_COLUMN = 8;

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

/** 入力を確定（Enter）してから、そのセルの新しい値が描かれるまでの時間 */
async function measureEdits(page: Page, col: number, count: number): Promise<{ avgMs: number; maxMs: number }> {
  const waits: number[] = [];
  for (let i = 0; i < count; i++) {
    const row = 1000 + i * 37_123;
    const value = String(10_000 + i);
    await page.evaluate(([r, c]) => window.__sheetless!.grid!.select({ anchor: { row: r!, col: c! }, focus: { row: r!, col: c! } }), [row, col]);
    await page.evaluate(() => window.__sheetless!.grid!.focus());
    await page.keyboard.type(value);
    const ms = await page.evaluate(
      ([r, c, v]) =>
        new Promise<number>((resolve) => {
          const debug = window.__sheetless!;
          const editor = document.querySelector<HTMLTextAreaElement>("[data-testid=cell-editor]")!;
          const before = debug.frames ?? 0;
          const start = performance.now();
          editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
          const check = () => {
            const text = debug.grid!.cellText(r as number, c as number);
            if (text !== undefined && text.replaceAll(",", "") === v && (debug.frames ?? 0) > before) resolve(performance.now() - start);
            else requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        }),
      [row, col, value] as const,
    );
    waits.push(ms);
  }
  return { avgMs: waits.reduce((a, b) => a + b, 0) / waits.length, maxMs: Math.max(...waits) };
}

test("100万行×20列の読み込みとスクロール、編集・保存・復元", async ({ page, browserName }, testInfo) => {
  const sizeMb = statSync(FILE).size / 1024 / 1024;
  await page.goto("/?debug");
  await expect(page.getByText("計算エンジン：準備完了")).toBeVisible();

  // 型の確認（先頭1000行から推定）
  const previewStarted = Date.now();
  await page.getByTestId("csv-input").setInputFiles(FILE);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "読み込む" })).toBeVisible({ timeout: 60_000 });
  const previewSeconds = (Date.now() - previewStarted) / 1000;
  await dialog.getByRole("button", { name: "読み込む" }).click();

  const loadTime = page.getByTestId("load-time");
  await expect(loadTime).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId("table-size")).toHaveText("1,000,000行 × 20列");
  const loadSeconds = Number(await loadTime.getAttribute("data-seconds"));

  // 読み込んだ直後の保存（全体を書く）。名前を入れて「保存」を押してから測る
  await page.getByRole("banner").getByRole("button", { name: "保存", exact: true }).click();
  const saveDialog = page.getByRole("dialog", { name: "ブックを保存" });
  await saveDialog.getByRole("textbox", { name: "ブックの名前" }).fill("100万行");
  const saveStarted = Date.now();
  await saveDialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "saved", { timeout: 120_000 });
  const firstSaveSeconds = (Date.now() - saveStarted) / 1000;

  const normal = await measureScroll(page, 120, 3000); // ホイールを普通に回す（毎秒約250行）
  const fast = await measureScroll(page, 2000, 3000); // 大きく速く回す（毎秒約4,300行）
  // 一番縮小したとき（見えるセルが4倍になり、描く量が一番多い）
  await page.getByRole("slider", { name: "表示倍率" }).fill("50");
  const zoomedOut = await measureScroll(page, 2000, 3000);
  await page.getByTestId("zoom-value").click();
  await expect(page.getByTestId("zoom-value")).toHaveText("100%");
  const jumps = await measureJumps(page, 20);

  // 1セルの編集（数値の列）→ 再描画
  const edits = await measureEdits(page, EDIT_COLUMN, 20);
  await page.getByRole("banner").getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "saved", { timeout: 60_000 });

  // 開き直す（いつも新しいブックの空の表が出る）。そのあと「開く」から保存したブックを開いて描けるまで
  const reloadStarted = Date.now();
  await page.reload();
  await expect(page.getByText("計算エンジン：準備完了")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("textbox", { name: "テーブル名" })).toHaveValue(/^テーブル\d+$/);
  const reloadToBlankSeconds = (Date.now() - reloadStarted) / 1000;
  await page.getByRole("button", { name: "開く", exact: true }).click();
  const switchStarted = Date.now();
  await page.getByRole("dialog", { name: "ブックを開く" }).getByRole("button", { name: /^100万行/ }).click();
  const restoreTime = page.getByTestId("restore-time");
  await expect(restoreTime).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("table-size")).toHaveText(/^1,000,000行/);
  // 前の表（空の表）の描画を数えないよう、先頭のセルの値が届くのを待つ
  await expect
    .poll(() => page.evaluate(() => window.__sheetless?.grid?.cellText(0, 0) ?? null), { timeout: 60_000 })
    .not.toBeNull();
  await expect.poll(() => page.evaluate(() => window.__sheetless?.lastFrame?.missingCells), { timeout: 60_000 }).toBe(0);
  const switchToDrawnSeconds = (Date.now() - switchStarted) / 1000;
  const reloadToDrawnSeconds = (Date.now() - reloadStarted) / 1000;
  const restoreSeconds = Number(await restoreTime.getAttribute("data-seconds"));

  // 専用ファイル（.sheetless）に保存し（ダウンロードが始まるまで）、そのファイルを新しいブックとして開いて描けるまで
  const fileSaveStarted = Date.now();
  const downloading = page.waitForEvent("download", { timeout: 120_000 });
  await page.getByRole("button", { name: "ファイルに保存" }).click();
  const download = await downloading;
  const fileSaveSeconds = (Date.now() - fileSaveStarted) / 1000;
  // ダウンロードの置き場のファイル名には拡張子がないので、名前を付けて置き直す
  const savedFile = "test-results/100万行.sheetless";
  await download.saveAs(savedFile);
  const fileSizeMb = statSync(savedFile).size / 1024 / 1024;
  await page.getByRole("button", { name: "開く", exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("dialog", { name: "ブックを開く" }).getByRole("button", { name: "ファイルから開く…" }).click();
  const fileOpenStarted = Date.now();
  await (await chooser).setFiles(savedFile);
  // 開いているブックも「100万行」なので、ブラウザにまだ保存していない新しいブックになったことで見分ける
  await expect(page.getByTestId("save-status")).toHaveText("まだ保存していません", { timeout: 60_000 });
  await expect(page.getByTestId("table-size")).toHaveText(/^1,000,000行/);
  await expect
    .poll(() => page.evaluate(() => window.__sheetless?.grid?.cellText(0, 0) ?? null), { timeout: 60_000 })
    .not.toBeNull();
  await expect.poll(() => page.evaluate(() => window.__sheetless?.lastFrame?.missingCells), { timeout: 60_000 }).toBe(0);
  const fileOpenSeconds = (Date.now() - fileOpenStarted) / 1000;

  const results = {
    measuredAt: new Date().toISOString(),
    browser: browserName,
    headless: testInfo.project.use.headless !== false,
    file: { path: FILE, sizeMb: Number(sizeMb.toFixed(1)) },
    previewSeconds,
    loadSeconds,
    firstSaveSeconds,
    scrollNormal: normal,
    scrollFast: fast,
    /** 50% に縮小して速く回す */
    scrollZoomedOut: zoomedOut,
    jumps,
    edits,
    restoreSeconds,
    /** 開き直してから空の表が出るまで */
    reloadToBlankSeconds,
    /** 「開く」の一覧で 100万行のブックを押してから描けるまで（復元を含む） */
    switchToDrawnSeconds,
    /** 開き直してから、100万行のブックを開いて描けるまで（押す操作を含む） */
    reloadToDrawnSeconds,
    /** 「ファイルに保存」を押してから、ダウンロードが始まるまで */
    fileSaveSeconds,
    fileSizeMb: Number(fileSizeMb.toFixed(1)),
    /** 保存したファイルを選んでから、描けるまで */
    fileOpenSeconds,
  };
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/perf-results.json", JSON.stringify(results, null, 2));
  process.stdout.write(`\n性能計測の結果\n${JSON.stringify(results, null, 2)}\n`);

  expect.soft(loadSeconds, "読み込みから表示まで（秒）").toBeLessThan(LOAD_TARGET_SECONDS);
  // rAF の間隔の誤差を見込み、平均 58fps 以上を 60fps 相当とみなす
  expect.soft(normal.fps, "普通のスクロールの fps").toBeGreaterThanOrEqual(FPS_TARGET - 2);
  expect.soft(fast.fps, "速いスクロールの fps").toBeGreaterThanOrEqual(FPS_TARGET - 2);
  expect.soft(zoomedOut.fps, "50%に縮小したときの速いスクロールの fps").toBeGreaterThanOrEqual(FPS_TARGET - 2);
  expect.soft(edits.maxMs, "1セルの編集から再描画まで（ミリ秒、最大）").toBeLessThan(EDIT_TARGET_MS);
  expect.soft(restoreSeconds, "起動時の復元（秒）").toBeLessThan(RESTORE_TARGET_SECONDS);
});
