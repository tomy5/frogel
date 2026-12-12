import { expect, test } from "@playwright/test";
import { HEADER_HEIGHT, SMALL_CSV, cellCenter, cellText, clickCell, csv, importCsv, openApp, selection, waitForGridDrawn, ribbonButton } from "./helpers";

// sales-small.csv の列幅：日付（日付 120）、支店（テキスト 160）、商品（テキスト 160）、金額（数値 120）
const W = [120, 160, 160, 120];

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await importCsv(page, SMALL_CSV);
  await waitForGridDrawn(page);
});

test("セルを選んで入力し、Enter で確定すると下のセルへ移る", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  await page.keyboard.type("福岡");
  const editor = page.getByTestId("cell-editor");
  await expect(editor).toHaveValue("福岡");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("福岡");
  expect((await selection(page)).anchor).toEqual({ row: 1, col: 1 });
  await expect((await ribbonButton(page, "元に戻す"))).toHaveAttribute("title", /セルの編集/);
});

test("ダブルクリックと F2 で今の値から編集し、Esc で取り消す", async ({ page }) => {
  const { x, y } = await cellCenter(page, 2, 2, W);
  await page.mouse.dblclick(x, y);
  const editor = page.getByTestId("cell-editor");
  await expect(editor).toHaveValue("クリアファイル, 10枚");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveValue("");

  await page.keyboard.press("F2");
  await expect(editor).toHaveValue("クリアファイル, 10枚");
  await page.keyboard.type("（20枚）");
  await page.keyboard.press("Tab");
  await expect.poll(() => cellText(page, 2, 2)).toBe("クリアファイル, 10枚（20枚）");
  expect((await selection(page)).anchor).toEqual({ row: 2, col: 3 });
});

test("型に合わない入力は、理由を出して確定しない", async ({ page }) => {
  await clickCell(page, 0, 3, W);
  await page.keyboard.type("千円");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("数値として読めません：「千円」");
  expect((await selection(page)).anchor).toEqual({ row: 0, col: 3 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alert")).toBeHidden();
  expect(await cellText(page, 0, 3)).toBe("9600");

  // 全角の数字や桁区切りは数値として読む
  await page.keyboard.type("１２,０００");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 3)).toBe("12000");
});

test("有効数字15桁を超える数は、0 に化けたり丸まったりしないよう入れずに理由を出す。大きな数・小さな数は指数の形で入れて見せる", async ({ page }) => {
  await clickCell(page, 0, 3, W);
  await page.keyboard.type("12345678901234567890");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText(
    "整数の部分が15桁を超える数は、そのままの形では入れられません：「12345678901234567890」。番号やコードならテキストの列に、大きな数なら 1.5e20 のように指数の形で入れてください",
  );
  await page.keyboard.press("Escape");
  expect(await cellText(page, 0, 3)).toBe("9600");

  // 15桁までは入る
  await page.keyboard.type("999999999999999");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 3)).toBe("999999999999999");

  // 有効数字15桁まで。黙って丸めず、理由を出す
  await clickCell(page, 1, 3, W);
  await page.keyboard.type("1234567890.123456");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("有効数字が15桁を超える数は正確に持てないため、入れられません：「1234567890.123456」");
  await page.keyboard.press("Escape");
  await page.keyboard.type("0.12345678912");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 1, 3)).toBe("0.1234567891");

  // 小さな数は指数の形でも入れられ、列ごと指数の形で見せる（小数の桁は列でそろえる）
  await clickCell(page, 1, 3, W);
  await page.keyboard.type("6.674e-11");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 1, 3)).toBe("6.67400000000000E-11");
  await expect.poll(() => cellText(page, 0, 3)).toBe("9.99999999999999E+14");
  await clickCell(page, 1, 3, W);
  await page.keyboard.press("F2");
  await expect(page.getByTestId("cell-editor")).toHaveValue("6.674e-11");
  await page.keyboard.press("Escape");
});

test("日本語入力（IME）の変換中の文字が、そのままセルの入力になる", async ({ page }) => {
  await clickCell(page, 1, 1, W);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "ふくおか", selectionStart: 4, selectionEnd: 4 });
  const editor = page.getByTestId("cell-editor");
  await expect(editor).not.toHaveClass(/idle/);
  await cdp.send("Input.insertText", { text: "福岡" });
  await expect(editor).toHaveValue("福岡");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 1, 1)).toBe("福岡");
});

test("元に戻す・やり直す（キーボードとボタン）", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  await page.keyboard.type("札幌");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("札幌");

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => cellText(page, 0, 1)).toBe("東京");
  await expect(page.getByTestId("notice")).toHaveText("元に戻しました：セルの編集");

  await (await ribbonButton(page, "やり直す")).click();
  await expect.poll(() => cellText(page, 0, 1)).toBe("札幌");
});

test("範囲を選んで Delete で消し、元に戻せる", async ({ page }) => {
  await clickCell(page, 0, 1, W);
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(page.getByTestId("selection-size")).toHaveText("選択：2行 × 2列");
  await page.keyboard.press("Delete");
  await expect.poll(() => cellText(page, 1, 2)).toBe("");
  expect(await cellText(page, 0, 1)).toBe("");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => cellText(page, 1, 2)).toBe("ボールペン 黒");
});

