import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { activeTable, downloadAs, ribbonButton, withoutFilePickers } from "../e2e/helpers";

// フェーズ1の完了条件：100万行を3秒で表示、スクロール60fps
// フェーズ2の完了条件：1セルの編集から再描画まで50ms、起動時の100万行の復元1秒
const FILE = "../samples/large/売上_100万行.csv";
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

/** 毎フレーム deltaY（横なら deltaX）だけホイールを回し、durationMs のあいだのフレームの間隔を測る */
async function measureScroll(page: Page, deltaY: number, durationMs: number, deltaX = 0): Promise<ScrollResult> {
  return page.evaluate(
    ({ deltaY, durationMs, deltaX }) =>
      new Promise<ScrollResult>((resolve) => {
        const debug = window.__inoshika!;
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
              deltaX,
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
    { deltaY, durationMs, deltaX },
  );
}

/** 離れた位置へ飛んだとき（スクロールバーのドラッグなど）に、値がそろうまでの時間 */
async function measureJumps(page: Page, count: number): Promise<{ avgMs: number; maxMs: number }> {
  return page.evaluate(async (count) => {
    const debug = window.__inoshika!;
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
    await page.evaluate(([r, c]) => window.__inoshika!.grid!.select({ anchor: { row: r!, col: c! }, focus: { row: r!, col: c! } }), [row, col]);
    await page.evaluate(() => window.__inoshika!.grid!.focus());
    await page.keyboard.type(value);
    const ms = await page.evaluate(
      ([r, c, v]) =>
        new Promise<number>((resolve) => {
          const debug = window.__inoshika!;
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

/**
 * ページの中で、毎フレーム「100万行の表に切り替わり、先頭のセルの値が届き、見えている範囲がすべて描けた」かを確かめ、
 * 確かめ始めてからの時間（ミリ秒）を返す。expect.poll は確かめる間隔が広がっていくので、時間を測るのには使わない。
 * start を呼んでから、切り替えの操作をする
 */
/** check が null なら保存の状態は確かめない */
function watchDrawn(page: Page, check: string | null) {
  const ready = page.evaluate((check) => {
    (window as unknown as { __drawn?: Promise<number> }).__drawn = new Promise<number>((resolve) => {
      const started = performance.now();
      let switched = false;
      const tick = () => {
        const debug = window.__inoshika;
        const size = document.querySelector("[data-testid=table-size]")?.textContent ?? "";
        const status = document.querySelector("[data-testid=save-status]")?.textContent ?? "";
        // 前の表の描画を数えないよう、切り替わったこと（表の大きさと、確かめる文言）を先に見る
        if (!switched && /^1,000,000行/.test(size) && (check === null || status === check)) switched = true;
        if (switched && debug?.grid?.cellText(0, 0) != null && debug.lastFrame?.missingCells === 0) resolve(performance.now() - started);
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }, check);
  return {
    started: ready,
    drawnMs: () => page.evaluate(() => (window as unknown as { __drawn: Promise<number> }).__drawn),
  };
}

test("100万行×20列の読み込みとスクロール、編集・保存・復元", async ({ page, browserName }, testInfo) => {
  const sizeMb = statSync(FILE).size / 1024 / 1024;
  // ブラウザの中への保存と復元を測るので、手元のファイルに保存できないブラウザと同じにする
  await withoutFilePickers(page);
  await page.goto("/?debug");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();

  // 「開く」で CSV を選ぶ（型は先頭の行から推測し、確かめる画面は出さない）。選んでから表が描けるまでを測る
  await page.getByTestId("open-file-input").setInputFiles(FILE);

  const loadTime = page.getByTestId("load-time");
  await expect(loadTime).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId("table-size")).toHaveText("1,000,000行 × 20列");
  const loadSeconds = Number(await loadTime.getAttribute("data-seconds"));

  // 読み込んだ直後の保存（全体を書く）。名前を入れて「保存」を押してから測る
  await (await ribbonButton(page, "保存")).click();
  const saveDialog = page.getByRole("dialog", { name: "ブックを保存" });
  await saveDialog.getByRole("textbox", { name: "ブックの名前" }).fill("100万行");
  const saveStarted = Date.now();
  await saveDialog.getByRole("button", { name: "保存", exact: true }).click();
  // 開いた直後も data-status は saved（保存前なので何も出していない）なので、文言が「保存済み」になるのを待つ
  await expect(page.getByTestId("save-status")).toHaveText("保存済み", { timeout: 120_000 });
  const firstSaveSeconds = (Date.now() - saveStarted) / 1000;

  const normal = await measureScroll(page, 120, 3000); // ホイールを普通に回す（毎秒約250行）
  const fast = await measureScroll(page, 2000, 3000); // 大きく速く回す（毎秒約4,300行）
  // 一番縮小したとき（見えるセルが4倍になり、描く量が一番多い）
  await page.getByRole("slider", { name: "表示倍率" }).fill("50");
  const zoomedOut = await measureScroll(page, 2000, 3000);
  await page.getByTestId("zoom-value").click();
  await expect(page.getByTestId("zoom-value")).toHaveText("100%");
  const jumps = await measureJumps(page, 20);

  // 「同じ値を隠す」を支店・担当者の2列でオンにして、速く回す・飛ぶ（Worker で上の行と比べ、描くときに隠すかを判定する分が増える）
  const selectColumns = (from: number, to: number) =>
    page.evaluate(([a, b]) => window.__inoshika!.grid!.select({ anchor: { row: 0, col: a! }, focus: { row: 0, col: b! } }), [from, to]);
  const hideButton = await ribbonButton(page, "同じ値を隠す");
  await selectColumns(2, 3);
  await hideButton.click();
  await expect(hideButton).toHaveAttribute("aria-pressed", "true");
  const hiddenFast = await measureScroll(page, 2000, 3000);
  const hiddenJumps = await measureJumps(page, 20);
  await selectColumns(2, 3);
  await hideButton.click();
  await expect(hideButton).toHaveAttribute("aria-pressed", "false");

  // 行と列の縞模様をオンにし、一番縮小して速く回す（塗る四角が一番多い）
  const stripeButtons = [await ribbonButton(page, "行の縞"), await ribbonButton(page, "列の縞")];
  for (const b of stripeButtons) {
    await b.click();
    await expect(b).toHaveAttribute("aria-pressed", "true");
  }
  await page.getByRole("slider", { name: "表示倍率" }).fill("50");
  const stripedZoomedOut = await measureScroll(page, 2000, 3000);
  await page.getByTestId("zoom-value").click();
  await expect(page.getByTestId("zoom-value")).toHaveText("100%");
  for (const b of stripeButtons) {
    await b.click();
    await expect(b).toHaveAttribute("aria-pressed", "false");
  }

  // 行と列を入れ替えた表示で、100万件を横に回す（1件は 120px。普通に回す・速く回す・一番縮小して速く回す）
  const transposeButton = await ribbonButton(page, "行と列を入れ替え");
  await transposeButton.click();
  await expect.poll(() => page.evaluate(() => window.__inoshika!.grid!.isTransposed)).toBe(true);
  // 前の測定で下のほう（入れ替えると右端）までスクロールしているので、左端（1件目）から回す
  await page.evaluate(() => (window.__inoshika!.grid as unknown as { scrollTo(x: number, y: number): void }).scrollTo(0, 0));
  const transposedNormal = await measureScroll(page, 0, 3000, 120); // 毎秒約60件
  const scrollXOf = () => page.evaluate(() => (window.__inoshika!.grid as unknown as { scrollX: number }).scrollX);
  const beforeFast = await scrollXOf();
  const transposedFast = await measureScroll(page, 0, 3000, 2000); // 毎秒約1,000件
  // 横に動いたことを確かめる（入れ替えた表示では、横が元の行）
  expect(await scrollXOf()).toBeGreaterThan(beforeFast + 100_000);
  await page.getByRole("slider", { name: "表示倍率" }).fill("50");
  const transposedZoomedOut = await measureScroll(page, 0, 3000, 2000);
  await page.getByTestId("zoom-value").click();
  await expect(page.getByTestId("zoom-value")).toHaveText("100%");
  await transposeButton.click();
  await expect.poll(() => page.evaluate(() => window.__inoshika!.grid!.isTransposed)).toBe(false);

  // 1セルの編集（数値の列）→ 再描画
  const edits = await measureEdits(page, EDIT_COLUMN, 20);
  await (await ribbonButton(page, "保存")).click();
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "saved", { timeout: 60_000 });

  // 開き直す（いつも新しいブックの空の表が出る）。そのあと「開く」から保存したブックを開いて描けるまで
  const reloadStarted = Date.now();
  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached({ timeout: 60_000 });
  await expect(activeTable(page)).toHaveText(/^テーブル\d+$/);
  const reloadToBlankSeconds = (Date.now() - reloadStarted) / 1000;
  await (await ribbonButton(page, "開く")).click();
  const switchWatch = watchDrawn(page, null);
  await switchWatch.started;
  await page.getByRole("dialog", { name: "ブックを開く" }).getByRole("button", { name: /^100万行/ }).click();
  const restoreTime = page.getByTestId("restore-time");
  await expect(restoreTime).toBeVisible({ timeout: 60_000 });
  const switchToDrawnSeconds = (await switchWatch.drawnMs()) / 1000;
  const reloadToDrawnSeconds = (Date.now() - reloadStarted) / 1000;
  const restoreSeconds = Number(await restoreTime.getAttribute("data-seconds"));

  // 開いているテーブルを CSV に保存する（ダウンロードが始まるまで）
  const saveFileAs = (format: "INOSHIKA" | "Excel" | "CSV") => downloadAs(page, format, 120_000);
  const csvSaveStarted = Date.now();
  const csvDownload = await saveFileAs("CSV");
  const csvSaveSeconds = (Date.now() - csvSaveStarted) / 1000;
  await csvDownload.saveAs("test-results/100万行.csv");
  const csvSizeMb = statSync("test-results/100万行.csv").size / 1024 / 1024;

  // ブック全体を Excel 形式にする（ダウンロードが始まるまで）
  const xlsxSaveStarted = Date.now();
  const xlsxDownload = await saveFileAs("Excel");
  const xlsxSaveSeconds = (Date.now() - xlsxSaveStarted) / 1000;
  await xlsxDownload.saveAs("test-results/100万行.xlsx");
  const xlsxSizeMb = statSync("test-results/100万行.xlsx").size / 1024 / 1024;

  // 専用ファイル（.ishk）に保存し（ダウンロードが始まるまで）、そのファイルを新しいブックとして開いて描けるまで
  const fileSaveStarted = Date.now();
  const download = await saveFileAs("INOSHIKA");
  const fileSaveSeconds = (Date.now() - fileSaveStarted) / 1000;
  // ダウンロードの置き場のファイル名には拡張子がないので、名前を付けて置き直す
  const savedFile = "test-results/100万行.ishk";
  await download.saveAs(savedFile);
  const fileSizeMb = statSync(savedFile).size / 1024 / 1024;
  await (await ribbonButton(page, "開く")).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("dialog", { name: "ブックを開く" }).getByRole("button", { name: "ファイルから開く…" }).click();
  // 開いているブックも「100万行」なので、ブラウザにまだ保存していない新しいブックになったこと（保存の状態が空になる）で見分ける
  const fileWatch = watchDrawn(page, "");
  await fileWatch.started;
  await (await chooser).setFiles(savedFile);
  const fileOpenSeconds = (await fileWatch.drawnMs()) / 1000;

  // 書き出した Excel 形式（.xlsx）を、新しいブックとして開いて知らせが出るまで
  await (await ribbonButton(page, "開く")).click();
  const xlsxChooser = page.waitForEvent("filechooser");
  await page.getByRole("dialog", { name: "ブックを開く" }).getByRole("button", { name: "ファイルから開く…" }).click();
  const xlsxOpenStarted = Date.now();
  await (await xlsxChooser).setFiles("test-results/100万行.xlsx");
  await expect(page.getByText("「100万行.xlsx」を開きました")).toBeVisible({ timeout: 600_000 });
  const xlsxOpenSeconds = (Date.now() - xlsxOpenStarted) / 1000;

  const results = {
    measuredAt: new Date().toISOString(),
    browser: browserName,
    headless: testInfo.project.use.headless !== false,
    file: { path: FILE, sizeMb: Number(sizeMb.toFixed(1)) },
    loadSeconds,
    firstSaveSeconds,
    scrollNormal: normal,
    scrollFast: fast,
    /** 50% に縮小して速く回す */
    scrollZoomedOut: zoomedOut,
    jumps,
    /** 「同じ値を隠す」を2列でオンにして、速く回す・飛ぶ */
    scrollFastHidingRepeats: hiddenFast,
    jumpsHidingRepeats: hiddenJumps,
    /** 行と列の縞模様をオンにし、50% に縮小して速く回す */
    scrollZoomedOutStriped: stripedZoomedOut,
    /** 行と列を入れ替えた表示で、横に普通に回す・速く回す・50% に縮小して速く回す */
    scrollTransposedNormal: transposedNormal,
    scrollTransposedFast: transposedFast,
    scrollTransposedZoomedOut: transposedZoomedOut,
    edits,
    restoreSeconds,
    /** 開き直してから空の表が出るまで */
    reloadToBlankSeconds,
    /** 「開く」の一覧で 100万行のブックを押してから描けるまで（復元を含む） */
    switchToDrawnSeconds,
    /** 開き直してから、100万行のブックを開いて描けるまで（押す操作と、テストの待ち時間を含む） */
    reloadToDrawnSeconds,
    /** 「ダウンロード」で形式を選んでから、ダウンロードが始まるまで */
    fileSaveSeconds,
    fileSizeMb: Number(fileSizeMb.toFixed(1)),
    csvSaveSeconds,
    csvSizeMb: Number(csvSizeMb.toFixed(1)),
    xlsxSaveSeconds,
    xlsxSizeMb: Number(xlsxSizeMb.toFixed(1)),
    /** 保存したファイルを選んでから、描けるまで */
    fileOpenSeconds,
    /** 書き出した .xlsx を選んでから、開き終えるまで */
    xlsxOpenSeconds,
  };
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/perf-results.json", JSON.stringify(results, null, 2));
  process.stdout.write(`\n性能計測の結果\n${JSON.stringify(results, null, 2)}\n`);

  expect.soft(loadSeconds, "読み込みから表示まで（秒）").toBeLessThan(LOAD_TARGET_SECONDS);
  // rAF の間隔の誤差を見込み、平均 58fps 以上を 60fps 相当とみなす
  expect.soft(normal.fps, "普通のスクロールの fps").toBeGreaterThanOrEqual(FPS_TARGET - 2);
  expect.soft(fast.fps, "速いスクロールの fps").toBeGreaterThanOrEqual(FPS_TARGET - 2);
  expect.soft(zoomedOut.fps, "50%に縮小したときの速いスクロールの fps").toBeGreaterThanOrEqual(FPS_TARGET - 2);
  expect.soft(transposedNormal.fps, "入れ替えた表示で横に普通に回すときの fps").toBeGreaterThanOrEqual(FPS_TARGET - 2);
  expect.soft(transposedFast.fps, "入れ替えた表示で横に速く回すときの fps").toBeGreaterThanOrEqual(FPS_TARGET - 2);
  expect.soft(transposedZoomedOut.fps, "入れ替えた表示で50%に縮小して横に速く回すときの fps").toBeGreaterThanOrEqual(FPS_TARGET - 2);
  expect.soft(edits.maxMs, "1セルの編集から再描画まで（ミリ秒、最大）").toBeLessThan(EDIT_TARGET_MS);
  expect.soft(restoreSeconds, "起動時の復元（秒）").toBeLessThan(RESTORE_TARGET_SECONDS);
});
