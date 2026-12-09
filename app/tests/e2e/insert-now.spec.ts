import { expect, test } from "@playwright/test";
import { cellText, clickCell, csv, importCsv, openApp, waitForGridDrawn } from "./helpers";

// 時計を 2026-12-06 14:30:05（このパソコンの時刻）に止める
/** 今日の日付：Mac は ⌥⌘;、Windows・Linux は Ctrl+; */
const TODAY = process.platform === "darwin" ? "Meta+Alt+Semicolon" : "Control+Semicolon";
/** 今の日時：Mac は ⌥⌘:、Windows・Linux は Ctrl+:（英語キーボードの配置なので Shift+;） */
const NOW = process.platform === "darwin" ? "Meta+Alt+Shift+Semicolon" : "Control+Shift+Semicolon";

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 6, 14, 30, 5));
  await openApp(page);
});

test("⌥⌘;（Windows は Ctrl+;）で今日の日付、⌥⌘:（Windows は Ctrl+:）で今の日時を入れる。型の決まっていない列は日付・日時の列になる", async ({ page }) => {
  // 新しいテーブルの列は型が決まっていない（列幅 120）
  await clickCell(page, 0, 0, [120, 120]);
  await page.keyboard.press(TODAY);
  await expect(page.getByTestId("notice")).toContainText("今日の日付（2026-12-06）を入れました");
  await expect.poll(() => cellText(page, 0, 0)).toBe("2026-12-06");

  // 右端の空の列に今の日時。秒まで入る（入力を始めると見える）
  await clickCell(page, 0, 1, [120, 120]);
  await page.keyboard.press(NOW);
  await expect.poll(() => cellText(page, 0, 1)).toBe("2026-12-06 14:30");
  await page.keyboard.press("F2");
  await expect(page.getByTestId("cell-editor")).toHaveValue("2026-12-06 14:30:05");
  await page.keyboard.press("Escape");

  // まとめて元に戻せる
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByTestId("notice")).toHaveText("元に戻しました：今の日時の入力");
});

test("入力中に押すと、カーソルの位置に差し込む。範囲を選べばすべてに入れる。ほかの型の列では理由を出す", async ({ page }) => {
  await importCsv(page, csv("記録.csv", "件名,日付\n点検,2026-01-01\n清掃,2026-01-02\n"));
  await waitForGridDrawn(page);
  const W = [160, 120];

  // 日付の列で入力を始め、続けて打つ。日付の列なので確定すると日付になる
  await clickCell(page, 0, 1, W);
  await page.keyboard.press("F2");
  // 入力欄に今の値が入る（入力が始まる）のを待ってから押す
  await expect(page.getByTestId("cell-editor")).toHaveValue("2026-01-01");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press(TODAY);
  await expect(page.getByTestId("cell-editor")).toHaveValue("2026-12-06");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("2026-12-06");

  // 2行を選んで今の日時：日付の列には日付だけが入る
  await clickCell(page, 1, 1, W);
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press(NOW);
  await expect.poll(() => cellText(page, 1, 1)).toBe("2026-12-06");

  // テキストの列では入れずに、理由と代わりの方法を出す
  await clickCell(page, 0, 0, W);
  await page.keyboard.press(TODAY);
  await expect(page.getByTestId("error")).toContainText("「件名」はテキストの列なので、日付を入れられません。「列の設定」で型を日付にしてください");
  expect(await cellText(page, 0, 0)).toBe("点検");
});
