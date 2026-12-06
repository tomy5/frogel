import { expect, test, type Page } from "@playwright/test";
import { cellText, clickCell, csv, importCsv, openApp, openBook, ribbonButton, saveBook, waitForGridDrawn } from "./helpers";

const W = [120, 120, 120];

// 商品（文字）・金額（数値）・日付。金額の5行目は空
const SALES = "商品,金額,日付\n品10,300,2026/03/01\nりんご,100,2026/01/15\n品2,500,2025/12/31\nみかん,100,2026/02/01\nぶどう,,2026/04/01\n";

/** 列 col の1〜5行目の表示 */
const column = (page: Page, col: number) => Promise.all([0, 1, 2, 3, 4].map((r) => cellText(page, r, col)));

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("売上.csv", SALES));
  await waitForGridDrawn(page);
});

test("リボンの「降順」「昇順」で、選んだ列の値で行ごと並べ替える。空のセルは一番下。元に戻すと前の順", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  await (await ribbonButton(page, "降順")).click();
  await expect(page.getByTestId("notice")).toHaveText("「金額」で降順に並べ替えました");
  await expect.poll(() => column(page, 0)).toEqual(["品2", "品10", "りんご", "みかん", "ぶどう"]);
  expect(await column(page, 1)).toEqual(["500", "300", "100", "100", ""]);

  // 昇順。同じ値（100）の行は今の順のまま、空のセルはやはり一番下
  await (await ribbonButton(page, "昇順")).click();
  await expect.poll(() => column(page, 0)).toEqual(["りんご", "みかん", "品10", "品2", "ぶどう"]);

  // 元に戻すと、降順の結果、最初の順へ戻る
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByTestId("notice")).toHaveText("元に戻しました：「金額」で昇順に並べ替え");
  await expect.poll(() => column(page, 0)).toEqual(["品2", "品10", "りんご", "みかん", "ぶどう"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => column(page, 0)).toEqual(["品10", "りんご", "品2", "みかん", "ぶどう"]);
});

test("列の見出しの右クリックと、ショートカットキーで並べ替える。文字は数字を数として比べる", async ({ page }) => {
  // 見出しを右クリックして、商品の列を昇順に
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await page.mouse.click(box.x + 48 + 60, box.y + 36, { button: "right" });
  await page.getByRole("menu", { name: "列のメニュー" }).getByRole("menuitem", { name: "昇順で並べ替え" }).click();
  // 「品2」は「品10」より前
  await expect.poll(() => column(page, 0)).toEqual(["ぶどう", "みかん", "りんご", "品2", "品10"]);

  // 日付の列を ⇧⌥⌘O で降順（新しい順）に
  await clickCell(page, 0, 2, W);
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyO");
  await expect(page.getByTestId("notice")).toHaveText("「日付」で降順に並べ替えました");
  await expect.poll(() => column(page, 0)).toEqual(["ぶどう", "品10", "みかん", "りんご", "品2"]);
});

test("右端の空の列では並べ替えられず、理由を出す。並べ替えた順は保存して開き直しても残る", async ({ page }) => {
  await clickCell(page, 0, 3, [...W, 120]);
  await expect(await ribbonButton(page, "昇順")).toBeDisabled();
  await page.keyboard.press("ControlOrMeta+Alt+KeyO");
  await expect(page.getByTestId("notice")).toHaveText(
    "昇順で並べ替え：並べ替えに使う列を選んでください（右端の空の列には値がありません）",
  );

  await clickCell(page, 0, 1, W);
  await page.keyboard.press("ControlOrMeta+Alt+KeyO");
  await expect.poll(() => column(page, 0)).toEqual(["りんご", "みかん", "品10", "品2", "ぶどう"]);
  await saveBook(page, "並べ替え");
  await (await ribbonButton(page, "新規")).click();
  await openBook(page, "並べ替え");
  await waitForGridDrawn(page);
  await expect.poll(() => column(page, 0)).toEqual(["りんご", "みかん", "品10", "品2", "ぶどう"]);
});
