import { expect, test, type Page } from "@playwright/test";
import { importCsv, previewCsv } from "../../src/engine/io/csvLoader";
import { writeXlsx } from "../../src/engine/file/xlsx";
import { readXlsx } from "../../src/engine/file/xlsxReader";
import { defaultContext } from "../../src/engine/types/values";
import { Workbook } from "../../src/engine/workbook";
import { writeFrogel } from "../../src/engine/file/frogel";
import { macroBook } from "../../src/macro/api";
import { activeTable, cellText, openApp, ribbonButton, waitForGridDrawn } from "./helpers";

// 手元のファイルへの保存（Chrome・Edge）。ファイルを選ぶ画面は、メモリの中の偽物のファイルに置き換える。
// window.__fs.files：名前 → 中身と最終更新の時刻。__fs.nextSave / nextOpen：次に選ぶファイルの名前（null はキャンセル）。
// __fs.savePickers：保存先を選ぶ画面に渡した設定

type FakeFs = {
  files: Record<string, { bytes: number[]; lastModified: number }>;
  nextSave: string | null;
  nextOpen: string | null;
  savePickers: { suggestedName: string; first: string }[];
  /** 書き込みの最後（close）にかける時間（Chrome の書き込みの確かめのまね） */
  closeDelay?: number;
  /** 書き込みを終えた回数 */
  writes?: number;
};

async function installFakeFs(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const fs: FakeFs = { files: {}, nextSave: null, nextOpen: null, savePickers: [] };
    (window as unknown as { __fs: FakeFs }).__fs = fs;
    let clock = 1_000_000;
    const handle = (name: string) => ({
      kind: "file",
      name,
      async getFile() {
        const f = fs.files[name];
        if (!f) throw new DOMException("なし", "NotFoundError");
        return new File([new Uint8Array(f.bytes)], name, { lastModified: f.lastModified });
      },
      async queryPermission() {
        return "granted";
      },
      async createWritable() {
        let data: Blob = new Blob([]);
        return {
          async write(blob: Blob) {
            data = blob;
          },
          async close() {
            await new Promise((r) => setTimeout(r, fs.closeDelay ?? 0));
            fs.files[name] = { bytes: [...new Uint8Array(await data.arrayBuffer())], lastModified: ++clock };
            fs.writes = (fs.writes ?? 0) + 1;
          },
        };
      },
    });
    const abort = () => new DOMException("キャンセル", "AbortError");
    const w = window as unknown as Record<string, unknown>;
    // ファイルの場所を作る（インストールしたアプリでダブルクリックして開いたときのまね）
    w["__fsHandle"] = handle;
    w["showSaveFilePicker"] = async (options: { suggestedName: string; types: { accept: Record<string, string[]> }[] }) => {
      fs.savePickers.push({ suggestedName: options.suggestedName, first: Object.values(options.types[0]!.accept)[0]![0]! });
      if (fs.nextSave === null) throw abort();
      return handle(fs.nextSave);
    };
    w["showOpenFilePicker"] = async () => {
      if (fs.nextOpen === null) throw abort();
      return [handle(fs.nextOpen)];
    };
  });
}

const fs = (page: Page) => page.evaluate(() => (window as unknown as { __fs: FakeFs }).__fs);
const setFs = (page: Page, patch: Partial<FakeFs>) =>
  page.evaluate((p) => Object.assign((window as unknown as { __fs: FakeFs }).__fs, p), patch);
const fileText = async (page: Page, name: string) => Buffer.from((await fs(page)).files[name]!.bytes).toString("utf8");

