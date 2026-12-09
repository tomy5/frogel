import { expect, test, type Page } from "@playwright/test";
import { cellText, clickCell, csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "./helpers";

// 件名（テキスト）・メモ（改行を含むテキスト）・数量（数値）
const W = [160, 160, 120];
const DATA = '件名,メモ,数量\n見積,"1行目\n2行目",3\n請求,短いメモ,5\n納品,"上\n中\n下",7\n';

const drawn = (page: Page, row: number, col: number) =>
  page.evaluate(([r, c]) => window.__inoshika!.grid!.cellDrawnText(r!, c!), [row, col]);
const panel = (page: Page) => page.getByRole("complementary", { name: "全文" });
const panelInput = (page: Page) => page.getByTestId("text-panel-input");

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("メモ.csv", DATA));
  await waitForGridDrawn(page);
});

test("表の中では改行を「↵」にして1行で見せ、「全文」のパネルで全文を読み書きする", async ({ page }) => {
  await expect.poll(() => drawn(page, 0, 1)).toBe("1行目↵2行目");
  await expect.poll(() => drawn(page, 2, 1)).toBe("上↵中↵下");

  // 「全文」で開くと、選んでいるセルの全文が出る。上下に移ると中身も変わる
  // テキストの列のセルを押すと開く（「全文」のボタンも押した見た目になる）
  await clickCell(page, 0, 1, W);
  const button = await ribbonButton(page, "全文");
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(panelInput(page)).toHaveValue("1行目\n2行目");
  await clickCell(page, 1, 1, W);
  await page.keyboard.press("ArrowDown");
  await expect(panelInput(page)).toHaveValue("上\n中\n下");

  // パネルで書き換えて ⌘Enter（Ctrl+Enter）で確定。表に戻る
  await panelInput(page).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("追記");
  await expect(panel(page)).toHaveAttribute("data-dirty", "true");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 2, 1)).toBe("上\n中\n下\n追記");
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  // 元に戻すは1回で戻る
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => cellText(page, 2, 1)).toBe("上\n中\n下");
  await expect(panelInput(page)).toHaveValue("上\n中\n下");

  // Esc で書きかけを捨てる
  await panelInput(page).click();
  await page.keyboard.type("捨てる");
  await page.keyboard.press("Escape");
  await expect(panelInput(page)).toHaveValue("上\n中\n下");
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  expect(await cellText(page, 2, 1)).toBe("上\n中\n下");

  // パネルの外（ほかのセル）を押すと、書いていたセルに確定する
  await panelInput(page).click();
  await page.keyboard.type("！");
  await clickCell(page, 0, 0, W);
  await expect.poll(() => cellText(page, 2, 1)).toBe("上\n中\n下！");
  await expect(panelInput(page)).toHaveValue("見積");

  // 数値の列は読むだけ
  await clickCell(page, 0, 2, W);
  await expect(panelInput(page)).toHaveValue("3");
  await expect(panelInput(page)).toHaveAttribute("readonly", "");
  await expect(panel(page)).toContainText("テキストの列だけ、ここで書けます");

  // ショートカットで閉じる
  await page.keyboard.press("ControlOrMeta+Alt+p");
  await expect(panel(page)).toBeHidden();
  await expect(button).toHaveAttribute("aria-pressed", "false");
});

test("入力中の Alt+Enter は右のパネルに移って続きを書く。改行を含むセルの Enter・F2 もパネルで編集する", async ({ page }) => {
  // 入力中の Alt+Enter：打った文字の続きに改行を足してパネルへ
  await clickCell(page, 1, 0, W);
  await page.keyboard.type("新しい件名");
  await page.keyboard.press("Alt+Enter");
  await expect(panel(page)).toBeVisible();
  await expect(panelInput(page)).toBeFocused();
  await expect(panelInput(page)).toHaveValue("新しい件名\n");
  await page.keyboard.type("2行目");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => cellText(page, 1, 0)).toBe("新しい件名\n2行目");
  await expect.poll(() => drawn(page, 1, 0)).toBe("新しい件名↵2行目");

  // Ctrl+Enter も同じ
  await clickCell(page, 1, 1, W);
  await page.keyboard.type("メモ");
  await page.keyboard.press("Control+Enter");
  await expect(panelInput(page)).toBeFocused();
  await expect(panelInput(page)).toHaveValue("メモ\n");
  await page.keyboard.press("Escape");
  expect(await cellText(page, 1, 1)).toBe("短いメモ");

  // 数値の列では改行できない（理由を出す）
  await clickCell(page, 1, 2, W);
  await page.keyboard.type("9");
  await page.keyboard.press("Alt+Enter");
  await expect(page.getByRole("alert").filter({ hasText: "改行はテキストの列でだけ使えます" })).toBeVisible();
  await page.keyboard.press("Escape");

  // 改行を含むセルで Enter を押すと、パネルで編集する
  await clickCell(page, 0, 1, W);
  await page.keyboard.press("Enter");
  await expect(panelInput(page)).toBeFocused();
  await expect(panelInput(page)).toHaveValue("1行目\n2行目");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("cell-editor")).toBeFocused();

  // 打ち始めは、セルの中でそのまま上書きする
  await page.keyboard.type("上書き");
  await expect(page.getByTestId("cell-editor")).toHaveValue("上書き");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("上書き");
});