test("コピーして貼り付けると、型に合う値だけが入り、はみ出した行は足される", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // 支店と商品の2行をコピー
  await clickCell(page, 0, 1, W);
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("ControlOrMeta+c");
  await expect(page.getByTestId("notice")).toHaveText("4セルをコピーしました");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("東京\tコピー用紙 A4\n大阪\tボールペン 黒");

  // 最後の行に貼ると、1行足される
  await clickCell(page, 4, 1, W);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.getByTestId("table-size")).toHaveText("6行 × 4列");
  await expect.poll(() => cellText(page, 5, 2)).toBe("ボールペン 黒");

  // 数値の列に文字を貼ると、その値は入らない
  await page.evaluate(() => navigator.clipboard.writeText("100\nabc"));
  await clickCell(page, 0, 3, W);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.getByRole("alert")).toContainText("1セルは型に合わないため貼り付けませんでした（2行目の「金額」：数値として読めません：「abc」）");
  await expect.poll(() => cellText(page, 0, 3)).toBe("100");
  expect(await cellText(page, 1, 3)).toBe("13200");
});

test("空のセルで終わる1列や、空のセル1つをコピーして貼ると、貼り付け先のセルも空になる", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // 商品の2行目を空にして、1・2行目をコピー
  await clickCell(page, 1, 2, W);
  await page.keyboard.press("Delete");
  await expect.poll(() => cellText(page, 1, 2)).toBe("");
  await clickCell(page, 0, 2, W);
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("ControlOrMeta+c");
  await expect(page.getByTestId("notice")).toHaveText("2セルをコピーしました");

  // 4・5行目に貼ると、5行目も空になる
  expect(await cellText(page, 4, 2)).not.toBe("");
  await clickCell(page, 3, 2, W);
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(() => cellText(page, 3, 2)).toBe("コピー用紙 A4");
  await expect.poll(() => cellText(page, 4, 2)).toBe("");
  expect(await selection(page)).toEqual({ anchor: { row: 3, col: 2 }, focus: { row: 4, col: 2 } });

  // 空のセル1つをコピーして貼ると、そのセルだけが空になる
  await clickCell(page, 1, 2, W);
  await page.keyboard.press("ControlOrMeta+c");
  await expect(page.getByTestId("notice")).toHaveText("1セルをコピーしました");
  await clickCell(page, 2, 2, W);
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(() => cellText(page, 2, 2)).toBe("");
  expect(await cellText(page, 3, 2)).toBe("コピー用紙 A4");
  await expect(page.getByTestId("table-size")).toHaveText("5行 × 4列");
});

test("行の追加と削除。何行選んでいても、足すのは1行だけ", async ({ page }) => {
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("Shift+ArrowDown");
  await (await ribbonButton(page, "下に行を追加")).click();
  await expect(page.getByTestId("table-size")).toHaveText("6行 × 4列");
  await expect.poll(() => cellText(page, 2, 1)).toBe("");
  expect(await selection(page)).toEqual({ anchor: { row: 2, col: 0 }, focus: { row: 2, col: 0 } });

  // 行番号を押して2行を選び、削除
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await page.mouse.click(box.x + 20, box.y + HEADER_HEIGHT + 0 * 28 + 14);
  await page.keyboard.down("Shift");
  await page.mouse.click(box.x + 20, box.y + HEADER_HEIGHT + 1 * 28 + 14);
  await page.keyboard.up("Shift");
  await (await ribbonButton(page, "2行を削除")).click();
  await expect(page.getByTestId("table-size")).toHaveText("4行 × 4列");
  await expect.poll(() => cellText(page, 0, 2)).toBe("");
  expect(await cellText(page, 1, 2)).toBe("クリアファイル, 10枚");
});

test("見出しの境目をドラッグして列幅を変える", async ({ page }) => {
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  const edge = box.x + 48 + W[0]!;
  await page.mouse.move(edge, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(edge + 80, box.y + 20, { steps: 4 });
  await page.mouse.up();
  // 2列目は 80px 右にずれる
  await clickCell(page, 0, 1, [200, 160, 160, 120]);
  expect((await selection(page)).anchor).toEqual({ row: 0, col: 1 });
});

test("真偽値はチェックボックスで表示し、クリックやスペースで切り替える", async ({ page }) => {
  await importCsv(page, csv("タスク.csv", "作業,済\n見積,TRUE\n発注,FALSE\n納品,FALSE\n請求,TRUE\n"));
  await expect.poll(() => cellText(page, 1, 1)).toBe("FALSE");
  const { y } = await cellCenter(page, 1, 1, [160, 120]);
  const box = (await page.getByRole("grid", { name: "表" }).boundingBox())!;
  await page.mouse.click(box.x + 48 + 160 + 10 + 7, y);
  await expect.poll(() => cellText(page, 1, 1)).toBe("TRUE");
  await page.keyboard.press("Space");
  await expect.poll(() => cellText(page, 1, 1)).toBe("FALSE");
});

test("選択肢の列は候補から選べ、ない値は確かめてから選択肢に足す", async ({ page }) => {
  const rows = ["未着手", "対応中", "完了", "完了", "未着手", "対応中"].map((s, i) => `作業${i + 1},${s}`).join("\n");
  await importCsv(page, csv("進捗.csv", `作業,状態\n${rows}\n`));
  await expect.poll(() => cellText(page, 0, 1)).toBe("未着手");
  const widths = [160, 120];
  await clickCell(page, 0, 1, widths);
  await page.keyboard.type("完");
  const list = page.getByRole("listbox", { name: "選択肢" });
  await expect(list.getByRole("option")).toHaveText(["完了"]);
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 1)).toBe("完了");

  await page.keyboard.type("保留");
  await page.keyboard.press("Enter");
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("選択肢にない値です：「保留」");
  await alert.getByRole("button", { name: "「保留」を選択肢に追加して入力" }).click();
  await expect.poll(() => cellText(page, 1, 1)).toBe("保留");
});
