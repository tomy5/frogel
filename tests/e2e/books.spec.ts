import { expect, test, type Page } from "@playwright/test";
import { cellText, clickCell, openApp, openBook, saveBook } from "./helpers";

const W = [120, 120];

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

/** 左上のセルに値を入れて、保存していない変更を作る */
async function typeValue(page: Page, value: string) {
  await clickCell(page, 0, 0, W);
  await page.keyboard.type(value);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("save-status")).toHaveText("保存していない変更があります");
}

const unsavedDialog = (page: Page) => page.getByRole("dialog", { name: "保存していない変更があります" });

test("開くといつも新しいブック。初めての保存で名前を聞き、同じ名前は使えない", async ({ page }) => {
  await expect(page.getByTestId("book-name")).toHaveText("ブック1");
  await expect(page.getByTestId("save-status")).toBeEmpty();
  await expect(page).toHaveTitle("ブック1 - Sheetless");

  // 名前の初めの値は「ブック1」
  await typeValue(page, "100");
  await page.getByRole("banner").getByRole("button", { name: "保存", exact: true }).click();
  const saveDialog = page.getByRole("dialog", { name: "ブックを保存" });
  await expect(saveDialog.getByRole("textbox", { name: "ブックの名前" })).toHaveValue("ブック1");
  await saveDialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(page.getByTestId("save-status")).toHaveText("保存していない変更があります");
  await saveBook(page, "家計簿");
  await expect(page.getByTestId("book-name")).toHaveText("家計簿");

  // 新しいブックを、すでにある名前で保存しようとすると、理由を出して名前を聞き直す
  await page.getByRole("button", { name: "新規", exact: true }).click();
  await expect(page.getByTestId("book-name")).toHaveText("ブック1");
  await page.getByRole("banner").getByRole("button", { name: "保存", exact: true }).click();
  await saveDialog.getByRole("textbox", { name: "ブックの名前" }).fill("家計簿");
  await saveDialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(saveDialog.getByRole("alert")).toContainText("同じ名前のブックがすでにあります：「家計簿」");
  await saveDialog.getByRole("textbox", { name: "ブックの名前" }).fill("家計簿2");
  await saveDialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(saveDialog).toBeHidden();
  await expect(page.getByTestId("book-name")).toHaveText("家計簿2");

  // 一覧には新しく保存した順に並び、開いているブックに印が付く
  await page.getByRole("button", { name: "開く", exact: true }).click();
  const list = page.getByRole("dialog", { name: "ブックを開く" }).getByRole("list", { name: "保存してあるブック" });
  await expect(list.getByRole("listitem")).toHaveText([/^家計簿2（開いています）/, /^家計簿\d/]);
});

test("⌘R（Ctrl+R）で読み込み直す前に、保存するかを聞く", async ({ page }) => {
  await typeValue(page, "100");

  // キャンセル：そのまま続けられる
  await page.keyboard.press("ControlOrMeta+r");
  const dialog = unsavedDialog(page);
  await expect(dialog).toContainText("「ブック1」への変更を保存しますか？");
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(dialog).toBeHidden();
  expect(await cellText(page, 0, 0)).toBe("100");

  // 保存する：新しいブックなので名前を聞き、保存してから読み込み直す
  await page.keyboard.press("F5");
  await dialog.getByRole("button", { name: "保存する" }).click();
  const saveDialog = page.getByRole("dialog", { name: "ブックを保存" });
  await saveDialog.getByRole("textbox", { name: "ブックの名前" }).fill("読み込み直す前");
  const reloaded = page.waitForEvent("load");
  await saveDialog.getByRole("button", { name: "保存", exact: true }).click();
  await reloaded;
  await expect(page.getByText("計算エンジン：準備完了")).toBeVisible();
  await expect(page.getByTestId("book-name")).toHaveText("ブック1");
  await openBook(page, "読み込み直す前");
  await expect.poll(() => cellText(page, 0, 0)).toBe("100");

  // 保存しない：ブラウザの確認は出さずに読み込み直し、変更は消える
  await clickCell(page, 0, 0, W);
  await page.keyboard.type("200");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("save-status")).toHaveText("保存していない変更があります");
  let browserDialog = false;
  page.on("dialog", (d) => {
    browserDialog = true;
    void d.accept();
  });
  await page.keyboard.press("ControlOrMeta+r");
  await expect(dialog).toContainText("「読み込み直す前」への変更を保存しますか？");
  const reloadedAgain = page.waitForEvent("load");
  await dialog.getByRole("button", { name: "保存しない" }).click();
  await reloadedAgain;
  await expect(page.getByText("計算エンジン：準備完了")).toBeVisible();
  expect(browserDialog).toBe(false);
  await openBook(page, "読み込み直す前");
  await expect.poll(() => cellText(page, 0, 0)).toBe("100");
});

