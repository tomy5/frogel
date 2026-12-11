import { expect, test, type Page } from "@playwright/test";
import { cellText, csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "./helpers";

// 数値の列の「% で表示」：値はそのままで 12.5% と見せる。% の列で「10」と打つと 10%
const DATA = "商品,割引率\nりんご,0.125\nみかん,0.07\n";

const grid = (page: Page) => page.getByRole("grid", { name: "表" });
const panel = (page: Page) => page.getByRole("complementary", { name: "列の設定" });
const editor = (page: Page) => page.getByTestId("cell-editor");

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("割引.csv", DATA));
  await waitForGridDrawn(page);
});

test("列の設定で % にすると 12.5% と見え、「10」と打つと 10%、ダブルクリックでは「12.5%」で直せる", async ({ page }) => {
  await grid(page).press("ArrowRight");
  await (await ribbonButton(page, "列の設定")).click();
  // 付くのはエンジンの返事のあと（すぐには変わらないので check() ではなく押して待つ）
  await panel(page).getByTestId("percent-format").click();
  await expect(panel(page).getByTestId("percent-format")).toBeChecked();
  await expect.poll(() => cellText(page, 0, 1)).toBe("12.5%");
  expect(await cellText(page, 1, 1)).toBe("7.0%");

  const box = (await grid(page).boundingBox())!;
  const cell = (await page.evaluate(() => window.__frogel!.grid!.cellBox(1, 1)))!;
  await page.mouse.click(box.x + cell.x + 12, box.y + cell.y + cell.height / 2);
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type("10");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 1, 1)).toBe("10.0%");

  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("F2");
  await expect(editor(page)).toHaveValue("12.5%");
  await page.keyboard.press("Escape");

  // 外すと値のまま見える
  await panel(page).getByTestId("percent-format").click();
  await expect.poll(() => cellText(page, 0, 1)).toBe("0.125");
  expect(await cellText(page, 1, 1)).toBe("0.100");
});

test("定数も % で見せられる", async ({ page }) => {
  await page.getByRole("button", { name: "新しい定数" }).click();
  const constant = page.getByTestId("constant-panel");
  await expect(constant.locator("[data-field=name]")).toHaveValue(/^定数\d+$/);
  await constant.locator("[data-field=percent]").click();
  await expect(constant.locator("[data-field=percent]")).toBeChecked();
  await constant.locator("[data-field=value]").fill("8");
  await constant.locator("[data-field=value]").press("Enter");
  await expect(page.locator(".constant-item")).toContainText("8%");
  await expect(constant.locator("[data-field=value]")).toHaveValue("8%");
});

/** セルの中の、左端から割合 at の位置（縦は真ん中より少し上。数字と重ならないところ）の色 */
async function cellPixel(page: Page, row: number, col: number, at: number) {
  return page.evaluate(
    ([r, c, a]) => {
      const canvas = document.querySelector<HTMLCanvasElement>("canvas[role=grid]")!;
      const box = window.__frogel!.grid!.cellBox(r!, c!)!;
      const scale = canvas.width / canvas.getBoundingClientRect().width;
      const x = Math.round((box.x + 3 + (box.width - 6) * a!) * scale);
      const y = Math.round((box.y + 5) * scale);
      const [red, green, blue] = canvas.getContext("2d")!.getImageData(x, y, 1, 1).data;
      return `${red},${green},${blue}`;
    },
    [row, col, at],
  );
}

test("% の列で「バーを出す」を付けると、0〜100% のバーをセルに敷く。100% を超えると右の端に印", async ({ page }) => {
  await grid(page).press("ArrowRight");
  await (await ribbonButton(page, "列の設定")).click();
  await panel(page).getByTestId("percent-format").click();
  await expect(panel(page).getByTestId("percent-bar")).toBeVisible();
  const empty = await cellPixel(page, 0, 1, 0.5);
  await panel(page).getByTestId("percent-bar").click();
  await expect(panel(page).getByTestId("percent-bar")).toBeChecked();
  // 12.5% のセル：左の端はバーの色、真ん中はバーがない
  await expect.poll(() => cellPixel(page, 0, 1, 0.05)).not.toBe(empty);
  expect(await cellPixel(page, 0, 1, 0.5)).toBe(empty);

  // 150% にすると幅いっぱいになり、右の端に濃い印
  const box = (await grid(page).boundingBox())!;
  const cell = (await page.evaluate(() => window.__frogel!.grid!.cellBox(0, 1)))!;
  await page.mouse.click(box.x + cell.x + 12, box.y + cell.y + cell.height / 2);
  await page.keyboard.type("150");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("150%");
  // 確定すると選んだセルが下へ移り、選んだ色が消えるので、同じセルの左の端と比べる
  // （描き直しを待つため、2か所を毎回読み直して比べる）
  await expect.poll(async () => (await cellPixel(page, 0, 1, 0.9)) === (await cellPixel(page, 0, 1, 0.05))).toBe(true);
  const left = await cellPixel(page, 0, 1, 0.05);
  const end = await cellPixel(page, 0, 1, 0.999);
  expect(end).not.toBe(left);
});

test("「行・列」タブの「パーセント」で、選んだ数値の列を % で見せる。もう一度押すと戻る。テキストの列では押せない", async ({ page }) => {
  await grid(page).press("ArrowRight");
  const button = await ribbonButton(page, "パーセント");
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => cellText(page, 0, 1)).toBe("12.5%");
  expect(await cellText(page, 1, 1)).toBe("7.0%");

  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => cellText(page, 0, 1)).toBe("0.125");

  // テキストの列のセルを押して選ぶ（リボンのボタンを押したあとはフォーカスがボタンにあるので、矢印キーではなく押して選ぶ）
  const box = (await grid(page).boundingBox())!;
  const cell = (await page.evaluate(() => window.__frogel!.grid!.cellBox(0, 0)))!;
  await page.mouse.click(box.x + cell.x + 12, box.y + cell.y + cell.height / 2);
  await expect(await ribbonButton(page, "パーセント")).toBeDisabled();
});