/** ファイル（中身は文字かバイト）を置き、「開く」で選ぶ */
async function openLocalFile(page: Page, name: string, content: string | Buffer) {
  const data = typeof content === "string" ? Buffer.from(content, "utf8") : content;
  await page.evaluate(
    ({ name, bytes }) => {
      const fs = (window as unknown as { __fs: FakeFs }).__fs;
      fs.files[name] = { bytes, lastModified: 500 };
      fs.nextOpen = name;
    },
    { name, bytes: [...data] },
  );
  await (await ribbonButton(page, "開く")).click();
  await expect(page.getByText(`「${name}」を開きました`)).toBeVisible();
  await waitForGridDrawn(page);
  // 開いたあと、表にフォーカスが移ってから打つ（移る前に打つと、入力が別のセルに入ることがある）
  await expect(page.getByTestId("cell-editor")).toBeFocused();
}

/** 左上のセルに入力する（選んでいるのは左上のセル。入力したあと左上に戻す） */
async function typeFirstCell(page: Page, value: string) {
  const editor = page.getByTestId("cell-editor");
  await editor.focus();
  await page.keyboard.type(value);
  await page.keyboard.press("Enter");
  // 確定し終える（入力欄が入力していない状態に戻る）まで待ってから、次のキーを押す
  await expect(editor).toHaveClass(/\bidle\b/);
  await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "unsaved");
  await page.keyboard.press("ArrowUp");
}

const status = (page: Page) => page.getByTestId("save-status");

test.beforeEach(async ({ page }) => {
  await installFakeFs(page);
  await openApp(page, { fileSave: true });
});

test("新しいブックは、初めの保存で保存先を選び、次からはそのファイルに上書きする。ダウンロードは出ない", async ({ page }) => {
  await page.getByRole("tab", { name: "ファイル" }).click();
  await expect(page.getByRole("banner").getByRole("button", { name: "ダウンロード" })).toHaveCount(0);
  await expect(page.getByTestId("save-target")).toHaveCount(0);

  await typeFirstCell(page, "1200");
  // キャンセルしたら何もしない
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(async () => (await fs(page)).savePickers.length).toBe(1);
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");

  await setFs(page, { nextSave: "売上.frogel" });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("「売上.frogel」に保存しました")).toBeVisible();
  const pickers = (await fs(page)).savePickers;
  expect(pickers.at(-1)).toEqual({ suggestedName: pickers.at(-1)!.suggestedName, first: ".frogel" });
  expect(pickers.at(-1)!.suggestedName).toMatch(/\.frogel$/);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(page.getByTestId("book-name")).toHaveText("売上");
  await expect(page.getByTestId("save-target")).toHaveText("売上.frogel");
  const first = (await fs(page)).files["売上.frogel"]!;

  // 2回目からは選ばずに上書きする（Frogel 形式なので確かめない）
  await typeFirstCell(page, "1500");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  expect((await fs(page)).savePickers).toHaveLength(2);
  expect((await fs(page)).files["売上.frogel"]!.lastModified).toBeGreaterThan(first.lastModified);
});

test("開いた CSV には、初めの1回だけ確かめてから上書きする。ほかで書き換えられていたら確かめる", async ({ page }) => {
  await openLocalFile(page, "売上.csv", "支店,金額\n東京,1200\n大阪,300\n");
  await expect(page.getByTestId("save-target")).toHaveText("売上.csv");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await typeFirstCell(page, "福岡");

  // 初めての上書き：値だけになることを確かめる。やめたら書かない
  await page.keyboard.press("ControlOrMeta+s");
  const confirm = page.getByRole("dialog", { name: "「売上.csv」に上書き保存" });
  await expect(confirm).toContainText("値だけを書きます");
  await confirm.getByRole("button", { name: "やめる" }).click();
  expect(await fileText(page, "売上.csv")).toBe("支店,金額\n東京,1200\n大阪,300\n");

  await page.keyboard.press("ControlOrMeta+s");
  await confirm.getByRole("button", { name: "上書き保存" }).click();
  await expect(page.getByText("「売上.csv」に保存しました")).toBeVisible();
  expect(await fileText(page, "売上.csv")).toBe("﻿支店,金額\r\n福岡,1200\r\n大阪,300\r\n");
  expect((await fs(page)).savePickers).toHaveLength(0);

  // 2回目は確かめない
  await typeFirstCell(page, "札幌");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  expect(await fileText(page, "売上.csv")).toContain("札幌,");

  // ほかのアプリで書き換えられた
  await page.evaluate(() => {
    (window as unknown as { __fs: FakeFs }).__fs.files["売上.csv"]!.lastModified = 99_999_999;
  });
  await typeFirstCell(page, "那覇");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(confirm).toContainText("ほかのアプリなどで書き換えられています");
  await confirm.getByRole("button", { name: "やめる" }).click();
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
  expect(await fileText(page, "売上.csv")).toContain("札幌,");
  await page.keyboard.press("ControlOrMeta+s");
  await confirm.getByRole("button", { name: "上書き保存" }).click();
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  expect(await fileText(page, "売上.csv")).toContain("那覇,");
});