test("保存していない変更があるとき、別のブックを開く前と新しいブックにする前に聞く", async ({ page }) => {
  await typeValue(page, "1");
  await saveBook(page, "A");
  await page.getByRole("button", { name: "新規", exact: true }).click();
  // 切り替えが終わるまで待つ（切り替え中の入力は受け付けない）
  await expect(page.getByTestId("book-name")).toHaveText("ブック1");
  await typeValue(page, "2");
  await saveBook(page, "B");
  await clickCell(page, 0, 0, W);
  await page.keyboard.type("3");
  await page.keyboard.press("Enter");

  // キャンセル：B のまま
  await page.getByRole("button", { name: "開く", exact: true }).click();
  await page.getByRole("dialog", { name: "ブックを開く" }).getByRole("button", { name: /^A/ }).click();
  const dialog = unsavedDialog(page);
  await expect(dialog).toContainText("「B」への変更を保存しますか？");
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(page.getByTestId("book-name")).toHaveText("B");
  expect(await cellText(page, 0, 0)).toBe("3");

  // 保存する：B を上書きしてから A を開く
  await page.getByRole("button", { name: "開く", exact: true }).click();
  await page.getByRole("dialog", { name: "ブックを開く" }).getByRole("button", { name: /^A/ }).click();
  await dialog.getByRole("button", { name: "保存する" }).click();
  await expect(page.getByTestId("book-name")).toHaveText("A");
  await expect.poll(() => cellText(page, 0, 0)).toBe("1");
  await expect(page.getByTestId("save-status")).toHaveText("保存済み");
  await openBook(page, "B");
  await expect.poll(() => cellText(page, 0, 0)).toBe("3");

  // 新しいブック：保存しないを選ぶと、変更を捨てて空の表になる
  await clickCell(page, 0, 0, W);
  await page.keyboard.type("4");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "新規", exact: true }).click();
  await dialog.getByRole("button", { name: "保存しない" }).click();
  await expect(page.getByTestId("book-name")).toHaveText("ブック1");
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 1列");
  await openBook(page, "B");
  await expect.poll(() => cellText(page, 0, 0)).toBe("3");
});

test("一覧の右クリックで、ブックの名前を変えたり削除したりする", async ({ page }) => {
  await typeValue(page, "1");
  await saveBook(page, "1月");
  await page.getByRole("button", { name: "新規", exact: true }).click();
  // 切り替えが終わるまで待つ（切り替え中の入力は受け付けない）
  await expect(page.getByTestId("book-name")).toHaveText("ブック1");
  await typeValue(page, "2");
  await saveBook(page, "2月");

  await page.getByRole("button", { name: "開く", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "ブックを開く" });
  // 一覧の行の「開く」ボタン（右端の削除ボタンは除く）
  const items = dialog.getByRole("list", { name: "保存してあるブック" }).getByRole("button", { name: /^(?!「)/ });
  const menuItem = (name: string) => page.getByRole("menu", { name: "ブックのメニュー" }).getByRole("menuitem", { name });

  // 開いているブックの名前を変えると、上の名前も変わる
  await items.filter({ hasText: "2月" }).click({ button: "right" });
  await menuItem("名前を変更").click();
  const input = dialog.getByRole("textbox", { name: "ブックの名前の変更" });
  await input.fill("2月の家計簿");
  await input.press("Enter");
  await expect(items).toHaveText([/^2月の家計簿（開いています）/, /^1月/]);
  await expect(page.getByTestId("book-name")).toHaveText("2月の家計簿");

  // Esc で名前の変更をやめても、一覧は閉じない
  await items.filter({ hasText: "1月" }).click({ button: "right" });
  await menuItem("名前を変更").click();
  await input.fill("やめる名前");
  await input.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(items).toHaveText([/^2月の家計簿/, /^1月/]);

  // 開いているブックは削除できない（確かめる前に、理由と代わりの方法を出す）
  await items.filter({ hasText: "2月の家計簿" }).click({ button: "right" });
  await menuItem("ブックを削除").click();
  await expect(dialog.getByRole("button", { name: "削除する" })).toHaveCount(0);
  await expect(dialog.getByRole("alert")).toHaveText(
    "開いているブックは削除できません。別のブックを開くか、新しいブックにしてから削除してください",
  );

  // 開いていないブックは、確かめてから削除する
  await items.filter({ hasText: "1月" }).focus();
  await page.keyboard.press("Shift+F10");
  await menuItem("ブックを削除").click();
  await expect(dialog.getByRole("group", { name: "ブックの削除" })).toContainText("「1月」を削除しますか？元に戻せません。");
  await dialog.getByRole("button", { name: "削除する" }).click();
  await expect(items).toHaveText([/^2月の家計簿/]);
});

