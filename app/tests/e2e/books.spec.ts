import { expect, test, type Page } from "@playwright/test";
import { cellText, chooseFileToOpen, clickCell, nameBookIfAsked, newBookTab, openApp, openSaved, saveBook, ribbonButton } from "./helpers";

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

test("開くといつも名前のない新しいブック。上の帯に名前を出さず、保存する前に名前を聞いて、その名前でダウンロードする", async ({ page }) => {
  await expect(page.getByTestId("book-name")).toHaveCount(0);
  await expect(page.getByTestId("save-status")).toBeEmpty();
  await expect(page).toHaveTitle("Frogel");

  await typeValue(page, "100");
  // 名前を聞く。キャンセルするとダウンロードしない
  await (await ribbonButton(page, "保存")).click();
  const ask = page.getByRole("dialog", { name: "ブックの名前を付ける" });
  const nameInput = ask.getByRole("textbox", { name: "ブックの名前" });
  await expect(nameInput).toBeFocused();
  await ask.getByRole("button", { name: "キャンセル" }).click();
  await expect(ask).toBeHidden();
  await expect(page.getByTestId("book-name")).toHaveCount(0);
  await expect(page.getByTestId("save-status")).toHaveText("保存していない変更があります");

  // 空の名前では進めない
  await (await ribbonButton(page, "保存")).click();
  await nameInput.press("Enter");
  await expect(ask.getByRole("alert")).toHaveText("名前を入力してください");

  const saved = await saveBookWithName(page, "12月の見積");
  expect(saved.name).toBe("12月の見積.frogel");
  await expect(page.getByTestId("save-status")).toHaveText("保存済み");
  await expect(page.getByTestId("notice")).toHaveText("「12月の見積.frogel」をダウンロードしました。ブラウザのダウンロードの一覧で、保存できたかを確かめてください");
  // 付けた名前を上の帯とタブに出す。ただの表示（押しても変えられない）。次の保存では聞かない
  const bookName = page.getByTestId("book-name");
  await expect(bookName).toHaveText("12月の見積");
  await expect(page).toHaveTitle("12月の見積 - Frogel");
  await expect(bookName).not.toHaveRole("button");
  await bookName.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await typeValue(page, "200");
  expect((await saveBook(page)).name).toBe("12月の見積.frogel");
});

/** 開いている名前の欄（「保存」を押したあと）に name を入れて Enter */
async function saveBookWithName(page: Page, name: string) {
  const downloading = page.waitForEvent("download");
  await page.getByRole("dialog", { name: "ブックの名前を付ける" }).getByRole("textbox", { name: "ブックの名前" }).fill(name);
  await page.getByRole("dialog", { name: "ブックの名前を付ける" }).getByRole("textbox", { name: "ブックの名前" }).press("Enter");
  const download = await downloading;
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "saved");
  return { name: download.suggestedFilename() };
}

test("開いたファイルの名前がブックの名前になる", async ({ page }) => {
  await chooseFileToOpen(page, { name: "12月の売上.csv", mimeType: "text/csv", buffer: Buffer.from("品名,数量\nりんご,3\n") });
  await expect(page.getByTestId("book-name")).toHaveText("12月の売上");
  await expect(page).toHaveTitle("12月の売上 - Frogel");
  await typeValue(page, "みかん");
  const saved = await saveBook(page);
  expect(saved.name).toBe("12月の売上.frogel");
});

