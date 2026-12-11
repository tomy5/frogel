import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { activeTable, cellText, chooseFileToOpen, downloadAs, dropFile, openApp, waitForGridDrawn } from "./helpers";

test("Excel 形式（.xlsx）を「開く」とドロップで開ける。シートがテーブルになり、型も戻る", async ({ page }, testInfo) => {
  await openApp(page);
  await chooseFileToOpen(page, "../samples/csv/01_売上_基本.csv");
  await waitForGridDrawn(page);
  const download = await downloadAs(page, "Excel");
  const path = testInfo.outputPath("売上の表.xlsx");
  await download.saveAs(path);

  // 「開く」から選ぶ
  await chooseFileToOpen(page, path);
  await expect(page.getByText("「売上の表.xlsx」を開きました")).toBeVisible();
  await expect(page.getByTestId("book-name")).toHaveText("売上の表");
  await expect(activeTable(page)).toHaveText("01_売上_基本");
  await waitForGridDrawn(page);
  await expect.poll(() => cellText(page, 0, 0)).toBe("2026-11-01");
  await expect.poll(() => cellText(page, 0, 1)).toBe("福岡");

  // ドロップでも開ける
  await dropFile(page, {
    name: "ドロップ.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: readFileSync(path),
  });
  await expect(page.getByText("「ドロップ.xlsx」を開きました")).toBeVisible();
  await expect(page.getByTestId("book-name")).toHaveText("ドロップ");
});

test("Excel のファイルでないものや、.xlsb は理由を出して断る", async ({ page }) => {
  await openApp(page);
  await chooseFileToOpen(page, { name: "偽物.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("not excel") });
  await expect(page.getByText("「偽物.xlsx」を開けませんでした。Excel のファイルではないようです")).toBeVisible();
  await chooseFileToOpen(page, { name: "古い.xlsb", mimeType: "application/octet-stream", buffer: Buffer.from("x") });
  await expect(page.getByText("バイナリ形式（.xlsb）のブックは読めないので")).toBeVisible();
});