test("「開く」の一覧の右端のごみ箱で、確かめてからブックを削除する", async ({ page }) => {
  await saveBook(page, "1月");
  await page.getByRole("button", { name: "新規", exact: true }).click();
  await expect(page.getByTestId("book-name")).toHaveText("ブック1");
  await saveBook(page, "2月");
  await page.getByRole("button", { name: "開く", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "ブックを開く" });
  const list = dialog.getByRole("list", { name: "保存してあるブック" });

  // 開いているブックは、ごみ箱を押しても確かめずに理由を出す
  await list.getByRole("button", { name: "「2月」を削除" }).click();
  await expect(dialog.getByRole("alert")).toContainText("開いているブックは削除できません");

  // 「やめる」なら消さない
  await list.getByRole("button", { name: "「1月」を削除" }).click();
  const confirm = dialog.getByRole("group", { name: "ブックの削除" });
  await expect(confirm).toContainText("「1月」を削除しますか？元に戻せません。");
  await confirm.getByRole("button", { name: "やめる" }).click();
  await expect(list.getByRole("button", { name: /^1月/ })).toBeVisible();

  await list.getByRole("button", { name: "「1月」を削除" }).click();
  await confirm.getByRole("button", { name: "削除する" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list.getByRole("button", { name: /^2月/ })).toBeVisible();
  // 一覧は閉じず、そのまま使える
  await expect(dialog).toBeVisible();
});

test("上の帯のブック名を押して、ブックの名前を変える", async ({ page }) => {
  const bookName = page.getByTestId("book-name");
  await expect(bookName).toHaveText("ブック1");

  // 保存前のブック：変えた名前が、初めて保存するときの名前になる
  await bookName.click();
  const input = page.getByRole("textbox", { name: "ブック名の変更" });
  await expect(input).toBeFocused();
  await input.fill("12月の売上");
  await input.press("Enter");
  await expect(bookName).toHaveText("12月の売上");
  await expect(page).toHaveTitle("12月の売上 - Sheetless");
  await page.getByRole("banner").getByRole("button", { name: "保存", exact: true }).click();
  const saveDialog = page.getByRole("dialog", { name: "ブックを保存" });
  await expect(saveDialog.getByRole("textbox", { name: "ブックの名前" })).toHaveValue("12月の売上");
  await saveDialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(saveDialog).toBeHidden();

  // 保存したブック：一覧の名前も変わる
  await bookName.click();
  await input.fill("2026年12月の売上");
  await input.press("Enter");
  await expect(bookName).toHaveText("2026年12月の売上");
  await page.getByRole("button", { name: "開く", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "ブックを開く" })).toContainText("2026年12月の売上");
  await page.keyboard.press("Escape");

  // 使えない名前は理由を出して入力を続け、Esc で元の名前に戻す
  await bookName.click();
  await input.fill(" ");
  await input.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "ブックの名前を入力してください" })).toBeVisible();
  await expect(input).toBeFocused();
  await input.press("Escape");
  await expect(bookName).toHaveText("2026年12月の売上");
});

test("「名前を付けて保存」で、保存してあるブックを別の名前の新しいブックとして保存する。元のブックはそのまま", async ({ page }) => {
  await typeValue(page, "100");
  await saveBook(page, "元のブック");
  await typeValue(page, "200");

  // ⇧⌘S（Ctrl+Shift+S）でも開ける
  await page.keyboard.press("ControlOrMeta+Shift+KeyS");
  const dialog = page.getByRole("dialog", { name: "名前を付けて保存" });
  const name = dialog.getByRole("textbox", { name: "ブックの名前" });
  await expect(name).toHaveValue("元のブック");
  // 同じ名前は使えない
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("同じ名前のブックがすでにあります");
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(page.getByTestId("book-name")).toHaveText("元のブック");

  // リボンのボタンから
  await page.getByRole("banner").getByRole("button", { name: "名前を付けて保存" }).click();
  await name.fill("新しいブック");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("book-name")).toHaveText("新しいブック");
  await expect(page.getByTestId("save-status")).toHaveText("保存済み");
  await expect.poll(() => cellText(page, 0, 0)).toBe("200");

  // 元のブックは前に保存したときのまま
  await openBook(page, "元のブック");
  await expect.poll(() => cellText(page, 0, 0)).toBe("100");
  await openBook(page, "新しいブック");
  await expect.poll(() => cellText(page, 0, 0)).toBe("200");
});