test("CSV にテーブルが2つ以上あれば上書きせず、名前を付けて保存で形式を変えられる", async ({ page }) => {
  await openLocalFile(page, "売上.csv", "支店,金額\n東京,1200\n");
  await page.getByRole("button", { name: "新しいテーブル" }).click();
  await expect(activeTable(page)).toHaveText("テーブル1");
  await waitForGridDrawn(page);
  await typeFirstCell(page, "1");
  await page.keyboard.press("ControlOrMeta+s");
  await page.getByRole("dialog", { name: "「売上.csv」に上書き保存" }).getByRole("button", { name: "上書き保存" }).click();
  await expect(page.getByTestId("error")).toContainText("CSV のファイルに入るのはテーブル1つだけです（今は2つ）");
  expect(await fileText(page, "売上.csv")).toBe("支店,金額\n東京,1200\n");

  // 名前を付けて保存：今の形式（CSV）を初めに出す。.xlsx を選べば Excel 形式で書く
  await setFs(page, { nextSave: "売上.xlsx" });
  await (await ribbonButton(page, "名前を付けて保存")).click();
  await expect(page.getByText("「売上.xlsx」に保存しました")).toBeVisible();
  expect((await fs(page)).savePickers.at(-1)).toEqual({ suggestedName: "売上.csv", first: ".csv" });
  expect((await fs(page)).files["売上.xlsx"]!.bytes.slice(0, 2)).toEqual([0x50, 0x4b]);
  await expect(page.getByTestId("save-target")).toHaveText("売上.xlsx");
  await expect(status(page)).toHaveAttribute("data-status", "saved");

  // 保存できない拡張子は理由を出す
  await setFs(page, { nextSave: "売上.txt" });
  await (await ribbonButton(page, "名前を付けて保存")).click();
  await expect(page.getByTestId("error")).toContainText("「売上.txt」には保存できません");
});

test("Excel 形式で開いたファイルは Excel 形式で上書きし、開き直すと同じ値が出る", async ({ page }) => {
  await openLocalFile(page, "売上.csv", "支店,金額\n東京,1200\n");
  await setFs(page, { nextSave: "売上.xlsx" });
  await (await ribbonButton(page, "名前を付けて保存")).click();
  await expect(page.getByText("「売上.xlsx」に保存しました")).toBeVisible();

  await setFs(page, { nextOpen: "売上.xlsx" });
  await (await ribbonButton(page, "開く")).click();
  await expect(page.getByText("「売上.xlsx」を開きました")).toBeVisible();
  await waitForGridDrawn(page);
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  await typeFirstCell(page, "大阪");
  await page.keyboard.press("ControlOrMeta+s");
  const confirm = page.getByRole("dialog", { name: "「売上.xlsx」に上書き保存" });
  await expect(confirm).toContainText("数式・セルの色や罫線・グラフ・コメント");
  await confirm.getByRole("button", { name: "上書き保存" }).click();
  await expect(status(page)).toHaveAttribute("data-status", "saved");

  await (await ribbonButton(page, "開く")).click();
  await waitForGridDrawn(page);
  await expect.poll(() => cellText(page, 0, 0)).toBe("大阪");
});

