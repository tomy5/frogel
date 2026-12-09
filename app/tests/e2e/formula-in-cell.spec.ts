import { expect, test, type Page } from "@playwright/test";
import { cellText, chooseFileToOpen, csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "./helpers";

// セルで「=」から打つと計算列になる（型がまだ決まっていない空の列だけ）。打っているあいだは列名・関数名の候補を出す
const DATA = "商品,単価,数量\nりんご,100,3\nみかん,200,0\nぶどう,,2\n";

const grid = (page: Page) => page.getByRole("grid", { name: "表" });
const editor = (page: Page) => page.getByTestId("cell-editor");
const assist = (page: Page) => page.getByTestId("formula-assist");
const suggestions = (page: Page) => page.getByRole("listbox", { name: "数式の候補" }).getByRole("option");

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("売上.csv", DATA));
  await waitForGridDrawn(page);
});

/** 列 col の1行目を選ぶ */
async function selectColumn(page: Page, col: number) {
  await page.evaluate((c) => window.__inoshika!.grid!.select({ anchor: { row: 0, col: c }, focus: { row: 0, col: c } }), col);
  await expect(editor(page)).toBeFocused();
}

test("右端の空の列で「=」から打つと、候補で列名を入れられ、確定すると計算列になる。元に戻すと列ごと消える", async ({ page }) => {
  await selectColumn(page, 3);
  await page.keyboard.type("=[単");
  await expect(assist(page)).toContainText("この列のすべての行に同じ式がかかります");
  await expect(suggestions(page)).toHaveText([/^\[単価\]/]);
  await page.keyboard.press("Enter");
  await expect(editor(page)).toHaveValue("=[単価]");

  // [ ] なしで列名を打っても候補が出る。Tab でも入れられる
  await page.keyboard.type(" * 数");
  await expect(suggestions(page).first()).toContainText("[数量]");
  await page.keyboard.press("Tab");
  await expect(editor(page)).toHaveValue("=[単価] * [数量]");
  await expect(suggestions(page)).toHaveCount(0);

  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 3)).toBe("300");
  expect(await cellText(page, 1, 3)).toBe("0");
  expect(await page.evaluate(() => window.__inoshika!.grid!.typeIconName(3))).toBe("数式（結果は数値）");
  await expect(await ribbonButton(page, "元に戻す")).toHaveAttribute("title", /計算列にする/);
  await (await ribbonButton(page, "元に戻す")).click();
  await expect(page.getByTestId("table-size")).toHaveText("3行 × 3列");
});

