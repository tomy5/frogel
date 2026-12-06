import { expect, test } from "@playwright/test";
import { HEADER_HEIGHT, ROW_HEIGHT, SMALL_CSV, cellText, importCsv, openApp, selection, waitForGridDrawn } from "./helpers";

// sales-small.csv の列幅
const W = [120, 160, 160, 120];

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, SMALL_CSV);
  await waitForGridDrawn(page);
});

/** 倍率 zoom のときの、セルの中心の画面上の位置 */
async function cellAt(page: import("@playwright/test").Page, row: number, col: number, zoom: number) {
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const left = W.slice(0, col).reduce((a, b) => a + b, 0);
  return {
    x: box.x + (48 + left + W[col]! / 2) * zoom,
    y: box.y + (HEADER_HEIGHT + row * ROW_HEIGHT + ROW_HEIGHT / 2) * zoom,
  };
}

test("右下のボタンとつまみで拡大・縮小し、倍率を押すと100%に戻る", async ({ page }) => {
  const value = page.getByTestId("zoom-value");
  await expect(value).toHaveText("100%");
  await page.getByRole("button", { name: "拡大" }).click();
  await page.getByRole("button", { name: "拡大" }).click();
  await expect(value).toHaveText("120%");
  await page.getByRole("button", { name: "縮小" }).click();
  await expect(value).toHaveText("110%");

  await page.getByRole("slider", { name: "表示倍率" }).fill("200");
  await expect(value).toHaveText("200%");
  await expect(page.getByRole("button", { name: "拡大" })).toBeDisabled();

  // 拡大していても、押したところのセルを選べる
  const { x, y } = await cellAt(page, 1, 1, 2);
  await page.mouse.click(x, y);
  expect((await selection(page)).anchor).toEqual({ row: 1, col: 1 });

  // 入力欄も同じ倍率で、セルの上に出る
  await page.keyboard.type("福岡");
  const editor = page.getByTestId("cell-editor");
  const box = (await editor.boundingBox())!;
  expect(box.width).toBeCloseTo(160 * 2, -1);
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 1, 1)).toBe("福岡");

  await value.click();
  await expect(value).toHaveText("100%");
});

test("Ctrl+ホイールで拡大・縮小する", async ({ page }) => {
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await page.mouse.move(box.x + 300, box.y + 100);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await expect(page.getByTestId("zoom-value")).not.toHaveText("100%");
  const percent = Number((await page.getByTestId("zoom-value").textContent())!.replace("%", ""));
  expect(percent).toBeGreaterThan(100);
  // 縮小した状態でも、押したところのセルを選べる
  await page.getByRole("slider", { name: "表示倍率" }).fill("50");
  const { x, y } = await cellAt(page, 3, 2, 0.5);
  await page.mouse.click(x, y);
  expect((await selection(page)).anchor).toEqual({ row: 3, col: 2 });
});
