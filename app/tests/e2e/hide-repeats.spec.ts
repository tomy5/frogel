import { expect, test, type Page } from "@playwright/test";
import { cellHidden, cellText, clickCell, csv, importCsv, openApp, openSaved, ribbonButton, saveBook, waitForGridDrawn } from "./helpers";

// 列幅（支店・担当者は値が重なるので選択肢の列になる）
const W = [120, 120, 120];

const BRANCHES = "支店,担当者,金額\n東京,佐藤,100\n東京,佐藤,200\n東京,鈴木,300\n大阪,鈴木,400\n大阪,鈴木,500\n";

/** 列 col の1〜5行目が、隠れているか */
const hiddenRows = (page: Page, col: number) => Promise.all([0, 1, 2, 3, 4].map((r) => cellHidden(page, r, col)));

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

test("「重複データ非表示」で上の行と同じ値を見えなくする。値は残り、選んだセルは見せる。列ごとに別々に決め、左の列には左右されない", async ({ page }) => {
  await importCsv(page, csv("支店別.csv", BRANCHES));
  await waitForGridDrawn(page);

  // リボンの「表示」から、支店の列を隠す
  await clickCell(page, 0, 0, W);
  const button = await ribbonButton(page, "重複データ非表示");
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  // 選んでいる1行目は隠さない対象でもあるが、上に行がないのでもともと見える
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);
  // 値は消えていない
  expect(await cellText(page, 1, 0)).toBe("東京");
  // 隠している行の上の横線は引かない（結合したセルのように見せる）。値が変わる境目と、ほかの列の線は残す
  const merged = (col: number) => Promise.all([0, 1, 2, 3, 4].map((r) => page.evaluate(([r, c]) => window.__inoshika!.grid!.isRowLineMerged(r!, c!), [r, col])));
  expect(await merged(0)).toEqual([false, true, true, false, true]);
  expect(await merged(1)).toEqual([false, false, false, false, false]);

  // 右クリックのメニューから、担当者の列も隠す。4行目の「鈴木」は支店が変わっても、担当者が上と同じなので隠す
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await page.mouse.click(box.x + 48 + 120 + 60, box.y + 36, { button: "right" });
  await page.getByRole("menu", { name: "列のメニュー" }).getByRole("menuitem", { name: "重複データ非表示にする" }).click();
  await expect.poll(() => hiddenRows(page, 1)).toEqual([false, true, false, true, true]);

  // 選んだセルは、上書きする前に値が分かるように見せる
  await clickCell(page, 1, 0, W);
  expect(await cellHidden(page, 1, 0)).toBe(false);
  expect(await cellHidden(page, 2, 0)).toBe(true);

  // 「操作を探す」で、支店の列をやめる。担当者はそのまま
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("重複データ非表示をやめる");
  await page.keyboard.press("Enter");
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, false, false, false, false]);
  await expect.poll(() => hiddenRows(page, 1)).toEqual([false, true, false, true, true]);
  await expect(await ribbonButton(page, "重複データ非表示")).toHaveAttribute("aria-pressed", "false");
  // 見た目の設定なので、元に戻す記録には残さない
  await expect(await ribbonButton(page, "元に戻す")).toBeDisabled();

  // 列の設定のチェックボックスでも切り替えられ、保存して開き直しても残る
  await page.mouse.click(box.x + 48 + 60, box.y + 22);
  const check = page.getByRole("complementary", { name: "列の設定" }).getByRole("checkbox", { name: "重複データ非表示（上の行と同じ値を表示しない）" });
  await expect(check).not.toBeChecked();
  await check.click();
  await expect(check).toBeChecked();
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);
  const saved = await saveBook(page);
  // 新しいページで開き直す（「新規」は新しいタブで開くので、同じタブを読み込み直す）
  await openApp(page);
  await openSaved(page, saved);
  await waitForGridDrawn(page);
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);
  await expect.poll(() => hiddenRows(page, 1)).toEqual([false, true, false, true, true]);
});

test("「すべての列で重複データ非表示」で、すべての列を一度に切り替える。一部の列だけオンなら、まずすべてをオンにする", async ({ page }) => {
  await importCsv(page, csv("支店別.csv", BRANCHES));
  await waitForGridDrawn(page);
  await clickCell(page, 0, 0, W);
  // 支店の列だけオンにしておく
  await (await ribbonButton(page, "重複データ非表示")).click();
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);

  const all = await ribbonButton(page, "すべての列で重複データ非表示");
  await expect(all).toHaveAttribute("aria-pressed", "false");
  await all.click();
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("notice")).toHaveText("すべての列で重複データ非表示にしました");
  // 金額は値がすべて違うので、何も隠さない
  await expect.poll(() => hiddenRows(page, 1)).toEqual([false, true, false, true, true]);
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);
  expect(await hiddenRows(page, 2)).toEqual([false, false, false, false, false]);
  // 表にフォーカスが戻り、続けて打てる
  await expect(page.getByTestId("cell-editor")).toBeFocused();

  // もう一度押すと、すべての列でやめる
  await (await ribbonButton(page, "すべての列で重複データ非表示")).click();
  await expect(all).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, false, false, false, false]);
  await expect.poll(() => hiddenRows(page, 1)).toEqual([false, false, false, false, false]);
  await expect(await ribbonButton(page, "重複データ非表示")).toHaveAttribute("aria-pressed", "false");
});

