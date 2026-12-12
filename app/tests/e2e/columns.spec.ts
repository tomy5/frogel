import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { SMALL_CSV, cellText, clickCell, csv, importCsv, openApp, openSaved, saveBook, waitForGridDrawn, activeTable, ribbonButton } from "./helpers";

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

test("数値の列でも、列名を変える入力欄は左揃え", async ({ page }) => {
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  // 4列目（金額）は数値の列で、値は右揃え
  await page.mouse.dblclick(box.x + 48 + 120 + 160 + 160 + 60, box.y + 36);
  const input = page.getByRole("textbox", { name: "列名の変更" });
  await expect(input).toHaveValue("金額");
  await expect(input).toHaveCSS("text-align", "left");
  await page.keyboard.press("Escape");
});

test("列の見出しをダブルクリックすると、その場で列名を変えられる。Esc でやめ、同じ名前なら理由を出す", async ({ page }) => {
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const headerAt = (col: number) => ({ x: box.x + 48 + W.slice(0, col).reduce((a, b) => a + b, 0) + W[col]! / 2, y: box.y + 36 });
  const input = page.getByRole("textbox", { name: "列名の変更" });
  const panelName = page.getByRole("complementary", { name: "列の設定" }).getByRole("textbox", { name: "列名" });

  // ダブルクリックで、今の名前を選んだ入力欄が見出しの上に出る
  await page.mouse.dblclick(headerAt(1).x, headerAt(1).y);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("支店");
  const inputBox = (await input.boundingBox())!;
  expect(inputBox.x).toBeGreaterThanOrEqual(box.x + 48 + 120 - 1);
  expect(inputBox.x + inputBox.width).toBeLessThanOrEqual(box.x + 48 + 120 + 160 + 1);
  expect(inputBox.y).toBeGreaterThan(box.y + 20);
  expect(inputBox.y + inputBox.height).toBeLessThan(box.y + 48);
  // 開いたときは全部を選ばず、カーソルは名前の右端。打った文字は後ろに足される
  await page.keyboard.type("A");
  await expect(input).toHaveValue("支店A");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("拠点");
  await page.keyboard.press("Enter");
  await expect(input).toBeHidden();
  await expect(panelName).toHaveValue("拠点");
  await expect((await ribbonButton(page, "元に戻す"))).toHaveAttribute("title", /列の設定の変更/);

  // Esc でやめると、名前は変わらない
  await page.mouse.dblclick(headerAt(1).x, headerAt(1).y);
  await page.keyboard.type("店舗");
  await page.keyboard.press("Escape");
  await expect(input).toBeHidden();
  await expect(panelName).toHaveValue("拠点");

  // ほかの列と同じ名前なら、理由を出して元の名前のまま
  await page.mouse.dblclick(headerAt(1).x, headerAt(1).y);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("日付");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("同じ名前の列がすでにあります：「日付」");
  await expect(panelName).toHaveValue("拠点");
});

test("見出しの列名の入力欄で Tab・Shift+Tab を押すと、名前を決めて隣の列の入力欄へ移る。最後の列で Tab を押すと列が増える", async ({ page }) => {
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const input = page.getByRole("textbox", { name: "列名の変更" });

  // 1列目から Tab で右隣へ。カーソルは名前の右端
  await page.mouse.dblclick(box.x + 48 + 60, box.y + 36);
  await expect(input).toHaveValue("日付");
  await page.keyboard.press("Tab");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("支店");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("拠点");
  await page.keyboard.press("Tab");
  await expect(input).toHaveValue("商品");
  // Shift+Tab で左隣へ戻ると、決めた名前になっている
  await page.keyboard.press("Shift+Tab");
  await expect(input).toHaveValue("拠点");

  // 同じ名前の列があれば、移らずに理由を出す（入力欄は開いたまま）
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("日付");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("contentinfo").getByRole("alert")).toContainText("同じ名前の列がすでにあります：「日付」");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("日付");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("拠点");

  // 最後の列（金額）で Tab を押すと、右に列が増え、その列の入力欄へ移る（ほかの列と同じく、カーソルは仮の名前の右端）
  await page.keyboard.press("Tab");
  await expect(input).toHaveValue("商品");
  await page.keyboard.press("Tab");
  await expect(input).toHaveValue("金額");
  await page.keyboard.press("Tab");
  await expect(page.getByText(/行 × 5列/)).toBeVisible();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("列5");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("メモ");
  // 足した列でまた Tab を押すと、もう1列増える
  await page.keyboard.press("Tab");
  await expect(page.getByText(/行 × 6列/)).toBeVisible();
  await expect(input).toHaveValue("列6");
  await page.keyboard.press("Shift+Tab");
  await expect(input).toHaveValue("メモ");

  // Esc でやめても、足した列は残る
  await page.keyboard.press("Escape");
  await expect(input).toBeHidden();
  await expect(page.getByText(/行 × 6列/)).toBeVisible();

  // 左端で Shift+Tab を押すと閉じる（足した列へ移ったときに右へスクロールしているので、左端へ戻してから）
  await page.getByRole("grid", { name: "表" }).press("Home");
  await page.mouse.dblclick(box.x + 48 + 60, box.y + 36);
  await expect(input).toHaveValue("日付");
  await page.keyboard.press("Shift+Tab");
  await expect(input).toBeHidden();
});

