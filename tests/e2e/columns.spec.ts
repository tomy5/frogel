import { expect, test, type Page } from "@playwright/test";
import { SMALL_CSV, cellText, clickCell, csv, importCsv, openApp, openBook, saveBook, waitForGridDrawn, activeTable, ribbonButton } from "./helpers";

const W = [120, 160, 160, 120];

async function clickHeader(page: Page, col: number, widths = W) {
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const left = widths.slice(0, col).reduce((a, b) => a + b, 0);
  await page.mouse.click(box.x + 48 + left + widths[col]! / 2, box.y + 22);
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, SMALL_CSV);
  await waitForGridDrawn(page);
});

test("見出しを押すと列の設定が開き、列名を変えられる", async ({ page }) => {
  await clickHeader(page, 1);
  const panel = page.getByRole("complementary", { name: "列の設定" });
  await expect(panel).toBeVisible();
  const name = panel.getByRole("textbox", { name: "列名" });
  await expect(name).toHaveValue("支店");

  await name.fill("日付");
  await name.press("Enter");
  await expect(panel.getByRole("alert")).toHaveText("同じ名前の列がすでにあります：「日付」");
  await expect(name).toHaveValue("支店");

  await name.fill("拠点");
  await name.press("Enter");
  await expect((await ribbonButton(page, "元に戻す"))).toHaveAttribute("title", /列の設定の変更/);
  await panel.getByRole("button", { name: "列の設定を閉じる" }).click();
  await expect(panel).toBeHidden();
});

test("型を変えると、空値になる行の数を確かめてから変える", async ({ page }) => {
  await clickHeader(page, 2);
  const panel = page.getByRole("complementary", { name: "列の設定" });
  await panel.getByRole("combobox", { name: "型" }).selectOption("number");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("5行の値が数値として読めないため、空値になります");
  await dialog.getByRole("button", { name: "やめる" }).click();
  await expect(panel.getByRole("combobox", { name: "型" })).toHaveValue("text");

  // 支店を選択肢にする（失敗はないので確認なしで変わる）
  await clickHeader(page, 1);
  await panel.getByRole("combobox", { name: "型" }).selectOption("choice");
  await expect(panel.getByRole("textbox", { name: "選択肢の名前" })).toHaveCount(3);
  await expect.poll(() => cellText(page, 0, 1)).toBe("東京");
});

test("数値の表示の形式を変える", async ({ page }) => {
  await clickHeader(page, 3);
  const panel = page.getByRole("complementary", { name: "列の設定" });
  await panel.getByRole("combobox", { name: "小数の桁数" }).selectOption("2");
  await expect.poll(() => cellText(page, 0, 3)).toBe("9,600.00");
  // 画面の状態は計算エンジンの返事で変わるので、押してから待つ
  const thousands = panel.getByRole("checkbox", { name: "3桁ごとに区切る（1,234）" });
  await thousands.click();
  await expect(thousands).not.toBeChecked();
  await expect.poll(() => cellText(page, 0, 3)).toBe("9600.00");
});

test("選択肢を足し、使われている選択肢は確かめてから消す", async ({ page }) => {
  await clickHeader(page, 1);
  const panel = page.getByRole("complementary", { name: "列の設定" });
  await panel.getByRole("combobox", { name: "型" }).selectOption("choice");
  await panel.getByRole("button", { name: "選択肢を追加" }).click();
  await expect(panel.getByRole("textbox", { name: "選択肢の名前" })).toHaveCount(4);

  await panel.getByRole("button", { name: "「大阪」を削除" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("「大阪」は2行で使われています");
  await dialog.getByRole("button", { name: "削除する" }).click();
  await expect.poll(() => cellText(page, 1, 1)).toBe("");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => cellText(page, 1, 1)).toBe("大阪");
});

test("列の追加・固定・削除", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await (await ribbonButton(page, "右に列を追加")).click();
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 5列");
  const panel = page.getByRole("complementary", { name: "列の設定" });
  await expect(panel.getByRole("textbox", { name: "列名" })).toHaveValue("列5");

  await panel.getByRole("button", { name: "この列まで固定" }).click();
  await expect(panel).toContainText("左から2列を固定しています");

  await panel.getByRole("button", { name: "この列を削除" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "削除する" }).click();
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
});