test("選ぶ画面を使わずに開いたファイルは、初めの保存で場所を選ぶ", async ({ page }) => {
  // 選ぶ画面を使わない（ファイルの場所がない）
  await page.getByTestId("open-file-input").setInputFiles({ name: "古い.csv", mimeType: "text/csv", buffer: Buffer.from("a\n1\n") });
  await expect(page.getByText("「古い.csv」を開きました")).toBeVisible();
  await expect(page.getByTestId("save-target")).toHaveCount(0);
  await typeFirstCell(page, "2");
  await page.keyboard.press("ControlOrMeta+s");
  // 場所がわからないので選んでもらう（初めは開いたときの形式）
  await expect.poll(async () => (await fs(page)).savePickers.at(-1)).toEqual({ suggestedName: "古い.csv", first: ".csv" });
});

test("ヘルプには、手元のファイルに保存することを書き、ダウンロードのショートカットキーは出さない", async ({ page }) => {
  await page.getByRole("tab", { name: "ヘルプ" }).click();
  const ribbon = page.getByRole("banner").getByRole("toolbar", { name: "メニュー" });
  await ribbon.getByRole("button", { name: "Frogel について" }).click();
  const about = page.getByRole("dialog", { name: "Frogel について" });
  await expect(about).toContainText("データはこのパソコンのファイルに保存され");
  await about.getByRole("button", { name: "閉じる" }).click();
  await ribbon.getByRole("button", { name: "ショートカットキー" }).click();
  const keys = page.getByRole("dialog", { name: "ショートカットキー" });
  await expect(keys).toContainText("名前を付けて保存");
  await expect(keys).not.toContainText("ダウンロード");
});

/** 本文のフォントを決めた .xlsx（ほかの Excel で作ったファイルの代わり） */
async function xlsxWithFont(font: { name: string; size: number }): Promise<Buffer> {
  const ctx = defaultContext();
  const blob = new Blob(["支店,金額\n東京,1200\n"]);
  const specs = (await previewCsv(blob, ctx)).columns.map((c) => ({ type: c.type, format: c.format, options: c.options }));
  const { table } = await importCsv(blob, specs, { id: "t1", name: "売上", ctx });
  const { file } = await writeXlsx([table], { font });
  return Buffer.from(await file.arrayBuffer());
}

const fontOf = async (page: Page, name: string) => (await readXlsx(new Blob([new Uint8Array((await fs(page)).files[name]!.bytes)]))).font;

test("ほかのフォントの Excel のファイルに上書きするときは、等幅の BIZ UDゴシックに変えることを知らせて変える", async ({ page }) => {
  await openLocalFile(page, "游.xlsx", await xlsxWithFont({ name: "游ゴシック", size: 10 }));
  await typeFirstCell(page, "大阪");
  await page.keyboard.press("ControlOrMeta+s");
  const confirm = page.getByRole("dialog", { name: "「游.xlsx」に上書き保存" });
  await expect(confirm).toContainText("本文のフォントは、元の「游ゴシック」から BIZ UDゴシック に変えます。BIZ UDゴシック は等幅なので、英字と数字の混ざったコードでも桁がずれません");
  await expect(confirm.getByRole("button")).toHaveText(["やめる", "上書き保存"]);
  await confirm.getByRole("button", { name: "上書き保存" }).click();
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  expect(await fontOf(page, "游.xlsx")).toMatchObject({ name: "BIZ UDゴシック", size: 11 });

  // 元から BIZ UDゴシックなら、フォントのことは書かない
  await openLocalFile(page, "BIZ.xlsx", await xlsxWithFont({ name: "BIZ UDゴシック", size: 11 }));
  await typeFirstCell(page, "福岡");
  await page.keyboard.press("ControlOrMeta+s");
  const confirm2 = page.getByRole("dialog", { name: "「BIZ.xlsx」に上書き保存" });
  await expect(confirm2).toContainText("Frogel が読まなかったものは消えます");
  await expect(confirm2).not.toContainText("本文のフォントは");
  await confirm2.getByRole("button", { name: "上書き保存" }).click();
  await expect(status(page)).toHaveAttribute("data-status", "saved");
});