test("エラーは下の欄に出し、表をずらさない。「×」で閉じる", async ({ page }) => {
  const gridBox = async () => (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const before = await gridBox();
  const box = before;
  await page.mouse.dblclick(box.x + 48 + 120 + 80, box.y + 36);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("日付");
  await page.keyboard.press("Enter");
  const error = page.getByRole("contentinfo").getByRole("alert");
  await expect(error).toHaveText("同じ名前の列がすでにあります：「日付」");
  await expect(error.locator(".statusbar-error-text")).toHaveAttribute("title", "同じ名前の列がすでにあります：「日付」");
  // 表の上下の位置と高さは変わらない（幅は、見出しを押して開いた列の設定のパネルの分だけ変わる）
  const after = await gridBox();
  expect({ y: after.y, height: after.height }).toEqual({ y: before.y, height: before.height });
  await error.getByRole("button", { name: "エラーを閉じる" }).click();
  await expect(error).toBeHidden();
});

test("右クリックの「列名を変更」と、「操作を探す」からも列名を変えられる", async ({ page }) => {
  const input = page.getByRole("textbox", { name: "列名の変更" });
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await page.mouse.click(box.x + 48 + 120 + 160 + 80, box.y + 36, { button: "right" });
  await page.getByRole("menu", { name: "列のメニュー" }).getByRole("menuitem", { name: "列名を変更" }).click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("商品");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("品名");
  await page.keyboard.press("Enter");
  await expect(input).toBeHidden();
  await clickHeader(page, 2);
  await expect(page.getByRole("complementary", { name: "列の設定" }).getByRole("textbox", { name: "列名" })).toHaveValue("品名");

  // 選んでいるセルの列の名前を、操作を探すから変える
  await clickCell(page, 0, 3, W);
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("列名を変更");
  await page.keyboard.press("Enter");
  await expect(input).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("売上金額");
  await page.keyboard.press("Enter");
  await expect(input).toBeHidden();
  await clickHeader(page, 3);
  await expect(page.getByRole("complementary", { name: "列の設定" }).getByRole("textbox", { name: "列名" })).toHaveValue("売上金額");
});

test("型を変えると、空値になる行の数を確かめてから変える", async ({ page }) => {
  await clickHeader(page, 2);
  const panel = page.getByRole("complementary", { name: "列の設定" });
  await panel.getByRole("radio", { name: "数値" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("5行の値が数値として読めないため、空値になります");
  // 確かめる窓は、外を押しても閉じない（押し損ねて取りやめにならないように）
  await page.mouse.click(5, 5);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "やめる" }).click();
  await expect(panel.getByRole("radio", { name: "テキスト" })).toBeChecked();

  // 支店を選択肢にする（失敗はないので確認なしで変わる）
  await clickHeader(page, 1);
  await panel.getByRole("radio", { name: "選択肢" }).click();
  await expect(panel.getByRole("textbox", { name: "選択肢の名前" })).toHaveCount(3);
  await expect.poll(() => cellText(page, 0, 1)).toBe("東京");
});

test("数値の表示の形式を変える", async ({ page }) => {
  await clickHeader(page, 3);
  const panel = page.getByRole("complementary", { name: "列の設定" });
  await panel.getByRole("combobox", { name: "小数の桁数" }).selectOption("2");
  await expect.poll(() => cellText(page, 0, 3)).toBe("9600.00");
  // 初めは区切らない。画面の状態は計算エンジンの返事で変わるので、押してから待つ
  const thousands = panel.getByRole("checkbox", { name: "3桁ごとに区切る（1,234）" });
  await thousands.click();
  await expect(thousands).toBeChecked();
  await expect.poll(() => cellText(page, 0, 3)).toBe("9,600.00");
  // 指数で表示：小数の桁数は仮数の桁数。桁区切りは付けない
  const exponent = panel.getByTestId("exponent-format");
  await exponent.click();
  await expect(exponent).toBeChecked();
  await expect.poll(() => cellText(page, 0, 3)).toBe("9.60E+03");
  await exponent.click();
  await expect(exponent).not.toBeChecked();
  await expect.poll(() => cellText(page, 0, 3)).toBe("9,600.00");
  // % で表示するあいだは、指数で表示のチェックを出さない
  await panel.getByTestId("percent-format").click();
  await expect(exponent).toHaveCount(0);
});

test("選択肢を足し、使われている選択肢は確かめてから消す", async ({ page }) => {
  await clickHeader(page, 1);
  const panel = page.getByRole("complementary", { name: "列の設定" });
  await panel.getByRole("radio", { name: "選択肢" }).click();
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

test("選択肢の色は、色の見本を押して選ぶ。キーボードでも選べ、Esc や外を押すと何も変えずに閉じる", async ({ page }) => {
  await clickHeader(page, 1);
  const panel = page.getByRole("complementary", { name: "列の設定" });
  await panel.getByRole("radio", { name: "選択肢" }).click();
  // 色のボタンには文字を出さず、読み上げの名前だけに色の名前を持つ
  const tokyo = panel.getByRole("button", { name: /^「東京」の色：/ });
  await expect(tokyo).toHaveAccessibleName("「東京」の色：青");
  await expect(tokyo).toHaveText("");
  await expect(tokyo).not.toHaveAttribute("title");

  // マウス：押すと8色の見本が出て、今の色に印が付く。見本を押すとその色になり、窓を閉じる
  await tokyo.click();
  const picker = page.getByRole("dialog", { name: "「東京」の色" });
  await expect(picker.getByRole("radio")).toHaveCount(8);
  await expect(picker.getByRole("radio", { name: "青", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(picker.getByRole("radio", { name: "青", exact: true })).toBeFocused();
  await picker.getByRole("radio", { name: "紫", exact: true }).click();
  await expect(picker).toBeHidden();
  await expect(tokyo).toHaveAccessibleName("「東京」の色：紫");
  await expect(tokyo).toBeFocused();

  // キーボード：Enter で開き、矢印で動いて Enter で選ぶ（紫の右は青緑）
  await page.keyboard.press("Enter");
  await expect(picker.getByRole("radio", { name: "紫", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  await expect(tokyo).toHaveAccessibleName("「東京」の色：青緑");

  // Esc と外を押したときは変えない
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(tokyo).toBeFocused();
  await expect(panel).toBeVisible();
  await tokyo.click();
  await panel.getByRole("heading").first().click();
  await expect(picker).toBeHidden();
  await expect(tokyo).toHaveAccessibleName("「東京」の色：青緑");

  // 保存して開き直しても残る
  const saved = await saveBook(page);
  // 新しいページで開き直す（「新規」は新しいタブで開くので、同じタブを読み込み直す）
  await openApp(page);
  await expect(page.getByTestId("book-name")).toHaveCount(0);
  await openSaved(page, saved);
  await waitForGridDrawn(page);
  await clickHeader(page, 1);
  await expect(panel.getByRole("button", { name: /^「東京」の色：/ })).toHaveAccessibleName("「東京」の色：青緑");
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

test("リボンの「列を固定」で選んでいる列までを固定し、もう一度押すと解除する。別の列なら固定する列を変える", async ({ page }) => {
  const notice = page.getByTestId("notice");
  await clickCell(page, 0, 1, W);
  const button = await ribbonButton(page, "列を固定");
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await button.click();
  await expect(notice).toHaveText("左から2列を固定しました");
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await clickCell(page, 0, 0, W);
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await button.click();
  await expect(notice).toHaveText("左から1列を固定しました");
  await button.click();
  await expect(notice).toHaveText("列の固定を解除しました");
  await expect(button).toHaveAttribute("aria-pressed", "false");

  // 画面に入りきらないときは、いま固定できている列の数も知らせる
  await page.setViewportSize({ width: 820, height: 620 });
  await page.evaluate(() => window.__frogel!.grid!.select({ anchor: { row: 0, col: 3 }, focus: { row: 0, col: 3 } }));
  await button.click();
  await expect(notice).toHaveText(/^左から4列を固定しました（画面に入りきらないので、いまは[123]列）$/);
  // 右端の空の列では押せない
  await page.evaluate(() => window.__frogel!.grid!.select({ anchor: { row: 0, col: 4 }, focus: { row: 0, col: 4 } }));
  await expect(button).toBeDisabled();
});

test("固定した列が画面に入りきらないときは、入りきる列までを固定し、ほかの列に入力できる", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 620 });
  await clickCell(page, 0, 3, W);
  await (await ribbonButton(page, "右に列を追加")).click();
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 5列");
  await page.evaluate(() => window.__frogel!.grid!.select({ anchor: { row: 0, col: 3 }, focus: { row: 0, col: 3 } }));
  const panel = page.getByRole("complementary", { name: "列の設定" });
  await panel.getByRole("button", { name: "この列まで固定" }).click();
  // 表の幅 580px に、3列目まで（440px）と残しておく 120px は入らない
  await expect(panel).toContainText("左から4列を固定しています（画面に入りきらないので、いまは2列）");

  // 固定していない列を選ぶと見えるところまでスクロールし、打っている文字がそのセルの場所に見える
  await page.evaluate(() => {
    const grid = window.__frogel!.grid!;
    grid.focus();
    grid.select({ anchor: { row: 1, col: 4 }, focus: { row: 1, col: 4 } });
  });
  await page.keyboard.type("555");
  const editorInCell = () =>
    page.evaluate(() => {
      const grid = window.__frogel!.grid!;
      const canvas = grid.canvas.getBoundingClientRect();
      const editor = document.querySelector(".cell-editor:not(.idle)")?.getBoundingClientRect();
      const fixed = grid.cellBox(1, 1);
      if (!editor || !fixed) return false;
      return editor.width > 50 && editor.left - canvas.left >= fixed.x + fixed.width - 2 && editor.right <= canvas.right;
    });
  await expect.poll(editorInCell).toBe(true);
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 1, 4)).toBe("555");

  // 広くなれば、設定した数まで固定する
  await page.setViewportSize({ width: 1500, height: 620 });
  await expect(panel).toContainText("左から4列を固定しています");
  await expect(panel).not.toContainText("画面に入りきらない");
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

test("自動では保存せず、「保存」を押すと .frogel のファイルをダウンロードし、「開く」から開ける", async ({ page }) => {
  const status = page.getByTestId("save-status");
  // CSV を新しいブックとして開いただけでは、保存していない変更はない
  await expect(status).toBeEmpty();
  await clickCell(page, 0, 1, W);
  await page.keyboard.type("仙台");
  await page.keyboard.press("Enter");
  await expect(status).toHaveText("保存していない変更があります");
  await expect.poll(() => cellText(page, 0, 1)).toBe("仙台");
  // ブックの名前は開いたファイルの名前。押しても名前の入力にはならない
  const bookName = page.getByTestId("book-name");
  await expect(bookName).toHaveText("sales-small");
  await bookName.click();
  await expect(page.getByRole("textbox", { name: "ブック名の変更" })).toHaveCount(0);
  const first = await saveBook(page);
  expect(first.name).toBe("sales-small.frogel");
  await expect(status).toHaveText("保存済み");

  // 保存したあとの変更は、⌘S（Ctrl+S）でもう一度ダウンロードする。入力中のセルも確定してから保存する
  await clickCell(page, 1, 1, W);
  await page.keyboard.type("札幌");
  await expect(status).toHaveText("保存済み");
  const downloading = page.waitForEvent("download");
  await page.keyboard.press("ControlOrMeta+s");
  const download = await downloading;
  await expect(status).toHaveText("保存済み");
  await expect.poll(() => cellText(page, 1, 1)).toBe("札幌");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const saved = { name: download.suggestedFilename(), mimeType: "application/octet-stream", buffer: readFileSync(await download.path()) };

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
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();

  // 開き直すと、いつも名前のない新しいブック。保存したファイルは「開く」から開く
  await expect(bookName).toHaveCount(0);
  await openSaved(page, saved);
  await expect(activeTable(page)).toHaveText("sales-small");
  await expect.poll(() => cellText(page, 0, 1)).toBe("仙台");
  expect(await cellText(page, 1, 1)).toBe("札幌");
  expect(await cellText(page, 2, 1)).toBe("東京");
  expect(await cellText(page, 0, 3)).toBe("9600");
});

test("日時の列：時刻付きの CSV は日時の列になり、表示の形を変えられる。ミリ秒まで持てる。日付にすると時刻が消える数を確かめる", async ({ page }) => {
  await importCsv(page, csv("受付.csv", "受付日時,件名\n2026/12/5 9:05,問い合わせ\n2026-12-06 18:30:15,見積\n"));
  await waitForGridDrawn(page);
  const widths = [160, 160];
  // 秒の入った値があるので、秒の見える形で開く
  await expect.poll(() => cellText(page, 0, 0)).toBe("2026-12-05 09:05:00");
  expect(await cellText(page, 1, 0)).toBe("2026-12-06 18:30:15");

  await clickHeader(page, 0, widths);
  const panel = page.getByRole("complementary", { name: "列の設定" });
  const type = panel.getByRole("radiogroup", { name: "型" });
  await expect(type.getByRole("radio", { checked: true })).toHaveAccessibleName("日時");
  // 形は ISO の書き方だけ。年月日と時刻・年・年月・時刻だけのまとまりに分けて並べる
  const pattern = panel.getByRole("combobox", { name: "日時の形" });
  await expect(pattern.locator("optgroup")).toHaveCount(3);
  await expect(pattern.locator("option")).toHaveText([
    "2026-12-05 09:30",
    "2026-12-05 09:30:15",
    "2026-12-05 09:30:15.250",
    "2026-12",
    "26-12",
    "2026",
    "26",
    "09:30:15.250",
    "09:30:15",
    "09:30",
  ]);
  await pattern.selectOption({ label: "2026-12-05 09:30" });
  await expect.poll(() => cellText(page, 1, 0)).toBe("2026-12-06 18:30");
  await pattern.selectOption({ label: "2026-12-05 09:30:15" });
  await expect.poll(() => cellText(page, 1, 0)).toBe("2026-12-06 18:30:15");
  // 時刻だけにしても、値の日付は残る（入力を始めると全部の値が出る）
  await pattern.selectOption({ label: "09:30" });
  await expect.poll(() => cellText(page, 1, 0)).toBe("18:30");
  await clickCell(page, 1, 0, widths);
  await page.keyboard.press("F2");
  await expect(page.getByTestId("cell-editor")).toHaveValue("2026-12-06 18:30:15");
  await page.keyboard.press("Escape");
  await clickHeader(page, 0, widths);
  await pattern.selectOption({ label: "2026-12-05 09:30:15" });

  // 入力：時刻を書き換える。型に合わない値は理由を出す
  await clickCell(page, 0, 0, widths);
  await page.keyboard.type("2026/12/7 8:00");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("2026-12-07 08:00:00");
  await clickCell(page, 0, 0, widths);
  await page.keyboard.type("あした");
  await page.keyboard.press("Enter");
  await expect(page.locator(".edit-error")).toContainText("日時として読めません：「あした」（例：2026/12/5 14:30）");
  await page.keyboard.press("Escape");

  // ミリ秒：入れた値は残り、ミリ秒の形にすると見える。ミリ秒より細かい値は理由を出して止める
  await clickCell(page, 1, 0, widths);
  await page.keyboard.type("2026-12-06 18:30:15.25");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 1, 0)).toBe("2026-12-06 18:30:15");
  await clickHeader(page, 0, widths);
  await pattern.selectOption({ label: "2026-12-05 09:30:15.250" });
  await expect.poll(() => cellText(page, 1, 0)).toBe("2026-12-06 18:30:15.250");
  expect(await cellText(page, 0, 0)).toBe("2026-12-07 08:00:00.000");
  await clickCell(page, 1, 0, widths);
  await page.keyboard.press("F2");
  await expect(page.getByTestId("cell-editor")).toHaveValue("2026-12-06 18:30:15.250");
  await page.keyboard.press("Escape");
  await clickCell(page, 1, 0, widths);
  await page.keyboard.type("2026-12-06 18:30:15.2501");
  await page.keyboard.press("Enter");
  await expect(page.locator(".edit-error")).toContainText("日時はミリ秒（秒の小数3桁）までしか持てないため、入れられません");
  await page.keyboard.press("Escape");

  // 日付にする：時刻が消える行の数を先に知らせる
  await clickHeader(page, 0, widths);
  await type.getByRole("radio", { name: "日付", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("2行の値の時刻が消え、日付だけが残ります");
  await dialog.getByRole("button", { name: "日付に変更する" }).click();
  await expect.poll(() => cellText(page, 1, 0)).toBe("2026-12-06");
});
