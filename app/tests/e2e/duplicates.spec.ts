import { expect, test, type Page } from "@playwright/test";
import { cellText, csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "./helpers";

// 重複を削除：比べる列を選び、消す行の数を見てから、今の並びで一番上の行を残して消す。元に戻すで戻る
const DATA = "支店,金額\n東京,100\n東京,100\n大阪,300\n東京,100\n大阪,400\n";

const dialog = (page: Page) => page.getByRole("dialog", { name: "重複を削除" });
const size = (page: Page) => page.getByTestId("table-size");

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("支店.csv", DATA));
  await waitForGridDrawn(page);
});

test("比べる列を選ぶと消す行の数が出る。削除すると一番上の行を残し、元に戻すで戻る", async ({ page }) => {
  await expect(size(page)).toHaveText("5行 × 2列");
  await (await ribbonButton(page, "重複を削除")).click();
  await expect(dialog(page)).toBeVisible();
  const count = dialog(page).getByTestId("duplicate-count");
  // 初めはすべての列で比べる
  await expect(count).toHaveText("重複している 2 行を削除します。残るのは 3 行です");
  // 金額を外すと、支店だけで比べる
  await dialog(page).getByRole("checkbox", { name: "金額" }).uncheck();
  await expect(count).toHaveText("重複している 3 行を削除します。残るのは 2 行です");
  // すべて外すと、削除できない
  await dialog(page).getByRole("checkbox", { name: "支店" }).uncheck();
  await expect(count).toHaveText("比べる列を選んでください");
  await expect(dialog(page).getByTestId("duplicate-dialog-apply")).toBeDisabled();
  // すべての列に戻して削除する
  await dialog(page).getByTestId("duplicate-all").check();
  await expect(count).toHaveText("重複している 2 行を削除します。残るのは 3 行です");
  await dialog(page).getByTestId("duplicate-dialog-apply").click();
  await expect(dialog(page)).toBeHidden();
  await expect(size(page)).toHaveText("3行 × 2列");
  await expect(page.getByTestId("notice")).toHaveText("重複している 2 行を削除しました");
  await expect.poll(() => Promise.all([0, 1, 2].map((r) => cellText(page, r, 0)))).toEqual(["東京", "大阪", "大阪"]);

  await page.keyboard.press("ControlOrMeta+KeyZ");
  await expect(size(page)).toHaveText("5行 × 2列");
  await expect.poll(() => Promise.all([0, 1, 2, 3].map((r) => cellText(page, r, 0)))).toEqual(["東京", "東京", "大阪", "東京"]);
});

test("重複がなければ、そう出して削除できない", async ({ page }) => {
  await (await ribbonButton(page, "重複を削除")).click();
  await dialog(page).getByRole("checkbox", { name: "支店" }).uncheck();
  // 金額だけ：100 が3つあるので重複 2
  await expect(dialog(page).getByTestId("duplicate-count")).toHaveText("重複している 2 行を削除します。残るのは 3 行です");
  await dialog(page).getByTestId("duplicate-dialog-apply").click();
  await (await ribbonButton(page, "重複を削除")).click();
  await expect(dialog(page).getByTestId("duplicate-count")).toHaveText("重複している行はありません");
  await expect(dialog(page).getByTestId("duplicate-dialog-apply")).toBeDisabled();
});
