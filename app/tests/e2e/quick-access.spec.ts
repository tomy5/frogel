import { expect, test, type Page } from "@playwright/test";
import { clickCell, openApp, ribbonButton } from "./helpers";

// クイックアクセスツールバー（リボンの下のアイコンだけのボタン）と、リボンを隠す仕組み
const bar = (page: Page) => page.getByRole("toolbar", { name: "クイックアクセスツールバー" });
const names = (page: Page) => bar(page).getByRole("button").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
const menu = (page: Page) => page.getByRole("menu", { name: "クイックアクセスツールバーのメニュー" });
const panel = (page: Page) => page.locator("#ribbon-panel");

test("初めは保存・元に戻す・やり直す。押すとリボンと同じ操作をし、使えないときは押せない", async ({ page }) => {
  await openApp(page);
  expect(await names(page)).toEqual(["保存", "元に戻す", "やり直す"]);
  const undo = bar(page).getByRole("button", { name: "元に戻す" });
  await expect(undo).toBeDisabled();
  // アイコンだけなので、マウスを当てると名前が出る
  await expect(bar(page).getByRole("button", { name: "保存" })).toHaveAttribute("title", /^保存：/);

  await page.keyboard.type("abc");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("cell-editor")).toHaveClass(/idle/);
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(bar(page).getByRole("button", { name: "やり直す" })).toBeEnabled();
});

test("リボンのボタンを右クリックして足す・外す。押せないボタンでも足せる。開き直しても覚えている", async ({ page }) => {
  await openApp(page);
  await (await ribbonButton(page, "コピー")).click({ button: "right" });
  await menu(page).getByRole("menuitem", { name: "クイックアクセスツールバーに追加" }).click();
  expect(await names(page)).toEqual(["保存", "元に戻す", "やり直す", "コピー"]);

  // 押せない「行と列を入れ替え」以外のボタン（表示倍率の 100% は押せる）。押せない「すべて表示」を足す
  const clear = await ribbonButton(page, "すべて表示");
  await expect(clear).toBeDisabled();
  await clear.click({ button: "right", force: true });
  await menu(page).getByRole("menuitem", { name: "クイックアクセスツールバーに追加" }).click();
  expect(await names(page)).toEqual(["保存", "元に戻す", "やり直す", "コピー", "すべて表示"]);

  // すでにあるボタンをリボンで右クリックすると、外すメニューになる
  await (await ribbonButton(page, "元に戻す")).click({ button: "right", force: true });
  await menu(page).getByRole("menuitem", { name: "クイックアクセスツールバーから削除" }).click();
  expect(await names(page)).toEqual(["保存", "やり直す", "コピー", "すべて表示"]);

  await openApp(page);
  expect(await names(page)).toEqual(["保存", "やり直す", "コピー", "すべて表示"]);
});

test("ツールバーのボタンを右クリックして、左右へ移す・外す（端では移せない）。Shift+F10 でもメニューが出る", async ({ page }) => {
  await openApp(page);
  // 初めは保存も押せないが、右クリックのメニューは出る
  await bar(page).getByRole("button", { name: "保存" }).click({ button: "right", force: true });
  await expect(menu(page).getByRole("menuitem", { name: "左へ移動" })).toBeDisabled();
  await menu(page).getByRole("menuitem", { name: "右へ移動" }).click();
  expect(await names(page)).toEqual(["元に戻す", "保存", "やり直す"]);

  await (await ribbonButton(page, "コピー")).click({ button: "right" });
  await menu(page).getByRole("menuitem", { name: "クイックアクセスツールバーに追加" }).click();
  await bar(page).getByRole("button", { name: "コピー" }).focus();
  await page.keyboard.press("Shift+F10");
  await menu(page).getByRole("menuitem", { name: "クイックアクセスツールバーから削除" }).click();
  await bar(page).getByRole("button", { name: "保存" }).click({ button: "right", force: true });
  await menu(page).getByRole("menuitem", { name: "クイックアクセスツールバーから削除" }).click();
  expect(await names(page)).toEqual(["元に戻す", "やり直す"]);

  // 押せない「やり直す」も右クリックで動かせる
  await bar(page).getByRole("button", { name: "やり直す" }).click({ button: "right", force: true });
  await expect(menu(page).getByRole("menuitem", { name: "右へ移動" })).toBeDisabled();
  await menu(page).getByRole("menuitem", { name: "左へ移動" }).click();
  expect(await names(page)).toEqual(["やり直す", "元に戻す"]);
});

