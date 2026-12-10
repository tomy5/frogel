import { expect, test, type Page } from "@playwright/test";
import {
  HEADER_HEIGHT,
  SMALL_CSV,
  cellCenter,
  cellText,
  clickCell,
  importCsv,
  openApp,
  openSaved,
  saveBook,
  selection,
  waitForGridDrawn,
  activeTable, ribbonButton } from "./helpers";

// 新しく作る列の幅と、右端の空の列の幅はどちらも 120
const W = [120, 120, 120, 120];

async function rightClick(page: Page, x: number, y: number) {
  await page.mouse.click(x, y, { button: "right" });
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 1列");
});

test("最初に入れた値で列の型が決まり、一番下の空の行に続けて入力できる", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await page.keyboard.type("1200");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("1200");
  await expect(page.getByTestId("notice")).toHaveText("「列1」を数値の列にしました（型は「列の設定」で変えられます）");

  // Enter で一番下の空の行へ移り、そのまま入力すると行が増える
  expect((await selection(page)).anchor).toEqual({ row: 1, col: 0 });
  await page.keyboard.type("300");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 1列");
  await expect.poll(() => cellText(page, 1, 0)).toBe("300");
  expect((await selection(page)).anchor).toEqual({ row: 2, col: 0 });

  // 型が決まった列には、型に合わない値は入らない
  await clickCell(page, 0, 0, W);
  await page.keyboard.type("千円");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("数値として読めません：「千円」");
});

test("一番下の空の行に続けて入力しても、前の行を上書きしない（古い表の情報があとから届いても選んだセルが戻らない）", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  const values = ["10", "20", "30", "40", "50", "60"];
  for (const [i, v] of values.entries()) {
    await page.keyboard.type(v);
    await page.keyboard.press("Enter");
    // 確定した値が見えたらすぐ次を打つ（画面の再描画より先に打つことがある）
    await expect.poll(() => cellText(page, i, 0)).toBe(v);
  }
  await expect(page.getByTestId("table-size")).toHaveText("6行 × 1列");
  for (const [i, v] of values.entries()) expect(await cellText(page, i, 0)).toBe(v);
});

test("数値の列は、小数の桁を列でいちばん長い桁にそろえて出す。値を消すと桁を数え直す", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await page.keyboard.type("20");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 1, 0)).toBe("20");
  // 小数を入れると、ほかの行も同じ桁で出る（入力した行より上の行も）
  await page.keyboard.type("1.2222");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 2, 0)).toBe("1.2222");
  await expect.poll(() => cellText(page, 0, 0)).toBe("1.0000");
  expect(await cellText(page, 1, 0)).toBe("20.0000");
  // 値そのものは変わらない（編集を始めると元の値）
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("F2");
  await expect(page.getByRole("textbox", { name: "セルの入力" })).toHaveValue("1");
  await page.keyboard.press("Escape");
  // 小数の値を消すと、元の桁に戻る
  await clickCell(page, 2, 0, W);
  await page.keyboard.press("Delete");
  await expect.poll(() => cellText(page, 0, 0)).toBe("1");
});

test("右端の空の列に入力すると列が増え、元に戻すと消える", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  await page.keyboard.type("2026/12/06");
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 2列");
  await expect.poll(() => cellText(page, 0, 1)).toBe("2026-12-06");
  await expect(page.getByTestId("notice")).toContainText("「列2」を日付の列にしました");
  expect((await selection(page)).anchor).toEqual({ row: 0, col: 2 });

  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 1列");
});

test("確定を待たずに続けて打っても、文字や Enter を落とさない。Tab のあとの Enter は次の行の始めの列へ", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  // 待たずに打つ（前のセルの確定の返事が届く前に、次のキーが届く）
  for (const [text, key] of [["10", "Tab"], ["20", "Enter"], ["30", "Tab"], ["40", "Enter"]] as const) {
    await page.keyboard.type(text);
    await page.keyboard.press(key);
  }
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 2列");
  for (const [r, c, v] of [[0, 0, "10"], [0, 1, "20"], [1, 0, "30"], [1, 1, "40"]] as const) {
    await expect.poll(() => cellText(page, r, c)).toBe(v);
  }
});

test("表より大きい範囲を貼り付けると、行と列が増えて型も決まる", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText("りんご\t100\nみかん\t200\nぶどう\t300"));
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.getByTestId("table-size")).toHaveText("3行 × 2列");
  await expect(page.getByTestId("notice")).toContainText("2列の型を値から決めました（列1：テキスト、列2：数値）");
  await expect.poll(() => cellText(page, 2, 1)).toBe("300");
});