test("保存は裏で行い、保存中も入力できる。表の真ん中には何も出さず上の帯に「保存中…」と出し、保存中にもう一度押すと終わってから1回だけ続けて保存する", async ({ page }) => {
  await typeFirstCell(page, "1");
  const busy = page.getByText(/に保存しています…/);
  // 新しいブックの初めの保存（保存先を選ぶ）も同じ：すぐ終われば真ん中の表示は出さない
  await setFs(page, { nextSave: "裏.frogel", closeDelay: 300 });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveText("保存中…");
  await expect(page.getByText("「裏.frogel」に保存しました")).toBeVisible();
  await expect(busy).toHaveCount(0);
  await expect(status(page)).toHaveAttribute("data-status", "saved");

  // すぐ終わる保存：表を覆う表示は出さず、上の帯だけ「保存中…」
  await typeFirstCell(page, "2");
  await setFs(page, { closeDelay: 300 });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveText("保存中…");
  // 保存中も入力できる。その入力は今回の保存には入らず、終わったら「保存していない変更があります」
  const editor = page.getByTestId("cell-editor");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("3");
  await page.keyboard.press("Enter");
  await expect(editor).toHaveClass(/\bidle\b/);
  await expect(page.getByText("「裏.frogel」に保存しました")).toBeVisible();
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
  await expect(busy).toHaveCount(0);
  expect(await cellText(page, 1, 0)).toBe("3");

  // 時間のかかる保存：0.5秒を過ぎても表の真ん中には出さず、上の帯の「保存中…」のまま。保存中に何回押しても、終わってから1回だけ続けて保存する
  await setFs(page, { closeDelay: 1200, writes: 0 });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveText(/^保存中…/);
  await page.waitForTimeout(800);
  await expect(status(page)).toHaveText(/^保存中…/);
  await expect(busy).toHaveCount(0);
  await expect(page.getByText("「裏.frogel」に保存しました")).toBeVisible({ timeout: 5000 });
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await setFs(page, { closeDelay: 300, writes: 0 });
  await typeFirstCell(page, "4");
  await page.keyboard.press("ControlOrMeta+s");
  await page.keyboard.press("ControlOrMeta+s");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(async () => (await fs(page)).writes, { timeout: 5000 }).toBe(2);
  await page.waitForTimeout(500);
  expect((await fs(page)).writes).toBe(2);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
});

test("裏で保存しているあいだは、ほかのファイルを開かずに理由を出す", async ({ page }) => {
  await typeFirstCell(page, "1");
  await setFs(page, { nextSave: "裏.frogel" });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await typeFirstCell(page, "2");
  await setFs(page, { closeDelay: 1500, nextOpen: "裏.frogel" });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveText("保存中…");
  await (await ribbonButton(page, "開く")).click();
  await expect(page.getByTestId("error")).toContainText("保存しているところです。保存が終わってから、もう一度開いてください");
  await expect(status(page)).toHaveAttribute("data-status", "saved", { timeout: 5000 });
});

test("確定を待たずに ⌘S を押しても、確定し終えてから保存する（「型に合わない」とは出さない）", async ({ page }) => {
  await setFs(page, { nextSave: "速い.frogel" });
  const editor = page.getByTestId("cell-editor");
  await editor.focus();
  // Enter の確定がエンジンから返ってくる前に ⌘S を押す
  await page.keyboard.type("1200");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("「速い.frogel」に保存しました")).toBeVisible();
  await expect(page.getByTestId("error")).toHaveCount(0);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  // 入力中のまま ⌘S を押したときも、確定してから保存する
  await page.keyboard.type("1500");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(page.getByTestId("error")).toHaveCount(0);
  await expect.poll(() => cellText(page, 1, 0)).toBe("1500");
});