test("右のパネルは一度に1つ。列の設定を開くと全文のパネルと入れ替わる", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  await expect(panel(page)).toBeVisible();
  await (await ribbonButton(page, "列の設定")).click();
  await expect(page.getByRole("complementary", { name: "列の設定" })).toBeVisible();
  await expect(panel(page)).toBeHidden();
  await (await ribbonButton(page, "全文")).click();
  await expect(panel(page)).toBeVisible();
  await expect(page.getByRole("complementary", { name: "列の設定" })).toBeHidden();
});

test("左の境界線を引っ張ると、全文のパネルの幅が変わる", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  // 見出しに「全文」や「1行目・メモ」の文字は出さない（閉じるボタンだけ）
  await expect(panel(page).getByRole("heading")).toHaveCount(0);
  const before = (await panel(page).boundingBox())!;
  expect(Math.round(before.width)).toBe(360);
  const handle = (await page.getByTestId("text-panel-resizer").boundingBox())!;
  const y = handle.y + handle.height / 2;
  // 左へ200px引くと、200px広がる
  await page.mouse.move(handle.x + handle.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 - 200, y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await panel(page).boundingBox())!.width)).toBe(560);
  // 右へ大きく引いても、240px より狭くはならない
  const h2 = (await page.getByTestId("text-panel-resizer").boundingBox())!;
  await page.mouse.move(h2.x + h2.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(h2.x + 1000, y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await panel(page).boundingBox())!.width)).toBe(240);
  // ← → でも変えられる
  await page.getByTestId("text-panel-resizer").focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => Math.round((await panel(page).boundingBox())!.width)).toBe(256);
  // 閉じて開き直しても、幅は覚えている
  await page.keyboard.press("ControlOrMeta+Alt+p");
  await expect(panel(page)).toBeHidden();
  await (await ribbonButton(page, "全文")).click();
  await expect.poll(async () => Math.round((await panel(page).boundingBox())!.width)).toBe(256);
});

test("テキストの列のセルを押すと、改行や長さにかかわらず全文のパネルが開く。表のフォーカスはそのままで、打てばセルに入る", async ({ page }) => {
  await expect(panel(page)).toBeHidden();
  // 数値の列では開かない
  await clickCell(page, 1, 2, W);
  await expect(panel(page)).toBeHidden();
  // 改行のない短い値でも開く
  await clickCell(page, 1, 0, W);
  await expect(panelInput(page)).toHaveValue("請求");
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  // ほかの型の列を押しても閉じない（表の幅が変わらないように）
  await clickCell(page, 1, 2, W);
  await expect(panel(page)).toBeVisible();
  // キーボードで動いても中身は変わる
  await page.keyboard.press("ArrowLeft");
  await expect(panelInput(page)).toHaveValue("短いメモ");
});

test("×で閉じたら、押しても開かない。「全文」で開き直すと、また押すと開く", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await expect(panel(page)).toBeVisible();
  await panel(page).getByRole("button", { name: /閉じる/ }).click();
  await expect(panel(page)).toBeHidden();
  await clickCell(page, 1, 0, W);
  await expect(panel(page)).toBeHidden();

  await (await ribbonButton(page, "全文")).click();
  await expect(panelInput(page)).toHaveValue("請求");
  await (await ribbonButton(page, "全文")).click();
  await expect(panel(page)).toBeHidden();
  // 「全文」で閉じたときも、押しても開かない
  await clickCell(page, 0, 0, W);
  await expect(panel(page)).toBeHidden();
});

test("キーボードで移ったとき・列の設定を開いているとき・右端の空の列では開かない", async ({ page }) => {
  await clickCell(page, 1, 2, W);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(panel(page)).toBeHidden();
  // 右端の空の列
  await clickCell(page, 0, 3, [...W, 120]);
  await expect(panel(page)).toBeHidden();
  // 列の設定を開いているときは、列の設定のまま
  await (await ribbonButton(page, "列の設定")).click();
  await expect(page.getByRole("complementary", { name: "列の設定" })).toBeVisible();
  await clickCell(page, 0, 0, W);
  await expect(page.getByRole("complementary", { name: "列の設定" })).toBeVisible();
  await expect(panel(page)).toBeHidden();
});
