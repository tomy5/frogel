import { expect, test } from "@playwright/test";
import { cellText, clickCell, csv, importCsv, openApp, waitForGridDrawn } from "./helpers";

// 1セルに入るテキストは10万字まで
const W = [160, 120];
const BASE = "メモ,数\n短い,1\n";

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

test("入力中は1,000字を超えると文字数を出し、1万字で橙、10万字を超えると赤にして確定しない", async ({ page }) => {
  await importCsv(page, csv("メモ.csv", BASE));
  await waitForGridDrawn(page);
  await clickCell(page, 0, 0, W);
  const editor = page.getByTestId("cell-editor");
  const count = page.getByTestId("edit-count");

  // 短いうちは出さない
  await page.keyboard.press("F2");
  // 今の値が入るのを待ってから打つ（届く前に入れた文字は、届いた値で上書きされる）
  await expect(editor).toHaveValue("短い");
  await page.keyboard.type("あ");
  await expect(editor).toHaveValue("短いあ");
  await expect(count).toBeHidden();

  await editor.fill("あ".repeat(1_001));
  await expect(count).toBeVisible();
  await expect(count).toHaveText("1,001 / 100,000");
  await expect(count).not.toHaveClass(/warn|over/);

  await editor.fill("あ".repeat(10_001));
  await expect(count).toHaveText("10,001 / 100,000");
  await expect(count).toHaveClass(/warn/);

  // 絵文字は見た目の1文字で数える
  await editor.fill("👨‍👩‍👧".repeat(100_001));
  await expect(count).toHaveText("100,001 / 100,000");
  await expect(count).toHaveClass(/over/);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("1セルに入るのは100,000字までです（今は100,001字）");
  // 確定していない
  expect(await cellText(page, 0, 0)).toBe("短い");

  // ちょうど10万字なら入る。確定したら文字数は消える
  await editor.fill("あ".repeat(100_000));
  await page.keyboard.press("Enter");
  await expect(count).toBeHidden();
  await expect.poll(async () => (await cellText(page, 0, 0))?.length).toBe(100_000);
});

test("貼り付けでは、10万字を超えるセルだけ入れずに理由を出す。ほかのセルは入る", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await importCsv(page, csv("メモ.csv", BASE));
  await waitForGridDrawn(page);
  await page.evaluate((long) => navigator.clipboard.writeText(`${long}\n長くない`), "あ".repeat(100_002));
  await clickCell(page, 0, 0, W);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.getByRole("alert")).toContainText("1セルは1セルに入る100,000字を超えるため貼り付けませんでした（1行目の「メモ」：100,002字）");
  await expect.poll(() => cellText(page, 1, 0)).toBe("長くない");
  expect(await cellText(page, 0, 0)).toBe("短い");
});

test("10万字を超えるセルのある CSV は、切り詰めて開くか聞く。「やめる」なら開かず、「切り詰めて開く」なら10万字にして知らせる", async ({ page }) => {
  const long = "あ".repeat(100_005);
  const file = csv("長文.csv", `メモ,数\n${long},1\n短い,2\n`);
  await page.getByTestId("open-file-input").setInputFiles(file);
  const dialog = page.getByRole("dialog", { name: "「長文.csv」を開く" });
  await expect(dialog).toContainText("「メモ」の1件が、1セルに入る100,000字を超えています");
  await dialog.getByRole("button", { name: "やめる" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("book-name")).not.toHaveText("長文");

  await page.getByTestId("open-file-input").setInputFiles(file);
  await dialog.getByRole("button", { name: "切り詰めて開く" }).click();
  await expect(page.getByTestId("book-name")).toHaveText("長文");
  await expect(page.getByTestId("notice")).toContainText("「メモ」の1件は100,000字を超えていたため、100,000字に切り詰めて読みました");
  await waitForGridDrawn(page);
  await expect.poll(async () => (await cellText(page, 0, 0))?.length).toBe(100_000);
  expect(await cellText(page, 1, 0)).toBe("短い");
});