test("テーブル名を変え、テーブルを削除して元に戻す", async ({ page }) => {
  const list = page.getByRole("navigation", { name: "テーブル" });
  const rename = async (from: RegExp, to: string) => {
    await list.getByRole("button", { name: from }).click({ button: "right" });
    await page.getByRole("menu", { name: "テーブルのメニュー" }).getByRole("menuitem", { name: "名前を変更" }).click();
    const input = list.getByRole("textbox", { name: "テーブル名の変更" });
    await input.fill(to);
    await input.press("Enter");
  };
  // 同じ名前のテーブルがあれば、理由を出して元の名前のままにする
  await page.getByRole("button", { name: "新しいテーブル" }).click();
  await expect(activeTable(page)).toHaveText("テーブル1");
  await rename(/テーブル1/, "sales-small");
  await expect(page.getByRole("alert")).toContainText("同じ名前のテーブルがすでにあります：「sales-small」");
  await expect(activeTable(page)).toHaveText("テーブル1");

  await rename(/sales-small/, "12月の売上");
  await expect(page.getByRole("button", { name: /12月の売上$/ })).toBeVisible();

  await page.getByRole("button", { name: /12月の売上$/ }).click({ button: "right" });
  await page.getByRole("menu", { name: "テーブルのメニュー" }).getByRole("menuitem", { name: "テーブルを削除" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "削除する" }).click();
  await expect(page.getByRole("button", { name: /12月の売上/ })).toBeHidden();
  await (await ribbonButton(page, "元に戻す")).click();
  await expect(page.getByRole("button", { name: /12月の売上$/ })).toBeVisible();
});

test("自動では保存せず、「保存」を押すと名前を付けて保存され、「開く」から開ける", async ({ page }) => {
  const status = page.getByTestId("save-status");
  // CSV を新しいブックとして開いただけでは、ブラウザの中にはまだ保存していない
  await expect(status).toBeEmpty();
  await clickCell(page, 0, 1, W);
  await page.keyboard.type("仙台");
  await page.keyboard.press("Enter");
  await expect(status).toHaveText("保存していない変更があります");
  await expect.poll(() => cellText(page, 0, 1)).toBe("仙台");
  // 初めての保存では名前を聞く
  await saveBook(page, "売上ブック");
  await expect(status).toHaveText("保存済み");
  await expect(page.getByTestId("book-name")).toHaveText("売上ブック");

  // 保存したあとの変更は、⌘S（Ctrl+S）で上書きする。入力中のセルも確定してから保存する
  await clickCell(page, 1, 1, W);
  await page.keyboard.type("札幌");
  await expect(status).toHaveText("保存済み");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status).toHaveText("保存済み");
  await expect.poll(() => cellText(page, 1, 1)).toBe("札幌");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // 保存しなかった変更は消える（ブラウザの再読み込みボタンでは、ブラウザが確かめる）
  await clickCell(page, 2, 1, W);
  await page.keyboard.type("那覇");
  await page.keyboard.press("Enter");
  await expect(status).toHaveText("保存していない変更があります");
  const dialog = page.waitForEvent("dialog");
  const reloaded = page.reload();
  expect((await dialog).type()).toBe("beforeunload");
  await (await dialog).accept();
  await reloaded;
  await expect(page.getByText("計算エンジン：準備完了")).toBeVisible();

  // 開き直すと、いつも新しいブック。保存したブックは「開く」から開く
  await expect(page.getByTestId("book-name")).toHaveText("ブック1");
  await openBook(page, "売上ブック");
  await expect(page.getByTestId("restore-time")).toBeVisible();
  await expect(activeTable(page)).toHaveText("sales-small");
  await expect.poll(() => cellText(page, 0, 1)).toBe("仙台");
  expect(await cellText(page, 1, 1)).toBe("札幌");
  expect(await cellText(page, 2, 1)).toBe("東京");
  expect(await cellText(page, 0, 3)).toBe("9,600");
});

test("日時の列：時刻付きの CSV は日時の列になり、表示の形を変えられる。日付にすると時刻が消える数を確かめる", async ({ page }) => {
  await importCsv(page, csv("受付.csv", "受付日時,件名\n2026/12/5 9:05,問い合わせ\n2026-12-06 18:30:15,見積\n"));
  await waitForGridDrawn(page);
  const widths = [160, 160];
  await expect.poll(() => cellText(page, 0, 0)).toBe("2026/12/05 09:05");
  expect(await cellText(page, 1, 0)).toBe("2026/12/06 18:30");

  await clickHeader(page, 0, widths);
  const panel = page.getByRole("complementary", { name: "列の設定" });
  const type = panel.getByRole("combobox", { name: "型" });
  await expect(type).toHaveValue("datetime");
  await expect(type.locator("option:checked")).toHaveText("日時");
  await panel.getByRole("combobox", { name: "日時の形" }).selectOption({ label: "2026/12/05 09:30:15" });
  await expect.poll(() => cellText(page, 1, 0)).toBe("2026/12/06 18:30:15");

  // 入力：時刻を書き換える。型に合わない値は理由を出す
  await clickCell(page, 0, 0, widths);
  await page.keyboard.type("2026/12/7 8:00");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("2026/12/07 08:00:00");
  await clickCell(page, 0, 0, widths);
  await page.keyboard.type("あした");
  await page.keyboard.press("Enter");
  await expect(page.locator(".edit-error")).toContainText("日時として読めません：「あした」（例：2026/12/5 14:30）");
  await page.keyboard.press("Escape");

  // 日付にする：時刻が消える行の数を先に知らせる
  await clickHeader(page, 0, widths);
  await type.selectOption("date");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("2行の値の時刻が消え、日付だけが残ります");
  await dialog.getByRole("button", { name: "日付に変更する" }).click();
  await expect.poll(() => cellText(page, 1, 0)).toBe("2026/12/06");
});
