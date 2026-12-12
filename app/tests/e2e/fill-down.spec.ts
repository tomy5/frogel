import { expect, test, type Page } from "@playwright/test";
import { cellText, clickCell, csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "./helpers";

// セルの右下のつまみをダブルクリックすると、選んだセルの続きを最後の行まで入れる（⌘D でも同じ）
const DATA = "番号,日付,コード,支店\n1,2026-12-01,A-001,東京\n2,,,大阪\n,,,東京\n,,,大阪\n,,,東京\n";
const W = [120, 120, 120, 120];

const column = (page: Page, col: number, rows: number) => Promise.all(Array.from({ length: rows }, (_, r) => cellText(page, r, col)));

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("連番.csv", DATA));
  await waitForGridDrawn(page);
});

/** 範囲を選び、右下のつまみをダブルクリックする */
async function fillByHandle(page: Page, rowStart: number, rowEnd: number, colStart: number, colEnd: number) {
  await page.evaluate(
    ([r0, r1, c0, c1]) => window.__frogel!.grid!.select({ anchor: { row: r0!, col: c0! }, focus: { row: r1!, col: c1! } }),
    [rowStart, rowEnd, colStart, colEnd],
  );
  // つまみが選んだ範囲の右下の角に描かれるまで待つ
  const handleAtCorner = () =>
    page.evaluate(
      ([r, c]) => {
        const g = window.__frogel!.grid!;
        const p = g.fillHandlePoint;
        const cell = g.cellBox(r!, c!);
        return p !== null && cell !== null && Math.abs(p.x - (cell.x + cell.width)) < 3 && Math.abs(p.y - (cell.y + cell.height)) < 3;
      },
      [rowEnd, colEnd],
    );
  await expect.poll(handleAtCorner).toBe(true);
  const point = (await page.evaluate(() => window.__frogel!.grid!.fillHandlePoint))!;
  const box = (await page.evaluate(() => window.__frogel!.grid!.canvas.getBoundingClientRect().toJSON())) as { x: number; y: number };
  await page.mouse.dblclick(box.x + point.x, box.y + point.y);
}

test("2つの数値を選んでつまみをダブルクリックすると、同じ差で最後の行まで続く。元に戻せる", async ({ page }) => {
  await fillByHandle(page, 0, 1, 0, 0);
  await expect.poll(() => column(page, 0, 5)).toEqual(["1", "2", "3", "4", "5"]);
  await expect(page.getByTestId("notice")).toHaveText("3行に続きを入れました");
  // 選んだ範囲は変えない
  expect(await page.evaluate(() => window.__frogel!.grid!.selection)).toEqual({ anchor: { row: 0, col: 0 }, focus: { row: 1, col: 0 } });
  await expect(await ribbonButton(page, "元に戻す")).toHaveAttribute("title", /続きを入れる/);
  await (await ribbonButton(page, "元に戻す")).click();
  await expect.poll(() => column(page, 0, 5)).toEqual(["1", "2", "", "", ""]);
});

test("列を固定していても、固定していない列・固定した列のどちらでもつまみが使える", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await (await ribbonButton(page, "列の設定")).click();
  const panel = page.getByRole("complementary", { name: "列の設定" });
  await panel.getByRole("button", { name: "この列まで固定" }).click();
  await expect(panel).toContainText("左から1列を固定しています");

  await fillByHandle(page, 0, 0, 1, 1);
  await expect.poll(() => column(page, 1, 5)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]);
  await fillByHandle(page, 0, 1, 0, 0);
  await expect.poll(() => column(page, 0, 5)).toEqual(["1", "2", "3", "4", "5"]);
});