test("インストールしたアプリで .frogel をダブルクリックして開くと（file_handlers）、そのファイルを開き、⌘S でそのファイルに上書きする", async ({ page, request }) => {
  const manifest = (await (await request.get("/manifest.webmanifest")).json()) as {
    file_handlers: { accept: Record<string, string[]>; icons?: { src: string; sizes: string }[] }[];
    launch_handler: { client_mode: string };
  };
  // .frogel のほかに、CSV・TSV・Excel も Frogel で開ける
  expect(manifest.file_handlers.map((h) => Object.values(h.accept).flat())).toEqual([[".frogel"], [".csv", ".tsv", ".xlsx", ".xlsm", ".xls"]]);
  // CSV・Excel にはアイコンを付けない（Frogel を既定のアプリにしても、Excel のファイルのアイコンを変えない）
  expect(manifest.file_handlers[1]!.icons).toBeUndefined();
  // ファイルのアイコン（紙の形にカエル。アプリのアイコンとは別）
  const icons = manifest.file_handlers[0]!.icons!;
  expect(icons.map((i) => i.sizes)).toEqual(["256x256", "512x512"]);
  for (const icon of icons) expect((await request.get(`/${icon.src}`)).ok()).toBe(true);
  // ダブルクリックのたびに新しい窓で開く（開いている窓のブックを入れ替えない）
  expect(manifest.launch_handler.client_mode).toBe("navigate-new");

  // 開くファイルを作る
  await typeFirstCell(page, "1200");
  await setFs(page, { nextSave: "見積.frogel" });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  const saved = (await fs(page)).files["見積.frogel"]!;

  // ブラウザの launchQueue のまね。受け取り手（setConsumer）が決まるまでファイルを預かる
  await page.addInitScript(() => {
    const w = window as unknown as { __launchConsumer?: (params: { files: unknown[] }) => void };
    // Chromium にはもともと launchQueue があるので、置き換える
    Object.defineProperty(window, "launchQueue", {
      configurable: true,
      value: { setConsumer: (c: (params: { files: unknown[] }) => void) => (w.__launchConsumer = c) },
    });
  });
  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  // エンジンの準備ができてから受け取り始める
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as { __launchConsumer?: unknown }).__launchConsumer)).toBe("function");
  await page.evaluate((file) => {
    const w = window as unknown as { __fs: FakeFs; __fsHandle: (name: string) => unknown; __launchConsumer: (params: { files: unknown[] }) => void };
    w.__fs.files["見積.frogel"] = file;
    w.__launchConsumer({ files: [w.__fsHandle("見積.frogel")] });
  }, saved);
  await expect(page.getByText("「見積.frogel」を開きました")).toBeVisible();
  await expect(page.getByTestId("book-name")).toHaveText("見積");
  await expect(page.getByTestId("save-target")).toHaveText("見積.frogel");
  await waitForGridDrawn(page);
  await expect.poll(() => cellText(page, 0, 0)).toBe("1200");

  // 開いたファイルに、選ばずに上書きする
  await expect(page.getByTestId("cell-editor")).toBeFocused();
  await typeFirstCell(page, "1500");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("「見積.frogel」に保存しました")).toBeVisible();
  expect((await fs(page)).savePickers).toEqual([]);
  expect((await fs(page)).files["見積.frogel"]!.lastModified).toBeGreaterThan(500);
});

