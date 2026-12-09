import { expect, test, type Page } from "@playwright/test";
import { cellText, csv, importCsv, openApp, openSaved, ribbonButton, saveBook, selection, waitForGridDrawn } from "./helpers";

// 行と列を入れ替えた表示：見せ方だけを変え、データは変えない。入れ替えたあいだは読み取りのみ
const DATA = "支店,担当者,金額\n東京,佐藤,500\n大阪,鈴木,300\n名古屋,田中,200\n";
const MESSAGE = "行と列を入れ替えて表示しているあいだは変更できません。表示タブの「行と列を入れ替え」をもう一度押すと元に戻ります";

const transposed = (page: Page) => page.evaluate(() => window.__inoshika!.grid!.isTransposed);

/** 入れ替えた表示で、元の row 行・col 列のセルを押す（元の行は横、元の列は縦に並ぶ） */
async function clickTransposed(page: Page, row: number, col: number, shift = false): Promise<void> {
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const cell = await page.evaluate(([r, c]) => window.__inoshika!.grid!.cellBox(r!, c!), [row, col]);
  expect(cell).not.toBeNull();
  if (shift) await page.keyboard.down("Shift");
  await page.mouse.click(box.x + cell!.x + cell!.width / 2, box.y + cell!.y + cell!.height / 2);
  if (shift) await page.keyboard.up("Shift");
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("支店別.csv", DATA));
  await waitForGridDrawn(page);
});

test("「行と列を入れ替え」で、元の行が横・元の列が縦に並ぶ。データと選択はそのまま", async ({ page }) => {
  const button = await ribbonButton(page, "行と列を入れ替え");
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await page.evaluate(() => window.__inoshika!.grid!.select({ anchor: { row: 1, col: 2 }, focus: { row: 1, col: 2 } }));
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  expect(await transposed(page)).toBe(true);
  await expect(page.getByTestId("notice")).toHaveText("行と列を入れ替えて表示しました（読み取りのみ）");
  await waitForGridDrawn(page);
  // 値は元の表の行と列の番号のまま
  expect(await cellText(page, 1, 2)).toBe("300");
  // 選んでいたセルも同じ（元の2行目・3列目）
  expect((await selection(page)).anchor).toEqual({ row: 1, col: 2 });

  // 元の行は横に並ぶ：元の1行目のセルは元の0行目のセルの右、元の列は縦に並ぶ：元の1列目は0列目の下
  const boxes = await page.evaluate(() => {
    const g = window.__inoshika!.grid!;
    return { a: g.cellBox(0, 0)!, right: g.cellBox(1, 0)!, below: g.cellBox(0, 1)! };
  });
  expect(boxes.right.x).toBeGreaterThan(boxes.a.x);
  expect(boxes.right.y).toBe(boxes.a.y);
  expect(boxes.below.y).toBeGreaterThan(boxes.a.y);
  expect(boxes.below.x).toBe(boxes.a.x);
  // 横の幅はすべて同じ
  expect(boxes.a.width).toBe(120);
  expect(boxes.right.width).toBe(120);

  // 押したセルを選ぶ
  await clickTransposed(page, 2, 1);
  expect((await selection(page)).anchor).toEqual({ row: 2, col: 1 });
  // 矢印は見た目の向きに動く：→ で次の件（元の次の行）、↓ で元の次の列
  await page.keyboard.press("ArrowLeft");
  expect((await selection(page)).anchor).toEqual({ row: 1, col: 1 });
  await page.keyboard.press("ArrowDown");
  expect((await selection(page)).anchor).toEqual({ row: 1, col: 2 });
  // 一番下の空の行・右端の空の列へは動かない
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  expect((await selection(page)).anchor).toEqual({ row: 2, col: 2 });

  // もう一度押すと元の表示に戻る
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "false");
  expect(await transposed(page)).toBe(false);
  await expect(page.getByTestId("notice")).toHaveText("元の表示に戻しました");
  expect(await cellText(page, 1, 2)).toBe("300");
});

