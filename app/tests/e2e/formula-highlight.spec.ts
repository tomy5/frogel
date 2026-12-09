import { expect, test, type Page } from "@playwright/test";
import { csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "./helpers";

// 数式の入力欄では、列名・関数名・文字・数を色分けする（色を付けた文字を欄の上に重ね、欄の文字は透明にする）
const DATA = "商品,単価,数量\nりんご,100,3\nみかん,200,0\n";
const FORMULA = 'IF([単価] * [数量] >= 300, "大口", ROUND([単価], 0))';

const panel = (page: Page) => page.getByRole("complementary", { name: "列の設定" });
const formulaInput = (page: Page) => panel(page).getByRole("textbox", { name: "数式" });
const editor = (page: Page) => page.getByTestId("cell-editor");

/** 色分けした部分の「種類:文字」 */
const parts = (page: Page, scope: "panel" | "cell") =>
  page.evaluate((s) => {
    const root = s === "panel" ? document.querySelector("aside .formula-highlight") : document.querySelector(".cell-editor-highlight");
    return [...(root?.querySelectorAll("span[class^=fx-]") ?? [])].map((e) => `${e.className.replace("fx-", "")}:${e.textContent}`);
  }, scope);

/** 重ねた文字と入力欄の位置・大きさが同じか、入力欄の文字が透明か */
const aligned = (page: Page, input: string, overlay: string) =>
  page.evaluate(
    ([i, o]) => {
      const a = document.querySelector<HTMLElement>(i!)!;
      const b = document.querySelector<HTMLElement>(o!)!;
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      const same = Math.abs(ra.left - rb.left) < 0.5 && Math.abs(ra.top - rb.top) < 0.5 && Math.abs(ra.width - rb.width) < 0.5;
      return { same, transparent: getComputedStyle(a).color === "rgba(0, 0, 0, 0)", hidden: b.hidden };
    },
    [input, overlay],
  );

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("売上.csv", DATA));
  await waitForGridDrawn(page);
});

test("列の設定の数式の欄：打っているあいだも、欄から離れても色分けする", async ({ page }) => {
  await page.getByRole("grid", { name: "表" }).press("ArrowRight");
  await page.getByRole("grid", { name: "表" }).press("ArrowRight");
  await (await ribbonButton(page, "計算列を追加")).click();
  await formulaInput(page).fill(FORMULA);
  const expected = ["function:IF", "column:[単価]", "column:[数量]", "number:300", 'string:"大口"', "function:ROUND", "column:[単価]", "number:0"];
  expect(await parts(page, "panel")).toEqual(expected);
  expect(await aligned(page, "aside .formula-input textarea", "aside .formula-highlight")).toEqual({ same: true, transparent: true, hidden: false });
  await formulaInput(page).press("ControlOrMeta+Enter");
  await page.getByRole("grid", { name: "表" }).focus();
  expect(await parts(page, "panel")).toEqual(expected);
});

test("セルで「=」から打つ数式は色分けし、ふつうの値を打つときは色分けしない", async ({ page }) => {
  await page.evaluate(() => window.__inoshika!.grid!.select({ anchor: { row: 0, col: 3 }, focus: { row: 0, col: 3 } }));
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type(`=${FORMULA}`);
  expect(await parts(page, "cell")).toEqual(["function:IF", "column:[単価]", "column:[数量]", "number:300", 'string:"大口"', "function:ROUND", "column:[単価]", "number:0"]);
  expect(await aligned(page, ".cell-editor", ".cell-editor-highlight")).toEqual({ same: true, transparent: true, hidden: false });
  await page.keyboard.press("Escape");
  // テキストの列でふつうに打つときは重ねない
  await page.evaluate(() => window.__inoshika!.grid!.select({ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } }));
  await page.keyboard.type("[単価] 100");
  expect((await aligned(page, ".cell-editor", ".cell-editor-highlight")).hidden).toBe(true);
  expect((await aligned(page, ".cell-editor", ".cell-editor-highlight")).transparent).toBe(false);
});

test("数式の中の空白・タブ・全角の空白には印を重ねる（文字はそのまま）", async ({ page }) => {
  await page.getByRole("grid", { name: "表" }).press("ArrowRight");
  await page.getByRole("grid", { name: "表" }).press("ArrowRight");
  await (await ribbonButton(page, "計算列を追加")).click();
  await formulaInput(page).fill('[単価] *\t[数量] & "大　口 "');
  const marks = await page.evaluate(() =>
    [...document.querySelectorAll("aside .formula-highlight .ws")].map((e) => `${e.className.replace("ws ws-", "")}=${getComputedStyle(e, "::before").content}`),
  );
  // 「] *」「*→[」「] &」「& "」の空白とタブ、「大　口」の全角の空白、「口 "」の空白
  expect(marks).toEqual(['space="·"', 'tab="→"', 'space="·"', 'space="·"', 'wide=""', 'space="·"']);
  // 重ねた文字は欄の中身と同じ
  expect(await page.locator("aside .formula-highlight").textContent()).toBe('[単価] *\t[数量] & "大　口 "');
});