test("スクロールすると、まとまりの値は上の端に貼り付き、まとまりの終わりで次のまとまりに押し上げられる", async ({ page }) => {
  // 東京が150行、そのあと大阪が150行
  const rows = Array.from({ length: 300 }, (_, i) => `${i < 150 ? "東京" : "大阪"},${i + 1}`).join("\n");
  await importCsv(page, csv("支店別.csv", `支店,番号\n${rows}\n`));
  await waitForGridDrawn(page);
  await clickCell(page, 0, 0, W);
  await (await ribbonButton(page, "重複データ非表示")).click();
  await expect.poll(() => cellHidden(page, 1, 0)).toBe(true);
  await clickCell(page, 0, 1, W);
  const sticky = () => page.evaluate(() => window.__inoshika!.grid!.stickyRepeat(0));

  // まとまりの途中：一番上にかかっている行（100行目）の値を、見出しのすぐ下（y = 48）に描く。その行の場所には描かない
  await page.evaluate(() => window.__inoshika!.grid!.scrollTo(0, 28 * 100 + 10));
  await waitForGridDrawn(page);
  await expect.poll(sticky).toEqual({ row: 100, y: 48 });
  expect(await cellHidden(page, 100, 0)).toBe(true);
  expect(await cellText(page, 100, 0)).toBe("東京");

  // 東京の最後の行（150行目）が上へ抜けていくところ：値も一緒に押し上げられる（見出しより 10px 上）
  await page.evaluate(() => window.__inoshika!.grid!.scrollTo(0, 28 * 149 + 10));
  await waitForGridDrawn(page);
  await expect.poll(sticky).toEqual({ row: 149, y: 38 });
  // 大阪のまとまりの最初の行は、ふつうに値を見せる
  expect(await cellHidden(page, 150, 0)).toBe(false);
});

test("列の見出しのボタンで、その列だけを切り替える。オンの列はボタンが出たままになる", async ({ page }) => {
  await importCsv(page, csv("支店別.csv", BRANCHES));
  await waitForGridDrawn(page);
  const state = (col: number) => page.evaluate((c) => window.__inoshika!.grid!.hideButtonState(c), col);
  await clickCell(page, 0, 2, W);
  // ボタンが見えるのは、選んでいるセルの列と、マウスを乗せた列
  expect(await state(2)).toBe("off");
  expect(await state(0)).toBe("hidden");
  const grid = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await page.mouse.move(grid.x + 48 + 30, grid.y + 36);
  await expect.poll(() => state(0)).toBe("off");

  const box = (await page.evaluate(() => window.__inoshika!.grid!.headerButtonBox(0, "hide")))!;
  const canvas = (await page.locator("canvas").first().boundingBox())!;
  const at = { x: canvas.x + box.x + box.width / 2, y: canvas.y + box.y + box.height / 2 };
  await page.mouse.move(at.x, at.y);
  await expect(page.locator("canvas").first()).toHaveAttribute("title", "「支店」を重複データ非表示にする");
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);
  // どの列を切り替えたかが分かるよう、その列全体を選ぶ。列の設定は開かない
  await expect.poll(() => page.evaluate(() => window.__inoshika!.grid!.selection)).toEqual({ anchor: { row: 0, col: 0 }, focus: { row: 4, col: 0 } });
  await expect(page.getByRole("complementary", { name: "列の設定" })).toHaveCount(0);

  // マウスを離しても、オンの列のボタンは押した見た目で残る
  await page.mouse.move(grid.x + 10, grid.y + 200);
  await expect.poll(() => state(0)).toBe("on");
  expect(await state(1)).toBe("hidden");

  // もう一度押すとやめる
  await page.mouse.move(at.x, at.y);
  await expect(page.locator("canvas").first()).toHaveAttribute("title", "「支店」の重複データ非表示をやめる");
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, false, false, false, false]);
});

test("「重複データ非表示」は見た目だけの設定なので、保存していない変更にしない。次に保存するときにいっしょに保存する", async ({ page }) => {
  await importCsv(page, csv("支店別.csv", BRANCHES));
  await waitForGridDrawn(page);
  await saveBook(page);
  const status = page.getByTestId("save-status");
  await expect(status).toHaveAttribute("data-status", "saved");

  await clickCell(page, 0, 0, W);
  await (await ribbonButton(page, "重複データ非表示")).click();
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);
  await expect(status).toHaveAttribute("data-status", "saved");

  // 保存すれば、開き直しても残る
  const saved = await saveBook(page);
  // 新しいページで開き直す（「新規」は新しいタブで開くので、同じタブを読み込み直す）
  await openApp(page);
  await openSaved(page, saved);
  await waitForGridDrawn(page);
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);
});