test("英字を打つと関数の候補を書き方と一緒に出す。↓で選び、Esc は1回目で候補だけ閉じる", async ({ page }) => {
  await selectColumn(page, 3);
  await page.keyboard.type("=i");
  const items = suggestions(page);
  await expect(items.first()).toHaveAttribute("aria-selected", "true");
  const second = await items.nth(1).locator(".formula-suggestion-name").textContent();
  await page.keyboard.press("ArrowDown");
  await expect(items.nth(1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(editor(page)).toHaveValue(`=${second}(`);

  await page.keyboard.type("[数");
  await expect(suggestions(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(suggestions(page)).toHaveCount(0);
  await expect(editor(page)).toHaveValue(`=${second}([数`);
  await page.keyboard.press("Escape");
  await expect(editor(page)).toHaveClass(/\bidle\b/);
  await expect(page.getByTestId("table-size")).toHaveText("3行 × 3列");

  await page.keyboard.type("=rou");
  const round = suggestions(page).filter({ hasText: /^ROUND/ });
  await expect(round).toContainText("ROUND(数, 小数の桁数)");
});

test("数値の列で「=」から打つと、候補を出さず、確定すると理由を出す。テキストの列では文字として入る", async ({ page }) => {
  await selectColumn(page, 2);
  await page.keyboard.type("=1+2");
  await expect(assist(page)).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("型の決まった列のセルには、数式は入れられません");
  await page.keyboard.press("Escape");

  await selectColumn(page, 0);
  await page.keyboard.type("=== 区切り ===");
  await expect(assist(page)).toBeHidden();
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("=== 区切り ===");
});

test("列の設定の「数式」の欄でも、列名と関数名の候補を出す", async ({ page }) => {
  await selectColumn(page, 2);
  await (await ribbonButton(page, "計算列を追加")).click();
  const input = page.getByRole("complementary", { name: "列の設定" }).getByRole("textbox", { name: "数式" });
  await expect(input).toBeFocused();
  await page.keyboard.type("[単");
  await expect(suggestions(page)).toHaveText([/^\[単価\]/]);
  await page.keyboard.press("Enter");
  await expect(input).toHaveValue("[単価]");
  await page.keyboard.type(" * 2");
  await expect(suggestions(page)).toHaveCount(0);
  // 候補が出ていなければ、⌘Enter（Windows は Ctrl+Enter）で数式を付ける（Enter は改行）
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 0, 3)).toBe("200");
});

test("CSV で値がひとつもない列は型がまだ決まっていない列になり、「=」から打てば計算列になる（サンプル 17）", async ({ page }) => {
  await chooseFileToOpen(page, "../samples/17_続きを入れる.csv");
  await expect(page.getByTestId("book-name")).toHaveText("17_続きを入れる");
  await waitForGridDrawn(page);
  // 金額（8列目）は「自動」、備考（9列目）は値があるのでテキスト
  expect(await page.evaluate(() => window.__inoshika!.grid!.typeIconName(7))).toBe("自動（最初の値で決める）");
  expect(await page.evaluate(() => window.__inoshika!.grid!.typeIconName(8))).toBe("テキスト");
  await selectColumn(page, 7);
  await page.keyboard.type("=[単価] * [数量]");
  await expect(assist(page)).toBeVisible();
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 11, 7)).toBe("10400");
  expect(await cellText(page, 0, 7)).toBe("3300");
  expect(await page.evaluate(() => window.__inoshika!.grid!.typeIconName(7))).toBe("数式（結果は数値）");
});

test("終わりの「)」を書かなくても、確定すると足して計算列にする（セルでも列の設定でも）", async ({ page }) => {
  // セルに「=」から打つ
  await selectColumn(page, 3);
  await page.keyboard.type("=ROUND([単価] * 1.5, 0");
  await expect(suggestions(page)).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 3)).toBe("150");

  // 列の設定の「数式」の欄で直す。確定すると、欄には「)」を足した形が出る
  await page.evaluate(() => window.__inoshika!.grid!.select({ anchor: { row: 0, col: 3 }, focus: { row: 0, col: 3 } }));
  await (await ribbonButton(page, "列の設定")).click();
  const input = page.getByRole("complementary", { name: "列の設定" }).getByRole("textbox", { name: "数式" });
  await input.fill("IF([数量] > 1, ROUND([単価] * 2, 0), 0");
  await expect(page.getByRole("complementary", { name: "列の設定" }).getByRole("alert")).toHaveCount(0);
  await input.press("ControlOrMeta+Enter");
  await expect(input).toHaveValue("IF([数量] > 1, ROUND([単価] * 2, 0), 0)");
  await expect.poll(() => cellText(page, 0, 3)).toBe("200");
});

test("円周率は PI()、平方根は SQRT で書ける。計算できない行は理由を出す", async ({ page }) => {
  await selectColumn(page, 3);
  // 数量を半径として円の面積（小数10桁に丸める）
  await page.keyboard.type("=PI() * [数量] ^ 2");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 3)).toBe("28.2743338823");
  // 列の中の小数の桁数にそろえて出す
  expect(await cellText(page, 1, 3)).toBe("0.0000000000");

  await selectColumn(page, 4);
  await page.keyboard.type("=SQRT([数量] - 1)");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 4)).toBe("1.4142135624");
  // 数量 0 の行はマイナスの数の平方根になるので、計算できない行
  await expect.poll(() => page.evaluate(() => window.__inoshika!.grid!.cellError(1, 4))).toBe("マイナスの数の平方根は求められません");
});