test("右クリックのメニューで行や列を足したり消したりする", async ({ page }) => {
  // 2行2列にしておく
  await clickCell(page, 0, 0, W);
  await page.keyboard.type("A");
  await page.keyboard.press("Tab");
  await page.keyboard.type("B");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 2列");

  // セルの上で：下に行を挿入
  const cell = await cellCenter(page, 0, 0, W);
  await rightClick(page, cell.x, cell.y);
  const menu = page.getByRole("menu", { name: "セルのメニュー" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "行を削除" })).toBeEnabled();
  await menu.getByRole("menuitem", { name: "下に行を挿入" }).click();
  await expect(menu).toBeHidden();
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 2列");
  expect((await selection(page)).anchor.row).toBe(1);

  // 列の見出しの上で：左に列を挿入して、その列を削除
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await rightClick(page, box.x + 48 + 120 + 60, box.y + HEADER_HEIGHT / 2);
  const columnMenu = page.getByRole("menu", { name: "列のメニュー" });
  await columnMenu.getByRole("menuitem", { name: "左に列を挿入" }).click();
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 3列");
  await rightClick(page, box.x + 48 + 120 + 60, box.y + HEADER_HEIGHT / 2);
  await columnMenu.getByRole("menuitem", { name: "列を削除" }).click();
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 2列");
  await expect.poll(() => cellText(page, 0, 1)).toBe("B");

  // 足した空の行は表の一番下にあり、その下にも値がないので、一番下の空の行と同じく消せない。Esc で閉じる
  const rowMenu = page.getByRole("menu", { name: "行のメニュー" });
  await rightClick(page, box.x + 20, box.y + HEADER_HEIGHT + 28 + 14);
  await expect(rowMenu.getByRole("menuitem", { name: "行を削除" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(rowMenu).toBeHidden();
  await rightClick(page, box.x + 20, box.y + HEADER_HEIGHT + 2 * 28 + 14);
  await expect(rowMenu.getByRole("menuitem", { name: "行を削除" })).toBeDisabled();
  await page.keyboard.press("Escape");

  // 行番号の上で：値のある行の上に空の行を入れると、あいだの空の行なので消せる
  await rightClick(page, box.x + 20, box.y + HEADER_HEIGHT + 14);
  await rowMenu.getByRole("menuitem", { name: "上に行を挿入" }).click();
  await expect(page.getByTestId("table-size")).toHaveText("3行 × 2列");
  await rightClick(page, box.x + 20, box.y + HEADER_HEIGHT + 14);
  await rowMenu.getByRole("menuitem", { name: "行を削除" }).click();
  await expect(page.getByTestId("table-size")).toHaveText("2行 × 2列");
  await expect.poll(() => cellText(page, 0, 0)).toBe("A");
});

test("作ったばかりのテーブル（空の1行1列）には消せる行も列もないので、削除はオフ", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await expect(await ribbonButton(page, "行を削除")).toBeDisabled();
  await expect(await ribbonButton(page, "列を削除")).toBeDisabled();
  const cell = await cellCenter(page, 0, 0, W);
  await rightClick(page, cell.x, cell.y);
  const menu = page.getByRole("menu", { name: "セルのメニュー" });
  await expect(menu.getByRole("menuitem", { name: "行を削除" })).toBeDisabled();
  await expect(menu.getByRole("menuitem", { name: "列を削除" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  // 値を入れると消せる
  await clickCell(page, 0, 0, W);
  await page.keyboard.type("A");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("A");
  await clickCell(page, 0, 0, W);
  await expect(await ribbonButton(page, "行を削除")).toBeEnabled();
  await expect(await ribbonButton(page, "列を削除")).toBeEnabled();
});

test("すべての列は消せず、理由と代わりの方法を出す", async ({ page }) => {
  // 空の列はもともと消せないので、値を入れておく
  await clickCell(page, 0, 0, W);
  await page.keyboard.type("A");
  await page.keyboard.press("Enter");
  // 入力が表に届いてから（届く前に開いたメニューは、表の描き直しで閉じる）
  await expect.poll(() => cellText(page, 0, 0)).toBe("A");
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await rightClick(page, box.x + 48 + 60, box.y + HEADER_HEIGHT / 2);
  await page.getByRole("menu", { name: "列のメニュー" }).getByRole("menuitem", { name: "列を削除" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "すべての列は削除できません。テーブルごと消すときは、左の一覧でテーブルを右クリックして「テーブルを削除」を選んでください",
  );
});

test("「新しいテーブル」で空の表を足す", async ({ page }) => {
  await page.getByRole("button", { name: "新しいテーブル" }).click();
  await expect(activeTable(page)).toHaveText("テーブル2");
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 1列");
  await waitForGridDrawn(page);
  await (await ribbonButton(page, "元に戻す")).click();
  await expect(activeTable(page)).toHaveText("テーブル1");
});

test("開き直すと、いつも空の表の新しいブックを出す", async ({ page }) => {
  const list = page.getByRole("navigation", { name: "テーブル" }).getByRole("button");
  await importCsv(page, SMALL_CSV);
  await expect(list).toHaveText([/sales-small/]);
  const saved = await saveBook(page);

  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(page.getByTestId("book-name")).toHaveCount(0);
  await expect(activeTable(page)).toHaveText("テーブル1");
  await expect(list).toHaveText([/テーブル1/]);
  // 起動したときの空の表は変更に数えない
  await expect(page.getByTestId("save-status")).toBeEmpty();

  // 保存したファイルには、置き換えた空の表は残っていない
  await openSaved(page, saved);
  await expect(list).toHaveText([/sales-small/]);
});

test("左の一覧でテーブルを右クリックして削除する", async ({ page }) => {
  await page.getByRole("button", { name: "新しいテーブル" }).click();
  await expect(activeTable(page)).toHaveText("テーブル2");
  const list = page.getByRole("navigation", { name: "テーブル" });

  // 開いていないテーブルも消せる。消したあとも、開いているテーブルはそのまま
  await list.getByRole("button", { name: /テーブル1/ }).click({ button: "right" });
  await page.getByRole("menu", { name: "テーブルのメニュー" }).getByRole("menuitem", { name: "テーブルを削除" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("テーブル「テーブル1」を削除しますか？");
  await dialog.getByRole("button", { name: "削除する" }).click();
  await expect(list.getByRole("button")).toHaveText([/テーブル2/]);
  await expect(activeTable(page)).toHaveText("テーブル2");

  // キーボード（Shift+F10）でも開け、Esc で閉じる
  await list.getByRole("button", { name: /テーブル2/ }).focus();
  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu", { name: "テーブルのメニュー" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  await (await ribbonButton(page, "元に戻す")).click();
  await expect(list.getByRole("button")).toHaveText([/テーブル1/, /テーブル2/]);
});

test("左の一覧でテーブルを複数選び、まとめて削除する（Shift+↑↓・Delete、Shift・⌘＋クリック・右クリック）", async ({ page }) => {
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "新しいテーブル" }).click();
  await expect(activeTable(page)).toHaveText("テーブル4");
  const list = page.getByRole("navigation", { name: "テーブル" });
  const item = (name: string) => list.getByRole("button", { name: new RegExp(name) });
  const picked = list.locator(".table-item.picked");
  const dialog = page.getByRole("dialog");

  // ↑ で上のテーブルを開き、Shift+↑ で選ぶ範囲を広げる（開いているテーブルは変えない）
  await item("テーブル4").focus();
  await page.keyboard.press("ArrowUp");
  await expect(activeTable(page)).toHaveText("テーブル3");
  await expect(item("テーブル3")).toBeFocused();
  await page.keyboard.press("Shift+ArrowUp");
  await expect(picked).toHaveText(["テーブル2", "テーブル3"]);
  await expect(activeTable(page)).toHaveText("テーブル3");

  // Delete：確かめてから、まとめて消す
  await page.keyboard.press("Delete");
  await expect(dialog).toContainText("次の2つのテーブルを削除しますか？");
  await expect(dialog.getByRole("listitem")).toHaveText(["テーブル2", "テーブル3"]);
  await dialog.getByRole("button", { name: "削除する" }).click();
  await expect(list.getByRole("button")).toHaveText([/テーブル1/, /テーブル4/]);
  await expect(picked).toHaveCount(0);

  // 元に戻すのは1回で、元の並びに戻る
  await (await ribbonButton(page, "元に戻す")).click();
  await expect(list.getByRole("button")).toHaveText([/テーブル1/, /テーブル2/, /テーブル3/, /テーブル4/]);

  // Shift＋クリックで続けて選び、⌘（Ctrl）＋クリックで1つ外す
  await item("テーブル1").click();
  await item("テーブル3").click({ modifiers: ["Shift"] });
  await expect(picked).toHaveText(["テーブル1", "テーブル2", "テーブル3"]);
  await item("テーブル2").click({ modifiers: ["ControlOrMeta"] });
  await expect(picked).toHaveText(["テーブル1", "テーブル3"]);
  await expect(activeTable(page)).toHaveText("テーブル1");

  // 選んだテーブルの上で右クリックすると、選んだ数だけ消す。「やめる」なら何も変わらない
  await item("テーブル3").click({ button: "right" });
  await page.getByRole("menu", { name: "テーブルのメニュー" }).getByRole("menuitem", { name: "2つのテーブルを削除" }).click();
  await expect(dialog.getByRole("listitem")).toHaveText(["テーブル1", "テーブル3"]);
  // 下のボタンは ←→ でも移れ、端では止まる（初めは「やめる」）。「やめる」なら何も変わらない
  await expect(dialog.getByRole("button", { name: "やめる" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(dialog.getByRole("button", { name: "やめる" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("button", { name: "削除する" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("button", { name: "削除する" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(list.getByRole("button")).toHaveCount(4);

  // Backspace（Mac の delete キー）でも消せる
  await item("テーブル3").focus();
  await page.keyboard.press("Backspace");
  await dialog.getByRole("button", { name: "削除する" }).click();
  await expect(list.getByRole("button")).toHaveText([/テーブル2/, /テーブル4/]);
  await expect(activeTable(page)).toHaveText(/テーブル2|テーブル4/);
});

test("左の一覧の右クリックで、名前を変え、テーブルをコピーする", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  const list = page.getByRole("navigation", { name: "テーブル" });
  const menuItem = (name: string) => page.getByRole("menu", { name: "テーブルのメニュー" }).getByRole("menuitem", { name });

  // 名前を変更：その場の入力欄で変え、Enter で確定
  await list.getByRole("button", { name: /sales-small/ }).click({ button: "right" });
  await menuItem("名前を変更").click();
  const input = list.getByRole("textbox", { name: "テーブル名の変更" });
  await expect(input).toBeFocused();
  await input.fill("12月の売上");
  await input.press("Enter");
  await expect(list.getByRole("button")).toHaveText([/12月の売上$/]);
  await expect(activeTable(page)).toHaveText("12月の売上");

  // ダブルクリックでも変えられる。Esc なら変えない
  await list.getByRole("button", { name: /12月の売上/ }).dblclick();
  await expect(input).toBeFocused();
  await input.fill("取り消す名前");
  await input.press("Escape");
  await expect(list.getByRole("button")).toHaveText([/12月の売上/]);

  // コピー：すぐ下に足され、コピーが開く。値も写っている
  await list.getByRole("button", { name: /12月の売上/ }).click({ button: "right" });
  await menuItem("テーブルをコピー").click();
  await expect(list.getByRole("button")).toHaveText([/^12月の売上$/, /12月の売上のコピー$/]);
  await expect(activeTable(page)).toHaveText("12月の売上のコピー");
  await expect.poll(() => cellText(page, 0, 1)).toBe("東京");
  await expect((await ribbonButton(page, "元に戻す"))).toHaveAttribute("title", /テーブルのコピー/);
});

test("左の一覧にはテーブル名だけを出し、行数は出さない", async ({ page }) => {
  await importCsv(page, SMALL_CSV);
  await expect(page.getByRole("navigation", { name: "テーブル" }).getByRole("button")).toHaveText(["sales-small"]);
});

test("テーブル名を変える入力欄に変わっても、位置と大きさは変わらない。保存の状態はブック名（名前のないブックではアプリの名前）のすぐ右", async ({ page }) => {
  // 保存の状態は変更があると出る
  await clickCell(page, 0, 0, W);
  await page.keyboard.type("1");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("save-status")).toHaveText("保存していない変更があります");

  const list = page.getByRole("navigation", { name: "テーブル" });
  const item = list.getByRole("button").first();
  const plus = page.getByRole("button", { name: "新しいテーブル" });
  const [itemBox, plusBox] = [await item.boundingBox(), await plus.boundingBox()];
  await item.dblclick();
  expect(await list.getByRole("textbox", { name: "テーブル名の変更" }).boundingBox()).toEqual(itemBox);
  expect(await plus.boundingBox()).toEqual(plusBox);
  await page.keyboard.press("Escape");

  // 保存の状態は、名前のないブックではアプリの名前のすぐ右
  await expect(page.getByTestId("book-name")).toHaveCount(0);
  const bookBox = (await page.getByRole("heading", { name: "INOSHIKA" }).boundingBox())!;
  const statusBox = (await page.getByTestId("save-status").boundingBox())!;
  expect(statusBox.x - (bookBox.x + bookBox.width)).toBeLessThan(16);
});