test("ドラッグで並べ替える", async ({ page }) => {
  await openApp(page);
  await (await ribbonButton(page, "コピー")).click({ button: "right" });
  await menu(page).getByRole("menuitem", { name: "クイックアクセスツールバーに追加" }).click();
  const from = (await bar(page).getByRole("button", { name: "コピー" }).boundingBox())!;
  const to = (await bar(page).getByRole("button", { name: "保存" }).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 4, to.y + to.height / 2, { steps: 5 });
  await page.mouse.up();
  expect(await names(page)).toEqual(["コピー", "保存", "元に戻す", "やり直す"]);
});

test("12個までしか入らない。超えて足そうとすると理由を出す", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "inoshika.quickAccess",
      JSON.stringify(["save", "undo", "redo", "copy", "cut", "paste", "find", "zoomIn", "zoomOut", "zoomReset", "newTable", "addRows"]),
    );
  });
  await openApp(page);
  await expect(bar(page).getByRole("button")).toHaveCount(12);
  await (await ribbonButton(page, "列の設定")).click({ button: "right" });
  await menu(page).getByRole("menuitem", { name: "クイックアクセスツールバーに追加" }).click();
  await expect(page.getByTestId("error")).toContainText("クイックアクセスツールバーに入れられるのは12個までです");
  await expect(bar(page).getByRole("button")).toHaveCount(12);
});

test("リボンを隠すと、タブの行とツールバーだけになる。開き直しても隠したまま", async ({ page }) => {
  await openApp(page);
  await expect(panel(page)).toBeVisible();
  await page.getByRole("button", { name: "リボンを隠す" }).click();
  await expect(panel(page)).toBeHidden();
  await expect(bar(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "リボンを表示" })).toHaveAttribute("aria-expanded", "false");

  await openApp(page);
  await expect(panel(page)).toBeHidden();
  await page.getByRole("button", { name: "リボンを表示" }).click();
  await expect(panel(page)).toBeVisible();
});

test("隠しているときにタブを押すと重ねて出し、ボタンを押す・外を押す・Esc で隠れる。表は動かない", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "リボンを隠す" }).click();
  const grid = page.getByRole("grid", { name: "表" });
  const before = (await grid.boundingBox())!;

  await page.getByRole("tab", { name: "表示" }).click();
  await expect(panel(page)).toBeVisible();
  expect((await grid.boundingBox())!.y).toBe(before.y);
  await page.getByRole("toolbar", { name: "メニュー" }).getByRole("button", { name: "拡大", exact: true }).click();
  await expect(panel(page)).toBeHidden();
  await expect(page.getByTestId("zoom-value")).toHaveText("110%");

  await page.getByRole("tab", { name: "ホーム" }).click();
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();

  await page.getByRole("tab", { name: "ホーム" }).click();
  await expect(panel(page)).toBeVisible();
  await clickCell(page, 2, 1, [120, 120, 120]);
  await expect(panel(page)).toBeHidden();
});

test("タブのダブルクリックと ⌘F1（Windows は Ctrl+F1）で、隠す・表示するを切り替える", async ({ page }) => {
  await openApp(page);
  await page.getByRole("tab", { name: "挿入" }).dblclick();
  await expect(panel(page)).toBeHidden();
  await page.getByRole("tab", { name: "挿入" }).dblclick();
  await expect(panel(page)).toBeVisible();

  await page.keyboard.press("ControlOrMeta+F1");
  await expect(panel(page)).toBeHidden();
  await page.keyboard.press("ControlOrMeta+F1");
  await expect(panel(page)).toBeVisible();
});
