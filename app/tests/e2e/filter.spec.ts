import { expect, test, type Page } from "@playwright/test";
import { cellCenter, cellText, clickCell, csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "./helpers";

// 支店（文字）・金額（数値）
const SALES = "支店,金額\n東京,1200\n大阪,300\n東京,800\n名古屋,500\n東京,200\n";
const W = [120, 120];

const column = (page: Page, col: number, rows: number) => Promise.all(Array.from({ length: rows }, (_, r) => cellText(page, r, col)));
const rowLabels = (page: Page, rows: number) =>
  page.evaluate((n) => Array.from({ length: n }, (_, r) => window.__inoshika!.grid!.rowLabel(r)), rows);

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("売上.csv", SALES));
  await waitForGridDrawn(page);
});

test("⇧⌘L の絞り込みで値を選ぶと、合う行だけを見せ、行番号は絞り込む前の番号。「すべて表示」で戻る", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  const popover = page.getByTestId("filter-popover");
  await expect(popover).toContainText("「支店」で絞り込む");
  // 多い順に、行数と一緒に出る
  await expect(page.getByTestId("filter-values").locator("li")).toHaveText(["東京3", "大阪1", "名古屋1"]);
  await popover.getByRole("checkbox", { name: /大阪/ }).uncheck();
  await popover.getByRole("checkbox", { name: /名古屋/ }).uncheck();
  await page.getByTestId("filter-apply").click();
  await expect(popover).toHaveCount(0);
  await expect(page.getByTestId("table-size")).toContainText("3 / 5行を表示");
  await expect.poll(() => column(page, 1, 3)).toEqual(["1200", "800", "200"]);
  await expect.poll(() => rowLabels(page, 4)).toEqual(["1", "3", "5", "+"]);
  expect(await page.evaluate(() => window.__inoshika!.grid!.filterButtonState(0))).toBe("on");
  // 見た目だけの操作なので、元に戻す対象にしない
  await expect(await ribbonButton(page, "元に戻す")).toBeDisabled();
  await page.getByTestId("filter-clear-all").click();
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 2列");
  await expect.poll(() => rowLabels(page, 2)).toEqual(["1", "2"]);
});

test("見出しのじょうごから数値の範囲で絞り込み、読めない値は理由を出す。列の条件を消せる", async ({ page }) => {
  const grid = page.getByRole("grid", { name: "表" });
  const box = (await grid.boundingBox())!;
  // 選んでいるセルの列（とマウスを乗せた列）の見出しに、じょうごが出る
  expect(await page.evaluate(() => window.__inoshika!.grid!.filterButtonState(1))).toBe("hidden");
  await clickCell(page, 0, 1, W);
  expect(await page.evaluate(() => window.__inoshika!.grid!.filterButtonState(1))).toBe("off");
  const button = (await page.evaluate(() => window.__inoshika!.grid!.headerButtonBox(1, "filter")))!;
  await page.mouse.click(box.x + button.x + button.width / 2, box.y + button.y + button.height / 2);
  await page.getByTestId("filter-min").fill("たくさん");
  await page.getByTestId("filter-min").press("Enter");
  await expect(page.getByTestId("filter-error")).toContainText("「以上」の値が正しくありません");
  await page.getByTestId("filter-min").fill("500");
  await page.getByTestId("filter-max").fill("1,000");
  await page.getByTestId("filter-max").press("Enter");
  await expect(page.getByTestId("table-size")).toContainText("2 / 5行を表示");
  await expect.poll(() => column(page, 0, 2)).toEqual(["東京", "名古屋"]);
  // 同じボタンで欄を開き直すと、今の条件が入っている。「条件を消す」で戻る
  await page.mouse.click(box.x + button.x + button.width / 2, box.y + button.y + button.height / 2);
  await expect(page.getByTestId("filter-min")).toHaveValue("500");
  await page.getByTestId("filter-remove").click();
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 2列");
});

test("右クリックの「この値で絞り込む」。直して条件に合わなくなった行は見せたまま数え、「絞り込み直す」で隠す", async ({ page }) => {
  const { x, y } = await cellCenter(page, 0, 0, W);
  await page.mouse.click(x, y, { button: "right" });
  await page.getByRole("menuitem", { name: "この値で絞り込む" }).click();
  await expect(page.getByTestId("table-size")).toContainText("3 / 5行を表示");
  // 2行目（元の3行目）の支店を直す
  await clickCell(page, 1, 0, W);
  await page.keyboard.type("福岡");
  await page.keyboard.press("Enter");
  await expect.poll(() => column(page, 0, 3)).toEqual(["東京", "福岡", "東京"]);
  await expect(page.getByTestId("filter-stale")).toContainText("条件に合わない行が1行あります");
  await page.getByTestId("filter-reapply").click();
  await expect(page.getByTestId("table-size")).toContainText("2 / 5行を表示");
  await expect(page.getByTestId("filter-stale")).toHaveCount(0);
});

test("絞り込み中の貼り付け・行の削除は見えている行だけに効き、隠れた行は変えない。検索の欄にもそう出す", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("ControlOrMeta+Shift+l");
  await page.getByTestId("filter-popover").getByRole("checkbox", { name: /大阪/ }).uncheck();
  await page.getByTestId("filter-popover").getByRole("checkbox", { name: /名古屋/ }).uncheck();
  await page.getByTestId("filter-apply").click();
  await expect(page.getByTestId("table-size")).toContainText("3 / 5行を表示");
  // 見えている 1〜3 行目の金額に貼る（隠れた 大阪・名古屋 の行には入らない）
  await clickCell(page, 0, 1, W);
  await page.evaluate(() => window.__inoshika!.grid!.pasteText("1\n2\n3"));
  await expect.poll(() => column(page, 1, 3)).toEqual(["1", "2", "3"]);
  // 見えている 2 行目を消す
  await clickCell(page, 1, 0, W);
  await (await ribbonButton(page, "行を削除")).click();
  await expect(page.getByTestId("table-size")).toContainText("2 / 4行を表示");
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.getByTestId("find-filtered")).toHaveText("絞り込み中の行だけを探し、置き換えます");
  await page.getByTestId("find-input").press("Escape");
  await page.getByTestId("filter-clear-all").click();
  await expect.poll(() => column(page, 0, 4)).toEqual(["東京", "大阪", "名古屋", "東京"]);
  await expect.poll(() => column(page, 1, 4)).toEqual(["1", "300", "500", "3"]);
});

test("ホームタブの「絞り込み」でも、選んだ列の絞り込みを開く", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  await (await ribbonButton(page, "絞り込み")).click();
  await expect(page.getByTestId("filter-popover")).toContainText("「金額」で絞り込む");
});
