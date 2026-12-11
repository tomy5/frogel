import { expect, test, type Page } from "@playwright/test";
import { cellText, clickCell, csv, importCsv, openApp, openSaved, ribbonButton, saveBook, waitForGridDrawn } from "./helpers";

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

test("ショートカットキーの降順・昇順で、選んだ列の値で行ごと並べ替える。空のセルは一番下。元に戻すと前の順", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyO");
  await expect(page.getByTestId("notice")).toHaveText("「金額」で降順に並べ替えました");
  await expect.poll(() => column(page, 0)).toEqual(["品2", "品10", "りんご", "みかん", "ぶどう"]);
  expect(await column(page, 1)).toEqual(["500", "300", "100", "100", ""]);

  // 昇順。同じ値（100）の行は今の順のまま、空のセルはやはり一番下
  await page.keyboard.press("ControlOrMeta+Alt+KeyO");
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
  await page.keyboard.press("ControlOrMeta+Alt+KeyO");
  await expect(page.getByTestId("notice")).toHaveText(
    "昇順で並べ替え：並べ替えに使う列を選んでください（右端の空の列には値がありません）",
  );

  await clickCell(page, 0, 1, W);
  await page.keyboard.press("ControlOrMeta+Alt+KeyO");
  await expect.poll(() => column(page, 0)).toEqual(["りんご", "みかん", "品10", "品2", "ぶどう"]);
  const saved = await saveBook(page);
  // 新しいページで開き直す（「新規」は新しいタブで開くので、同じタブを読み込み直す）
  await openApp(page);
  await openSaved(page, saved);
  await waitForGridDrawn(page);
  await expect.poll(() => column(page, 0)).toEqual(["りんご", "みかん", "品10", "品2", "ぶどう"]);
});

/** 見出しの並べ替えのボタンの中心（画面上の位置）。見えていなければ null */
async function sortButton(page: Page, col: number): Promise<{ x: number; y: number } | null> {
  const box = await page.evaluate((c) => window.__frogel!.grid!.sortButtonBox(c), col);
  if (!box) return null;
  const canvas = (await page.locator("canvas").first().boundingBox())!;
  return { x: canvas.x + box.x + box.width / 2, y: canvas.y + box.y + box.height / 2 };
}
const buttonState = (page: Page, col: number) => page.evaluate((c) => window.__frogel!.grid!.sortButtonState(c), col);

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
  await expect.poll(() => page.evaluate(() => window.__frogel!.grid!.selection)).toEqual({ anchor: { row: 0, col: 1 }, focus: { row: 4, col: 1 } });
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

test("複数の列で並べ替える窓：上の列から順に並べ、同じ値の行は下の列で並べる。見出しに順番を出す", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyS");
  const dialog = page.getByRole("dialog", { name: "複数の列で並べ替え" });
  // 初めは今の列（金額）の昇順
  await expect(dialog.getByLabel("1番目に並べる列").locator("option:checked")).toHaveText("金額");
  await expect(dialog.getByLabel("1番目の列の向き")).toHaveValue("asc");

  // 2つ目に商品（昇順）を足す。金額が同じ 100 の「りんご」「みかん」は商品の順になる
  await dialog.getByRole("button", { name: "並べる列を足す" }).click();
  await dialog.getByLabel("2番目に並べる列").selectOption({ label: "商品" });
  await dialog.getByRole("button", { name: "並べ替える" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("notice")).toHaveText("「金額」（昇順）→「商品」（昇順）で並べ替えました");
  await expect.poll(() => column(page, 0)).toEqual(["みかん", "りんご", "品10", "品2", "ぶどう"]);
  // 見出しの三角に 1・2 の順番を添える
  expect(await page.evaluate(() => [window.__frogel!.grid!.sortButtonPosition(1), window.__frogel!.grid!.sortButtonPosition(0)])).toEqual([1, 2]);
  expect(await buttonState(page, 0)).toBe("asc");

  // 開き直すと今の指定が入っている。商品を上に動かすと、商品の順が先になる
  await page.getByRole("grid", { name: "表" }).click({ button: "right", position: { x: 48 + 160 + 60, y: 36 } });
  await page.getByRole("menu", { name: "列のメニュー" }).getByRole("menuitem", { name: "複数の列で並べ替え…" }).click();
  await expect(dialog.getByRole("listitem")).toHaveCount(2);
  await dialog.getByRole("listitem").nth(1).getByRole("button", { name: "上へ" }).click();
  await expect(dialog.getByLabel("1番目に並べる列").locator("option:checked")).toHaveText("商品");
  // すべての列を選んだら、もう足せない
  await dialog.getByRole("button", { name: "並べる列を足す" }).click();
  await expect(dialog.getByRole("button", { name: "並べる列を足す" })).toBeDisabled();
  await dialog.getByRole("listitem").nth(2).getByRole("button", { name: "この列を外す" }).click();
  await dialog.getByRole("button", { name: "並べ替える" }).click();
  await expect.poll(() => column(page, 0)).toEqual(["ぶどう", "みかん", "りんご", "品2", "品10"]);

  // 元に戻すと前の並びと印に戻る
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByTestId("notice")).toHaveText("元に戻しました：「商品」（昇順）→「金額」（昇順）で並べ替え");
  await expect.poll(() => column(page, 0)).toEqual(["みかん", "りんご", "品10", "品2", "ぶどう"]);

  // リボンの「ホーム」→「並べ替え」でも開ける
  await (await ribbonButton(page, "並べ替え")).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // Esc で閉じると何もしない
  await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyS");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(await column(page, 0)).toEqual(["みかん", "りんご", "品10", "品2", "ぶどう"]);
});

test("並べ替えと絞り込みのボタンは列番号の段に置く（絞り込みは左端、並べ替えは右端）。列名の段には置かない", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  const sort = (await page.evaluate(() => window.__frogel!.grid!.headerButtonBox(1, "sort")))!;
  const filter = (await page.evaluate(() => window.__frogel!.grid!.headerButtonBox(1, "filter")))!;
  // 列番号の段は上から 20px
  expect(sort.y + sort.height).toBeLessThanOrEqual(20);
  expect(filter.y + filter.height).toBeLessThanOrEqual(20);
  // 絞り込みは列の左端から 4px、並べ替えは右端から 4px
  const cell = (await page.evaluate(() => window.__frogel!.grid!.cellBox(0, 1)))!;
  expect(filter.x).toBeCloseTo(cell.x + 4, 0);
  expect(sort.x + sort.width).toBeCloseTo(cell.x + cell.width - 4, 0);
  expect(filter.x + filter.width).toBeLessThan(sort.x);
});
