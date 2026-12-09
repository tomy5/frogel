import { expect, test, type Page } from "@playwright/test";
import { cellText, chooseFileToOpen, clickCell, newBookTab, openApp, openSaved, saveBook, ribbonButton } from "./helpers";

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

test("開くといつも新しいブック「Book」。ブック名は押しても変えられず、保存すると「Book.ishk」をダウンロードする", async ({ page }) => {
  const bookName = page.getByTestId("book-name");
  await expect(bookName).toHaveText("Book");
  await expect(page.getByTestId("save-status")).toBeEmpty();
  await expect(page).toHaveTitle("Book - INOSHIKA");
  // ただの表示（ボタンでも入力欄でもない）
  await expect(bookName).not.toHaveRole("button");
  await bookName.click();
  await expect(page.getByRole("textbox", { name: "ブック名の変更" })).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await typeValue(page, "100");
  const saved = await saveBook(page);
  expect(saved.name).toBe("Book.ishk");
  await expect(page.getByTestId("save-status")).toHaveText("保存済み");
  await expect(page.getByTestId("notice")).toHaveText("「Book.ishk」をダウンロードしました");

});

test("開いたファイルの名前がブックの名前になる", async ({ page }) => {
  await chooseFileToOpen(page, { name: "12月の売上.csv", mimeType: "text/csv", buffer: Buffer.from("品名,数量\nりんご,3\n") });
  await expect(page.getByTestId("book-name")).toHaveText("12月の売上");
  await expect(page).toHaveTitle("12月の売上 - INOSHIKA");
  await typeValue(page, "みかん");
  const saved = await saveBook(page);
  expect(saved.name).toBe("12月の売上.ishk");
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
  await expect(dialog).toContainText("「Book」への変更を保存しますか？");
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(dialog).toBeHidden();
  expect(await cellText(page, 0, 0)).toBe("100");

  // 保存する：ダウンロードしてから読み込み直す
  await page.keyboard.press("F5");
  const downloading = page.waitForEvent("download");
  const reloaded = page.waitForEvent("load");
  await dialog.getByRole("button", { name: "保存する" }).click();
  const download = await downloading;
  await reloaded;
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(page.getByTestId("book-name")).toHaveText("Book");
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
  await expect(tab.getByTestId("book-name")).toHaveText("Book");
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
