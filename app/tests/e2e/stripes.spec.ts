import { expect, test, type Page } from "@playwright/test";
import { cellText, clickCell, csv, importCsv, openApp, openSaved, ribbonButton, saveBook, waitForGridDrawn } from "./helpers";

// 支店・担当者・金額。支店と担当者は値が重なるので選択肢の列になる
const W = [120, 120, 120];
const DATA = "支店,担当者,金額\n東京,佐藤,500\n東京,鈴木,100\n大阪,鈴木,300\n大阪,田中,200\n";

const striped = (page: Page, kind: "row" | "column", rows: number[], col: number) =>
  Promise.all(rows.map((r) => page.evaluate(([r, c, k]) => window.__inoshika!.grid!.isStriped(r as number, c as number, k as "row" | "column"), [r, col, kind] as const)));

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("支店別.csv", DATA));
  await waitForGridDrawn(page);
});

test("「行の縞」「列の縞」で1行おき・1列おきに色を付ける。並べ替え・絞り込みのあとも見えている並びで交互になる", async ({ page }) => {
  // 初めはどちらもオフ
  const rowButton = await ribbonButton(page, "行の縞");
  await expect(rowButton).toHaveAttribute("aria-pressed", "false");
  expect(await striped(page, "row", [0, 1, 2, 3], 2)).toEqual([false, false, false, false]);

  await rowButton.click();
  await expect(rowButton).toHaveAttribute("aria-pressed", "true");
  // 2行目・4行目に付く。表の下の空の行（5行目）には付けない
  await expect.poll(() => striped(page, "row", [0, 1, 2, 3, 5], 2)).toEqual([false, true, false, true, false]);
  // 見た目だけの設定なので、元に戻すの対象にも、保存していない変更にもしない
  await expect(await ribbonButton(page, "元に戻す")).toBeDisabled();

  // 金額で並べ替えても、見えている並びで交互のまま（値は動く）
  await clickCell(page, 0, 2, W);
  await page.keyboard.press("ControlOrMeta+Alt+o");
  await expect.poll(() => cellText(page, 0, 2)).toBe("100");
  expect(await striped(page, "row", [0, 1, 2, 3], 2)).toEqual([false, true, false, true]);

  // 列の縞：2列目に付く（右端の空の列には付けない）
  const columnButton = await ribbonButton(page, "列の縞");
  await columnButton.click();
  await expect(columnButton).toHaveAttribute("aria-pressed", "true");
  expect(await striped(page, "column", [0], 0)).toEqual([false]);
  expect(await striped(page, "column", [0], 1)).toEqual([true]);
  expect(await striped(page, "column", [0], 3)).toEqual([false]);

  // 「操作を探す」からもやめられる
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("行の縞模様をやめる");
  await page.keyboard.press("Enter");
  await expect(await ribbonButton(page, "行の縞")).toHaveAttribute("aria-pressed", "false");
  expect(await striped(page, "row", [1], 2)).toEqual([false]);

  // 保存して開き直しても残る
  const saved = await saveBook(page);
  // 新しいページで開き直す（「新規」は新しいタブで開くので、同じタブを読み込み直す）
  await openApp(page);
  await openSaved(page, saved);
  await waitForGridDrawn(page);
  await expect(await ribbonButton(page, "列の縞")).toHaveAttribute("aria-pressed", "true");
  await expect(await ribbonButton(page, "行の縞")).toHaveAttribute("aria-pressed", "false");
});

test("「重複データ非表示」の列には行の縞を付けない（まとまりの見た目を保つ）", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await (await ribbonButton(page, "重複データ非表示")).click();
  await (await ribbonButton(page, "行の縞")).click();
  await expect.poll(() => striped(page, "row", [1, 3], 1)).toEqual([true, true]);
  expect(await striped(page, "row", [1, 3], 0)).toEqual([false, false]);
});
