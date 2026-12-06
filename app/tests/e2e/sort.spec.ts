import { expect, test, type Page } from "@playwright/test";
import { cellText, clickCell, csv, importCsv, openApp, openBook, ribbonButton, saveBook, waitForGridDrawn } from "./helpers";

// 列幅（商品はテキストなので広い）
const W = [160, 120, 120];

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

/** 見出しの並べ替えのボタンの中心（画面上の位置）。見えていなければ null */
async function sortButton(page: Page, col: number): Promise<{ x: number; y: number } | null> {
  const box = await page.evaluate((c) => window.__sheetless!.grid!.sortButtonBox(c), col);
  if (!box) return null;
  const canvas = (await page.locator("canvas").first().boundingBox())!;
  return { x: canvas.x + box.x + box.width / 2, y: canvas.y + box.y + box.height / 2 };
}
const buttonState = (page: Page, col: number) => page.evaluate((c) => window.__sheetless!.grid!.sortButtonState(c), col);

test("見出しの並べ替えのボタン：最初は昇順、もう一度押すと降順、また押すと昇順。値を直すと印が消える", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  // ボタンが見えるのは、選んでいるセルの列と、マウスを乗せた列だけ
  expect(await buttonState(page, 0)).toBe("idle");
  expect(await buttonState(page, 1)).toBe("hidden");
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await page.mouse.move(box.x + 48 + 160 + 30, box.y + 36);
  await expect.poll(() => buttonState(page, 1)).toBe("idle");

  // 金額の列のボタンを押す。選んでいるセルは動かさない
  const amount = (await sortButton(page, 1))!;
  await page.mouse.move(amount.x, amount.y);
  await expect(page.locator("canvas").first()).toHaveAttribute("title", "「金額」で昇順に並べ替え");
  await page.mouse.click(amount.x, amount.y);
  await expect(page.getByTestId("notice")).toHaveText("「金額」で昇順に並べ替えました");
  await expect.poll(() => column(page, 0)).toEqual(["りんご", "みかん", "品10", "品2", "ぶどう"]);
  await expect.poll(() => buttonState(page, 1)).toBe("asc");
  // どの列で並べ替えたかが分かるよう、その列全体を選ぶ
  await expect.poll(() => page.evaluate(() => window.__sheetless!.grid!.selection)).toEqual({ anchor: { row: 0, col: 1 }, focus: { row: 4, col: 1 } });
  // 列の設定は開かない
  await expect(page.getByRole("complementary", { name: "列の設定" })).toHaveCount(0);

  await page.mouse.click(amount.x, amount.y);
  await expect.poll(() => column(page, 0)).toEqual(["品2", "品10", "りんご", "みかん", "ぶどう"]);
  await expect.poll(() => buttonState(page, 1)).toBe("desc");
  await page.mouse.click(amount.x, amount.y);
  await expect.poll(() => buttonState(page, 1)).toBe("asc");

  // マウスを離しても、並べ替えた列の印は残る
  await page.mouse.move(box.x + 10, box.y + 200);
  await expect.poll(() => buttonState(page, 1)).toBe("asc");

  // 元に戻すと前の向きの印に戻る
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => buttonState(page, 1)).toBe("desc");

  // 値を直すと、もう並んでいるとは言えないので印を消す。次に押すとまた昇順から
  await clickCell(page, 0, 2, W);
  await page.keyboard.type("2026/05/05");
  await page.keyboard.press("Enter");
  await expect.poll(() => buttonState(page, 1)).toBe("hidden");
  await page.mouse.move(box.x + 48 + 160 + 30, box.y + 36);
  const again = (await sortButton(page, 1))!;
  await page.mouse.click(again.x, again.y);
  await expect(page.getByTestId("notice")).toHaveText("「金額」で昇順に並べ替えました");
});