test("⌘O（Ctrl+O）と「開く」は、一覧を出さずにファイルを選ぶ画面を出す", async ({ page }) => {
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("ControlOrMeta+o");
  await chooser;
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const chooser2 = page.waitForEvent("filechooser");
  await (await ribbonButton(page, "開く")).click();
  await chooser2;
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("手元のファイルに保存できないブラウザでは、「名前を付けて保存」のボタンは出さず、⇧⌘S でダウンロードの形式を出す", async ({ page }) => {
  await expect(await ribbonButton(page, "名前を付けて保存")).toHaveCount(0);
  await typeValue(page, "1");
  await page.keyboard.press("ControlOrMeta+Shift+KeyS");
  await expect(page.getByRole("menu", { name: "ダウンロードする形式" })).toBeVisible();
});

test("⌘R（Ctrl+R）で読み込み直す前に、保存するかを聞く", async ({ page }) => {
  await typeValue(page, "100");

  // キャンセル：そのまま続けられる
  await page.keyboard.press("ControlOrMeta+r");
  const dialog = unsavedDialog(page);
  await expect(dialog).toContainText("このブックへの変更を保存しますか？");
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(dialog).toBeHidden();
  expect(await cellText(page, 0, 0)).toBe("100");

  // 保存する：ダウンロードしてから読み込み直す
  await page.keyboard.press("F5");
  const downloading = page.waitForEvent("download");
  const reloaded = page.waitForEvent("load");
  await dialog.getByRole("button", { name: "保存する" }).click();
  // 名前のないブックなので、名前を聞いてからダウンロードする
  const download = await nameBookIfAsked(page, downloading);
  await reloaded;
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(page.getByTestId("book-name")).toHaveCount(0);
  await expect.poll(() => cellText(page, 0, 0)).toBe("");
  await chooseFileToOpen(page, { name: download.suggestedFilename(), mimeType: "application/octet-stream", buffer: await download.createReadStream().then(toBuffer) });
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
  await expect(dialog).toContainText("「Book」への変更を保存しますか？");
  const reloadedAgain = page.waitForEvent("load");
  await dialog.getByRole("button", { name: "保存しない" }).click();
  await reloadedAgain;
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  expect(browserDialog).toBe(false);
  await expect.poll(() => cellText(page, 0, 0)).toBe("");
});

test("保存していない変更があるとき、ファイルを開く前と新しいブックにする前に聞く", async ({ page }) => {
  await typeValue(page, "1");
  const a = await saveBook(page);
  await typeValue(page, "3");

  // キャンセル：今のブックのまま
  await chooseFileToOpen(page, a);
  const dialog = unsavedDialog(page);
  await expect(dialog).toContainText("「Book」への変更を保存しますか？");
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  expect(await cellText(page, 0, 0)).toBe("3");

  // 保存する：ダウンロードしてから開く
  const downloading = page.waitForEvent("download");
  await chooseFileToOpen(page, a);
  await dialog.getByRole("button", { name: "保存する" }).click();
  await downloading;
  await expect.poll(() => cellText(page, 0, 0)).toBe("1");
  await expect(page.getByTestId("save-status")).toBeEmpty();

  // 「新規」は新しいタブで開く。今のブックは変更を残したまま（確かめのダイアログも出ない）
  await typeValue(page, "4");
  const tab = await newBookTab(page);
  await expect(tab.getByTestId("book-name")).toHaveCount(0);
  await expect(tab.getByTestId("table-size")).toHaveText("1行 × 1列");
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => cellText(page, 0, 0)).toBe("4");
  await expect(page.getByTestId("save-status")).toHaveText("保存していない変更があります");
  await tab.close();
});

test("まっさらなブック（起動したままで、何も変えていない）では「新規」を使えず、理由を出す。変えたり、ファイルを開いたりすると使える", async ({ page }) => {
  const button = await ribbonButton(page, "新規");
  await expect(button).toBeDisabled();
  await expect(button).toHaveAttribute("title", /まだ何も変えていない新しいブックです/);
  // ショートカットでも開かない
  let opened = false;
  page.context().on("page", () => (opened = true));
  await page.keyboard.press("ControlOrMeta+Alt+n");
  await expect(page.getByTestId("notice")).toHaveText(/まだ何も変えていない新しいブックです/);
  expect(opened).toBe(false);
  await typeValue(page, "1");
  await expect(button).toBeEnabled();
  // 保存したあとも使える（まっさらではない）
  await saveBook(page);
  await expect(button).toBeEnabled();
});

async function toBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
}

test("値を入れたあとに空の行を100回足しても「保存していない変更があります」のままで、閉じる前にブラウザが確かめる", async ({ page }) => {
  await typeValue(page, "42");
  const addRow = await ribbonButton(page, "下に行を追加");
  const size = page.getByTestId("table-size");
  const rows = parseInt((await size.textContent())!, 10);
  for (let i = 1; i <= 100; i++) {
    await addRow.click();
    await expect(size).toContainText(`${rows + i}行`);
  }
  await expect(page.getByTestId("save-status")).toHaveText("保存していない変更があります");
  const dialog = page.waitForEvent("dialog");
  const reloaded = page.reload();
  expect((await dialog).type()).toBe("beforeunload");
  await (await dialog).accept();
  await reloaded;
});