test("インストールしたアプリで CSV をダブルクリックして開くと、そのファイルを開き、⌘S で初めの1回だけ確かめてから上書きする", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __launchConsumer?: (params: { files: unknown[] }) => void };
    Object.defineProperty(window, "launchQueue", {
      configurable: true,
      value: { setConsumer: (c: (params: { files: unknown[] }) => void) => (w.__launchConsumer = c) },
    });
  });
  await page.reload();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as { __launchConsumer?: unknown }).__launchConsumer)).toBe("function");
  await page.evaluate(() => {
    const w = window as unknown as { __fs: FakeFs; __fsHandle: (name: string) => unknown; __launchConsumer: (params: { files: unknown[] }) => void };
    w.__fs.files["売上.csv"] = { bytes: [...new TextEncoder().encode("支店,金額\n東京,1200\n")], lastModified: 1 };
    w.__launchConsumer({ files: [w.__fsHandle("売上.csv")] });
  });
  await expect(page.getByText("「売上.csv」を開きました")).toBeVisible();
  await expect(page.getByTestId("save-target")).toHaveText("売上.csv");
  await waitForGridDrawn(page);
  await expect.poll(() => cellText(page, 0, 1)).toBe("1200");

  await typeFirstCell(page, "福岡");
  await page.keyboard.press("ControlOrMeta+s");
  const confirm = page.getByRole("dialog", { name: "「売上.csv」に上書き保存" });
  await expect(confirm).toContainText("値だけを書きます");
  await confirm.getByRole("button", { name: "上書き保存" }).click();
  await expect(page.getByText("「売上.csv」に保存しました")).toBeVisible();
  expect(await fileText(page, "売上.csv")).toBe("\uFEFF支店,金額\r\n福岡,1200\r\n");
  expect((await fs(page)).savePickers).toHaveLength(0);
});

/** 2つの表（売上・顧客）の .frogel を作る。売上の1行目の金額を amount にする */
async function twoTableBook(amount: number): Promise<number[]> {
  const wb = new Workbook(defaultContext);
  const book = macroBook(wb);
  const sales = book.addTable("売上", [{ name: "金額", type: "number" }]);
  sales.addRows(2);
  sales.column("金額").setValues([amount, 300]);
  const customers = book.addTable("顧客", [{ name: "名前", type: "text" }]);
  customers.addRows(1);
  customers.column("名前").setValues(["山田"]);
  return [...new Uint8Array(await (await writeFrogel(wb)).arrayBuffer())];
}

/** ほかのアプリ（マクロなど）で書き換えたことにする（中身を置き換え、最終更新の時刻を進める） */
const changeOutside = (page: Page, name: string, bytes: number[]) =>
  page.evaluate(
    ({ name, bytes }) => {
      const fs = (window as unknown as { __fs: FakeFs }).__fs;
      fs.files[name] = { bytes, lastModified: fs.files[name]!.lastModified + 1000 };
    },
    { name, bytes },
  );

test("開いている .frogel がほかで書き換えられたら、開いていた表のまま読み直す。保存していない変更があれば読み直さずに知らせる", async ({ page }) => {
  await openLocalFile(page, "売上.frogel", Buffer.from(await twoTableBook(1200)));
  const tables = page.getByRole("navigation", { name: "テーブル" });
  await tables.getByRole("button", { name: "顧客" }).click();
  await expect(activeTable(page)).toHaveText("顧客");

  // マクロが売上の金額を書き換えた：顧客の表を開いたまま読み直し、売上の表を開くと新しい値になっている
  await changeOutside(page, "売上.frogel", await twoTableBook(5000));
  await expect(page.getByText("「売上.frogel」がほかで書き換えられたので、読み直しました")).toBeVisible();
  await expect(activeTable(page)).toHaveText("顧客");
  await tables.getByRole("button", { name: "売上" }).click();
  await waitForGridDrawn(page);
  await expect.poll(() => cellText(page, 0, 0)).toMatch(/^5,?000$/);
  await expect(status(page)).toHaveAttribute("data-status", "saved");

  // 保存していない変更があれば、読み直さずに知らせる（入力した値は残る）
  await typeFirstCell(page, "7");
  await changeOutside(page, "売上.frogel", await twoTableBook(9000));
  await expect(page.getByText("保存していない変更があるので読み直していません")).toBeVisible();
  await expect.poll(() => cellText(page, 0, 0)).toBe("7");
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
});
