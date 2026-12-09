import { expect, test } from "@playwright/test";
import { SMALL_CSV, cellText, clickCell, downloadAs, importCsv, openApp, openSaved, saveBook, waitForGridDrawn } from "./helpers";

// 「データを外へ送らない」ことの確かめ。ふだんの操作を一通り行うあいだ、アプリが同じ場所（オリジン）以外へ
// 通信しないことを見る。ページ・Worker・Service Worker の通信をすべて数える（ブラウザの中の blob: と data: は通信ではないので除く）。
// 使う人がリンクを押して外のページへ移るのは、ここでは行わない（押したときだけの移動で、データは送らない）

// sales-small.csv の列幅：日付（日付 120）、支店（テキスト 160）、商品（テキスト 160）、金額（数値 120）
const W = [120, 160, 160, 120];

test("CSV を開く・直す・探す・保存する・書き出す・開き直すあいだ、同じ場所以外へ通信しない", async ({ page, context, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const requests: string[] = [];
  context.on("request", (request) => requests.push(request.url()));

  await openApp(page);
  await importCsv(page, SMALL_CSV);
  await waitForGridDrawn(page);

  // セルを直す
  await clickCell(page, 0, 1, W);
  await page.keyboard.type("福岡");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("福岡");

  // 正規表現で探す（検索用の Worker を作る）
  await page.keyboard.press("ControlOrMeta+f");
  await page.getByTestId("find-regex").click();
  await page.getByTestId("find-input").fill("^福");
  await expect(page.getByTestId("find-count")).toHaveText(/件/);
  await page.keyboard.press("Escape");

  // ヘルプの「INOSHIKA について」と、ライブラリのライセンスの一覧を開く
  await page.getByRole("tab", { name: "ヘルプ" }).click();
  await page.getByRole("banner").getByRole("toolbar", { name: "メニュー" }).getByRole("button", { name: "INOSHIKA について" }).click();
  await expect(page.getByRole("dialog", { name: "INOSHIKA について" })).toBeVisible();
  await page.keyboard.press("Escape");

  // 保存（.ishk のダウンロード）・CSV と Excel 形式の書き出し・保存したファイルを開き直す
  const saved = await saveBook(page);
  await downloadAs(page, "CSV");
  await downloadAs(page, "Excel");
  await openSaved(page, saved);
  await expect.poll(() => cellText(page, 0, 1)).toBe("福岡");

  // 画面の言葉を切り替える（ほかの言語の文言を読み込む）
  await page.goto("/?lang=en");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect(page.getByRole("tab", { name: "Home" })).toBeVisible();

  // 通信を数えられていること（アプリと計算エンジンの読み込みが入っている）
  expect(requests.some((url) => /\/assets\/worker-.*\.js$/.test(url))).toBe(true);
  const outside = requests.filter((url) => !url.startsWith("blob:") && !url.startsWith("data:") && new URL(url).origin !== origin);
  expect(outside).toEqual([]);
});