test("入れ替えたあいだは読み取りのみ：入力・消去・貼り付け・並べ替えなどは理由を出して止める", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await (await ribbonButton(page, "行と列を入れ替え")).click();
  await waitForGridDrawn(page);
  await clickTransposed(page, 0, 2);

  // 文字を打っても入力は始まらない
  await page.keyboard.type("9");
  await expect(page.getByTestId("notice")).toHaveText(MESSAGE);
  await expect(page.getByTestId("cell-editor")).toHaveValue("");
  // Delete・Enter でも変えない
  await page.keyboard.press("Delete");
  await page.keyboard.press("Enter");
  expect(await cellText(page, 0, 2)).toBe("500");
  // 貼り付けも止める
  await page.evaluate(() => navigator.clipboard.writeText("1"));
  await page.keyboard.press("ControlOrMeta+v");
  expect(await cellText(page, 0, 2)).toBe("500");
  // ダブルクリックでも入力しない
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const cell = (await page.evaluate(() => window.__inoshika!.grid!.cellBox(0, 2)))!;
  await page.mouse.dblclick(box.x + cell.x + cell.width / 2, box.y + cell.y + cell.height / 2);
  await expect(page.getByTestId("cell-editor")).toHaveValue("");
  expect(await cellText(page, 0, 2)).toBe("500");

  // 値や並びを変えるボタンは使えない（理由はマウスを当てると出る）
  for (const name of ["貼り付け", "切り取り", "列の設定", "桁区切り"]) {
    const b = await ribbonButton(page, name);
    await expect(b).toBeDisabled();
    await expect(b).toHaveAttribute("title", new RegExp(`^${MESSAGE}`));
  }
  // コピーは使える
  await expect(await ribbonButton(page, "コピー")).toBeEnabled();
  // ショートカットキーで行おうとしても、理由を出す
  await page.getByRole("grid", { name: "表" }).click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ControlOrMeta+Alt+o");
  await expect(page.getByTestId("notice")).toHaveText(`昇順で並べ替え：${MESSAGE}`);
  expect(await cellText(page, 0, 2)).toBe("500");
  // 変更していないので、元に戻す操作もない
  await (await ribbonButton(page, "行と列を入れ替え")).click();
  await expect(await ribbonButton(page, "元に戻す")).toBeDisabled();
});

test("入れ替えた表示でのコピーは、見えているとおりの並びになる", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await (await ribbonButton(page, "行と列を入れ替え")).click();
  await waitForGridDrawn(page);
  // 元の0〜1行目の支店・担当者（見た目では、2件ぶん横・2列ぶん縦）
  await clickTransposed(page, 0, 0);
  await clickTransposed(page, 1, 1, true);
  await page.keyboard.press("ControlOrMeta+c");
  await expect(page.getByTestId("notice")).toHaveText("4セルをコピーしました");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("東京\t大阪\n佐藤\t鈴木");
});

test("⇧⌥⌘X（Windows は Ctrl+Alt+Shift+X）で切り替えられる。開き直すと元の表示に戻る", async ({ page }) => {
  await page.getByRole("grid", { name: "表" }).click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ControlOrMeta+Alt+Shift+x");
  await expect.poll(() => transposed(page)).toBe(true);
  await page.keyboard.press("ControlOrMeta+Alt+Shift+x");
  await expect.poll(() => transposed(page)).toBe(false);

  await page.keyboard.press("ControlOrMeta+Alt+Shift+x");
  await expect.poll(() => transposed(page)).toBe(true);
  // 保存して開き直すと、元の表示に戻る（テーブルごとには覚えない）
  const saved = await saveBook(page);
  // 新しいページで開き直す（「新規」は新しいタブで開くので、同じタブを読み込み直す）
  await openApp(page);
  await expect.poll(() => transposed(page)).toBe(false);
  await openSaved(page, saved);
  await waitForGridDrawn(page);
  expect(await transposed(page)).toBe(false);
  await expect(await ribbonButton(page, "行と列を入れ替え")).toHaveAttribute("aria-pressed", "false");
});

test("入れ替えた表示でも検索はできる。置換は止める", async ({ page }) => {
  await (await ribbonButton(page, "行と列を入れ替え")).click();
  await waitForGridDrawn(page);
  await page.keyboard.press("ControlOrMeta+f");
  await page.getByRole("search").getByRole("textbox").first().fill("鈴木");
  await expect.poll(async () => (await selection(page)).anchor).toEqual({ row: 1, col: 1 });
  // 置換の欄を開いても、置換のボタンは使えない
  await page.getByRole("button", { name: "置換の欄を開く" }).click();
  await expect(page.getByTestId("replace-all")).toBeDisabled();
  await expect(page.getByTestId("replace-one")).toBeDisabled();
});
