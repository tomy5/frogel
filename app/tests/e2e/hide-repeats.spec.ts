import { expect, test, type Page } from "@playwright/test";
import { cellHidden, cellText, clickCell, csv, importCsv, openApp, openBook, ribbonButton, saveBook, waitForGridDrawn } from "./helpers";

// 列幅（支店・担当者は値が重なるので選択肢の列になる）
const W = [120, 120, 120];

const BRANCHES = "支店,担当者,金額\n東京,佐藤,100\n東京,佐藤,200\n東京,鈴木,300\n大阪,鈴木,400\n大阪,鈴木,500\n";

/** 列 col の1〜5行目が、隠れているか */
const hiddenRows = (page: Page, col: number) => Promise.all([0, 1, 2, 3, 4].map((r) => cellHidden(page, r, col)));

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

test("「同じ値を隠す」で上の行と同じ値を見えなくする。値は残り、左の列が変わった行と選んだセルは見せる", async ({ page }) => {
  await importCsv(page, csv("支店別.csv", BRANCHES));
  await waitForGridDrawn(page);

  // リボンの「表示」から、支店の列を隠す
  await clickCell(page, 0, 0, W);
  const button = await ribbonButton(page, "同じ値を隠す");
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  // 選んでいる1行目は隠さない対象でもあるが、上に行がないのでもともと見える
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);
  // 値は消えていない
  expect(await cellText(page, 1, 0)).toBe("東京");

  // 右クリックのメニューから、担当者の列も隠す。4行目の「鈴木」は上と同じでも、支店が変わったので見せる
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await page.mouse.click(box.x + 48 + 120 + 60, box.y + 36, { button: "right" });
  await page.getByRole("menu", { name: "列のメニュー" }).getByRole("menuitem", { name: "上と同じ値を隠す" }).click();
  await expect.poll(() => hiddenRows(page, 1)).toEqual([false, true, false, false, true]);

  // 選んだセルは、上書きする前に値が分かるように見せる
  await clickCell(page, 1, 0, W);
  expect(await cellHidden(page, 1, 0)).toBe(false);
  expect(await cellHidden(page, 2, 0)).toBe(true);

  // 列の設定のチェックで、支店の列をやめる。担当者は自分だけで判定し直す
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("上と同じ値を隠すのをやめる");
  await page.keyboard.press("Enter");
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, false, false, false, false]);
  await expect.poll(() => hiddenRows(page, 1)).toEqual([false, true, false, true, true]);
  await expect(await ribbonButton(page, "同じ値を隠す")).toHaveAttribute("aria-pressed", "false");
  // 見た目の設定なので、元に戻す記録には残さない
  await expect(await ribbonButton(page, "元に戻す")).toBeDisabled();

  // 列の設定のチェックボックスでも切り替えられ、保存して開き直しても残る
  await page.mouse.click(box.x + 48 + 60, box.y + 22);
  const check = page.getByRole("complementary", { name: "列の設定" }).getByRole("checkbox", { name: "上の行と同じ値を隠す" });
  await expect(check).not.toBeChecked();
  await check.click();
  await expect(check).toBeChecked();
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);
  await saveBook(page, "支店別");
  await (await ribbonButton(page, "新規")).click();
  await openBook(page, "支店別");
  await waitForGridDrawn(page);
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);
  await expect.poll(() => hiddenRows(page, 1)).toEqual([false, true, false, false, true]);
});

test("スクロールしても、画面の一番上に見えている行は値を見せる", async ({ page }) => {
  const rows = Array.from({ length: 300 }, (_, i) => `東京,${i + 1}`).join("\n");
  await importCsv(page, csv("東京だけ.csv", `支店,番号\n${rows}\n`));
  await waitForGridDrawn(page);
  await clickCell(page, 0, 0, W);
  await (await ribbonButton(page, "同じ値を隠す")).click();
  await expect.poll(() => cellHidden(page, 1, 0)).toBe(true);
  // 選んだセルは隠さないので、選ぶのは隣の列にしておく
  await clickCell(page, 0, 1, W);

  await page.evaluate(() => window.__sheetless!.grid!.scrollTo(0, 28 * 100));
  await waitForGridDrawn(page);
  await expect.poll(() => cellHidden(page, 100, 0)).toBe(false);
  expect(await cellHidden(page, 101, 0)).toBe(true);
  // 半分以上が見出しに隠れた行の次の行を、一番上の行とみなす
  await page.evaluate(() => window.__sheetless!.grid!.scrollTo(0, 28 * 200 + 20));
  await waitForGridDrawn(page);
  await expect.poll(() => cellHidden(page, 201, 0)).toBe(false);
  expect(await cellHidden(page, 202, 0)).toBe(true);
});

test("列の見出しのボタンで、その列だけを切り替える。オンの列はボタンが出たままになる", async ({ page }) => {
  await importCsv(page, csv("支店別.csv", BRANCHES));
  await waitForGridDrawn(page);
  const state = (col: number) => page.evaluate((c) => window.__sheetless!.grid!.hideButtonState(c), col);
  await clickCell(page, 0, 2, W);
  // ボタンが見えるのは、選んでいるセルの列と、マウスを乗せた列
  expect(await state(2)).toBe("off");
  expect(await state(0)).toBe("hidden");
  const grid = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await page.mouse.move(grid.x + 48 + 30, grid.y + 36);
  await expect.poll(() => state(0)).toBe("off");

  const box = (await page.evaluate(() => window.__sheetless!.grid!.headerButtonBox(0, "hide")))!;
  const canvas = (await page.locator("canvas").first().boundingBox())!;
  const at = { x: canvas.x + box.x + box.width / 2, y: canvas.y + box.y + box.height / 2 };
  await page.mouse.move(at.x, at.y);
  await expect(page.locator("canvas").first()).toHaveAttribute("title", "「支店」の上と同じ値を隠す");
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, true, true, false, true]);
  // 選んでいるセルは動かさず、列の設定も開かない
  await expect.poll(() => page.evaluate(() => window.__sheetless!.grid!.selection.anchor)).toEqual({ row: 0, col: 2 });
  await expect(page.getByRole("complementary", { name: "列の設定" })).toHaveCount(0);

  // マウスを離しても、オンの列のボタンは押した見た目で残る
  await page.mouse.move(grid.x + 10, grid.y + 200);
  await expect.poll(() => state(0)).toBe("on");
  expect(await state(1)).toBe("hidden");

  // もう一度押すとやめる
  await page.mouse.move(at.x, at.y);
  await expect(page.locator("canvas").first()).toHaveAttribute("title", "「支店」の上と同じ値を隠すのをやめる");
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => hiddenRows(page, 0)).toEqual([false, false, false, false, false]);
});