test("固定した列の右端でも、つまみが固定の境目の線に隠れず、四角の全体が同じ色で見える", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await (await ribbonButton(page, "列を固定")).click();
  await expect(page.getByTestId("notice")).toHaveText("左から1列を固定しました");
  await clickCell(page, 1, 0, W);

  /** つまみの中心からずらした場所の色 [赤, 緑, 青] */
  const colorsAt = (offsets: [number, number][]) =>
    page.evaluate((list) => {
      const g = window.__frogel!.grid!;
      const p = g.fillHandlePoint;
      if (!p) return [];
      const scale = g.canvas.width / g.canvas.clientWidth;
      const ctx = g.canvas.getContext("2d")!;
      return list.map(([dx, dy]) => [...ctx.getImageData(Math.round((p.x + dx) * scale), Math.round((p.y + dy) * scale), 1, 1).data.slice(0, 3)]);
    }, offsets);
  /** 選択の枠の色（青が強い）か。固定の境目の線は灰色、余白は白 */
  const isBlue = ([r, , b]: number[]) => b! - r! > 100;

  // 境目の線が描かれるまで待つ（固定が効く前は線がなく、つまみが欠ける作りでも通ってしまうため）。
  // つまみの上、セルの右の辺の色が、選択の枠の青から線の灰色に変わる
  await expect.poll(async () => (await colorsAt([[0, -15]])).map(isBlue)).toEqual([false]);
  // つまみの中心と四隅の近くが、すべて選択の枠の色
  const corners = await colorsAt([[0, 0], [-2, -2], [2, -2], [-2, 2], [2, 2]]);
  expect(corners.map(isBlue)).toEqual([true, true, true, true, true]);
});

test("日付は1日ずつ、末尾が数字の文字は桁をそろえて1つずつ増える。2列まとめて入れられる", async ({ page }) => {
  await fillByHandle(page, 0, 0, 1, 2);
  await expect.poll(() => column(page, 1, 5)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]);
  expect(await column(page, 2, 5)).toEqual(["A-001", "A-002", "A-003", "A-004", "A-005"]);
});

test("下に値があるときは上書きしてよいか聞く。やめると変えず、上書きすると選んだ値を繰り返す", async ({ page }) => {
  await fillByHandle(page, 0, 1, 3, 3);
  const confirm = page.getByRole("dialog", { name: "最後の行まで続きを入れる" });
  await expect(confirm).toContainText("3件の値を上書きします");
  await confirm.getByRole("button", { name: "やめる" }).click();
  expect(await column(page, 3, 5)).toEqual(["東京", "大阪", "東京", "大阪", "東京"]);

  await page.evaluate(() => window.__frogel!.grid!.select({ anchor: { row: 0, col: 3 }, focus: { row: 0, col: 3 } }));
  // 画面が1セルの選択に追いついてから押す
  await expect(page.getByTestId("selection-size")).toBeHidden();
  await page.keyboard.press("ControlOrMeta+KeyD");
  await expect(confirm).toContainText("4件の値を上書きします");
  await confirm.getByRole("button", { name: "上書きして入れる" }).click();
  await expect.poll(() => column(page, 3, 5)).toEqual(["東京", "東京", "東京", "東京", "東京"]);
});

test("絞り込み中は、見えている行だけに入れる", async ({ page }) => {
  await clickCell(page, 0, 3, W);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  const popover = page.getByTestId("filter-popover");
  await popover.getByRole("checkbox", { name: /大阪/ }).uncheck();
  await page.getByTestId("filter-apply").click();
  await expect(page.getByTestId("table-size")).toContainText("3 / 5行を表示");

  await fillByHandle(page, 0, 0, 0, 0);
  await expect.poll(() => column(page, 0, 3)).toEqual(["1", "1", "1"]);
  await page.getByTestId("filter-clear-all").click();
  await expect.poll(() => column(page, 0, 5)).toEqual(["1", "2", "1", "", "1"]);
});

test("一番下の行を選ぶとつまみを出さず、⌘D では理由を出す", async ({ page }) => {
  await page.evaluate(() => window.__frogel!.grid!.select({ anchor: { row: 4, col: 3 }, focus: { row: 4, col: 3 } }));
  // 選んだセルが画面（React）に届いてから押す
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.keyboard.press("ControlOrMeta+KeyD");
  await expect(page.getByRole("alert")).toContainText("選んだセルより下に行がないので");
  expect(await page.evaluate(() => window.__frogel!.grid!.fillHandlePoint)).toBeNull();
});
