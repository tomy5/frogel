import { expect, test, type Page } from "@playwright/test";
import { activeTable, openApp, ribbonButton } from "./helpers";

const list = (page: Page) => page.getByRole("navigation", { name: "テーブル" });
const names = (page: Page) => list(page).locator(".table-name").allTextContents();
const item = (page: Page, name: string) => list(page).getByRole("button", { name, exact: true });

/** 一覧のテーブルをつかんで、別のテーブルの上半分（before）か下半分へ動かす */
async function drag(page: Page, from: string, onto: string, half: "top" | "bottom") {
  const a = (await item(page, from).boundingBox())!;
  const b = (await item(page, onto).boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + (half === "top" ? b.height * 0.25 : b.height * 0.75), { steps: 6 });
  // 入る先に青い線が出る
  await expect(list(page).locator(".drop-before, .drop-after")).toHaveCount(1);
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  const add = page.getByRole("button", { name: "新しいテーブル" });
  await add.click();
  await add.click();
  await expect.poll(() => names(page)).toHaveLength(3);
});

test("左の一覧でテーブルをドラッグして並べ替える。元に戻すで戻る", async ({ page }) => {
  const [a, b, c] = await names(page);
  // 一番下を一番上へ
  await drag(page, c!, a!, "top");
  await expect.poll(() => names(page)).toEqual([c, a, b]);
  await expect(list(page).locator(".drop-before, .drop-after")).toHaveCount(0);
  // ドラッグしただけでは、開いているテーブルは変わらない
  await expect(activeTable(page)).toHaveText(c!);

  // 一番上を一番下へ（最後のテーブルの下半分）
  await drag(page, c!, b!, "bottom");
  await expect.poll(() => names(page)).toEqual([a, b, c]);

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => names(page)).toEqual([c, a, b]);

  // 押しただけ（動かさない）なら、テーブルを切り替える
  await item(page, b!).click();
  await expect(activeTable(page)).toHaveText(b!);
  await expect.poll(() => names(page)).toEqual([c, a, b]);
});

test("キーボード（⇧⌥⌘↑↓）と右クリックのメニューでも上下に移せる", async ({ page }) => {
  const [a, b, c] = await names(page);
  await item(page, a!).click();
  await page.keyboard.press("ControlOrMeta+Alt+Shift+ArrowDown");
  await expect.poll(() => names(page)).toEqual([b, a, c]);
  await page.keyboard.press("ControlOrMeta+Alt+Shift+ArrowDown");
  await expect.poll(() => names(page)).toEqual([b, c, a]);

  // 右クリックのメニュー。一番上のテーブルの「上へ移動」は押せない
  await item(page, b!).click({ button: "right" });
  const menu = page.getByRole("menu", { name: "テーブルのメニュー" });
  await expect(menu.getByRole("menuitem", { name: "上へ移動" })).toBeDisabled();
  await menu.getByRole("menuitem", { name: "下へ移動" }).click();
  await expect.poll(() => names(page)).toEqual([c, b, a]);
});
