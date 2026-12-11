import { expect, test, type Page } from "@playwright/test";
import { cellText, csv, importCsv, openApp, waitForGridDrawn } from "./helpers";

// 列の幅に入りきらない文字は、入るところまで見せて最後を「…」にする（値は変えない）
const LONG = "とても長い件名です。".repeat(20);
const DATA = `件名,数量\n${LONG},3\n短い件名,5\n`;

const shown = (page: Page, row: number, col: number) =>
  page.evaluate(([r, c]) => window.__frogel!.grid!.cellShownText(r!, c!), [row, col]);

test("入りきらない文字は「…」で省略して見せる。値はそのまま", async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("件名.csv", DATA));
  await waitForGridDrawn(page);
  // 行の値が届くまでは見える文字がない（undefined）ので、届くのを待つ
  await expect.poll(() => shown(page, 0, 0)).toBeTruthy();
  const first = await shown(page, 0, 0);
  expect(first!.endsWith("…")).toBe(true);
  expect(LONG.startsWith(first!.slice(0, -1))).toBe(true);
  expect(first!.length).toBeLessThan(LONG.length);
  // 入りきる文字は、そのまま
  expect(await shown(page, 1, 0)).toBe("短い件名");
  expect(await shown(page, 0, 1)).toBe("3");
  // 値は省略しない
  expect(await cellText(page, 0, 0)).toBe(LONG);
});
