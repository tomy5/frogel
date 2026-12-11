import { expect, test, type Page } from "@playwright/test";
import { activeTable, cellText, clickCell, csv, importCsv, openApp, openSaved, ribbonButton, saveBook, waitForGridDrawn } from "./helpers";

// テーブルを読み取り専用にすると、値・行・列を変える操作を止める（意図しない変更や削除を防ぐ）。いつでも解除できる
const DATA = "支店,金額\n東京,1200\n大阪,300\n東京,800\n";
const W = [120, 120];
const MESSAGE = "「売上」は読み取り専用なので変更できません。サイドバーでテーブルを右クリックし、「読み取り専用を解除」を押すと解除できます";

const column = (page: Page, col: number, rows: number) => Promise.all(Array.from({ length: rows }, (_, r) => cellText(page, r, col)));
const notice = (page: Page) => page.getByTestId("notice");
const list = (page: Page) => page.getByRole("navigation", { name: "テーブル" });

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("売上.csv", DATA));
  await waitForGridDrawn(page);
});

/** 左の一覧でテーブルを右クリックし、「読み取り専用にする」か「読み取り専用を解除」を押す（リボンにはボタンを置かない） */
async function toggleReadOnly(page: Page) {
  await list(page).getByRole("button", { name: /売上/ }).click({ button: "right" });
  await page.getByRole("menu", { name: "テーブルのメニュー" }).getByRole("menuitem", { name: /^読み取り専用(にする|を解除)$/ }).click();
}

test("一覧の右クリックで読み取り専用にすると、入力・Delete・貼り付け・並べ替えを止めて理由を出す。下の欄の「解除」で戻る", async ({ page }) => {
  await toggleReadOnly(page);
  await expect(notice(page)).toHaveText("「売上」を読み取り専用にしました");
  await expect(list(page).getByTestId("table-lock")).toHaveCount(1);
  await expect(page.getByTestId("read-only")).toContainText("読み取り専用");

  await clickCell(page, 0, 1, W);
  await page.keyboard.type("5");
  await expect(notice(page)).toHaveText(MESSAGE);
  await expect(page.getByTestId("cell-editor")).toHaveClass(/\bidle\b/);
  await page.keyboard.press("Delete");
  await page.evaluate(() => window.__frogel!.grid!.pasteText("9"));
  await page.keyboard.press("ControlOrMeta+Alt+KeyO");
  await expect(notice(page)).toContainText("読み取り専用なので変更できません");
  expect(await column(page, 1, 3)).toEqual(["1200", "300", "800"]);
  // 行の追加はボタンが押せない
  await expect(await ribbonButton(page, "下に行を追加")).toBeDisabled();
  await expect(page.getByTestId("table-size")).toHaveText("3行 × 2列");

  // 絞り込み（見た目だけの操作）はできる
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  await page.getByTestId("filter-popover").getByRole("checkbox", { name: /大阪/ }).uncheck();
  await page.getByTestId("filter-apply").click();
  await expect(page.getByTestId("table-size")).toContainText("2 / 3行を表示");
  await page.getByTestId("filter-clear-all").click();

  await page.getByTestId("read-only").getByRole("button", { name: "解除" }).click();
  await expect(notice(page)).toHaveText("「売上」の読み取り専用を解除しました");
  await expect(page.getByTestId("read-only")).toHaveCount(0);
  await expect(list(page).getByTestId("table-lock")).toHaveCount(0);
  await clickCell(page, 0, 1, W);
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("5");
});

test("読み取り専用にする前の変更は、元に戻すことも止める", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("5");
  await toggleReadOnly(page);
  await page.keyboard.press("ControlOrMeta+KeyZ");
  await expect(page.getByRole("alert")).toContainText("「売上」は読み取り専用なので、「セルの編集」を元に戻せません");
  expect(await cellText(page, 0, 1)).toBe("5");
});

test("左の一覧の右クリックで切り替えられる。読み取り専用のテーブルは、確かめてから削除できる", async ({ page }) => {
  const item = list(page).getByRole("button", { name: /売上/ });
  await item.click({ button: "right" });
  await page.getByRole("menu", { name: "テーブルのメニュー" }).getByRole("menuitem", { name: "読み取り専用にする" }).click();
  await expect(list(page).getByTestId("table-lock")).toHaveCount(1);

  await item.click({ button: "right" });
  await expect(page.getByRole("menu", { name: "テーブルのメニュー" }).getByRole("menuitem", { name: "読み取り専用を解除" })).toBeVisible();
  await page.getByRole("menu", { name: "テーブルのメニュー" }).getByRole("menuitem", { name: "テーブルを削除" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("テーブル「売上」は読み取り専用です。それでも削除しますか？");
  await dialog.getByRole("button", { name: "やめる" }).click();
  await expect(activeTable(page)).toHaveText("売上");
});

test("読み取り専用のテーブルは、名前を変えられない（入力欄を開かずに理由を出す）", async ({ page }) => {
  const item = list(page).getByRole("button", { name: /売上/ });
  const nameInput = page.getByRole("textbox", { name: "テーブル名の変更" });
  await toggleReadOnly(page);
  await item.dblclick();
  await expect(nameInput).toHaveCount(0);
  await expect(notice(page)).toHaveText(MESSAGE);
  await item.click({ button: "right" });
  await page.getByRole("menu", { name: "テーブルのメニュー" }).getByRole("menuitem", { name: "名前を変更" }).click();
  await expect(nameInput).toHaveCount(0);
  await expect(activeTable(page)).toHaveText("売上");
  // 解除すれば変えられる
  await toggleReadOnly(page);
  await item.dblclick();
  await expect(nameInput).toBeVisible();
});

test("読み取り専用の設定は .frogel に残り、開き直しても読み取り専用のまま", async ({ page }) => {
  await toggleReadOnly(page);
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "unsaved");
  const saved = await saveBook(page);
  await openSaved(page, saved);
  await expect(page.getByTestId("read-only")).toBeVisible();
  await expect(list(page).getByTestId("table-lock")).toHaveCount(1);
});
