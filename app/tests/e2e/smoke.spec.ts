import { expect, test } from "@playwright/test";
import { activeTable, ribbonButton, startFormulaColumn } from "./helpers";

test("空の表（1行1列）が開き、計算エンジンが起動する", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Frogel" })).toBeVisible();
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  // タブの名前は、名前のない新しいブックでは「Frogel」だけ（名前が付くと「ブックの名前 - Frogel」）
  await expect(page).toHaveTitle("Frogel");
  await expect(activeTable(page)).toHaveText("テーブル1");
  await expect(page.getByTestId("table-size")).toHaveText("1行 × 1列");
  await expect(page.getByRole("button", { name: "新しいテーブル" })).toBeEnabled();
  await expect((await ribbonButton(page, "開く"))).toBeEnabled();
  expect(errors).toEqual([]);
});

test("タブのアイコン（アマガエルの影絵）が読める", async ({ page, request }) => {
  await page.goto("/");
  const href = await page.locator('link[rel="icon"]').getAttribute("href");
  // 置く場所のパスによらず動くよう、相対パス
  expect(href).toBe("./icon.svg");
  const icon = await request.get(href!);
  expect(icon.ok()).toBe(true);
  expect(icon.headers()["content-type"]).toContain("image/svg+xml");
  const touch = await request.get((await page.locator('link[rel="apple-touch-icon"]').getAttribute("href"))!);
  expect(touch.ok()).toBe(true);
});

test("リボンはタブ（ファイル／ホーム／操作／表示／ヘルプ）に分かれ、ボタンはまとまりごとに並ぶ", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  const tabs = page.getByRole("tablist", { name: "リボンのタブ" }).getByRole("tab");
  await expect(tabs).toHaveText(["ファイル", "ホーム", "操作", "表示", "ヘルプ"]);
  // 初めはホーム
  await expect(page.getByRole("tab", { name: "ホーム" })).toHaveAttribute("aria-selected", "true");

  const ribbon = page.getByRole("banner").getByRole("toolbar", { name: "メニュー" });
  const layout: Record<string, Record<string, string[]>> = {
    // Chrome では手元のファイルに保存でき、形式は「名前を付けて保存」で選ぶので、ダウンロードは出ない
    ファイル: { ブック: ["新規", "開く"], 保存: ["保存", "名前を付けて保存"] },
    ホーム: {
      編集: ["元に戻す", "やり直す"],
      クリップボード: ["貼り付け", "切り取り", "コピー"],
      並べ替えと絞り込み: ["並べ替え", "絞り込み"],
      検索: ["検索"],
    },
    "操作": {
      行: ["上に行を追加", "下に行を追加", "行を削除", "重複を削除"],
      列: ["左に列を追加", "右に列を追加", "列を削除", "列の設定"],
    },
    表示: {
      表示形式: ["桁区切り", "パーセント"],
      列: ["幅を合わせる", "列を固定"],
      グループ化: ["グループ化", "すべての列をグループ化"],
      縞模様: ["行の縞", "列の縞"],
      向き: ["行と列を入れ替え"],
      文章: ["全文"],
      表示倍率: ["拡大", "縮小", "100%"],
    },
    ヘルプ: { ヘルプ: ["Frogel について", "数式の書き方", "ショートカットキー", "操作を探す", "GitHub", "バージョン"] },
  };
  const gridTop = async () => (await page.getByRole("grid", { name: "表" }).boundingBox())!.y;
  const top = await gridTop();
  for (const [tab, groups] of Object.entries(layout)) {
    await page.getByRole("tab", { name: tab }).click();
    await expect(page.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
    // まとまりの並びも確かめる
    expect(await ribbon.getByRole("group").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")))).toEqual(Object.keys(groups));
    for (const [group, buttons] of Object.entries(groups)) {
      await expect(ribbon.getByRole("group", { name: group }).locator("button")).toHaveText(buttons);
    }
    // タブを切り替えても、下の表は動かない
    expect(await gridTop()).toBe(top);
  }

  // タブは ←→ でも移れる（右端の次は左端）
  await page.getByRole("tab", { name: "ヘルプ" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "ファイル" })).toBeFocused();
  await expect(page.getByRole("tab", { name: "ファイル" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("tab", { name: "ヘルプ" })).toHaveAttribute("aria-selected", "true");

  // 「列の設定」は押すたびに開け閉めする
  const settings = await ribbonButton(page, "列の設定");
  await settings.click();
  await expect(settings).toHaveAttribute("aria-pressed", "true");
  await settings.click();
  await expect(settings).toHaveAttribute("aria-pressed", "false");
});

test("ヘルプの読むだけの窓は、外を押しても閉じる。中を押しても閉じない", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await page.getByRole("tab", { name: "ヘルプ" }).click();
  const ribbon = page.getByRole("banner").getByRole("toolbar", { name: "メニュー" });
  for (const name of ["Frogel について", "数式の書き方", "ショートカットキー", "バージョン"]) {
    await ribbon.getByRole("button", { name, exact: true }).click();
    const dialog = page.getByRole("dialog", { name });
    await expect(dialog).toBeVisible();
    // 中（見出し）を押しても閉じない
    await dialog.getByRole("heading", { name }).click();
    await expect(dialog).toBeVisible();
    // 外（左上の隅）を押すと閉じる
    await page.mouse.click(5, 5);
    await expect(dialog).toBeHidden();
  }
});

test("ヘルプのタブから、このアプリの趣旨とショートカットキーの一覧を開ける", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
  await page.getByRole("tab", { name: "ヘルプ" }).click();
  const ribbon = page.getByRole("banner").getByRole("toolbar", { name: "メニュー" });
  // 「バージョン」を押すと、バージョンの番号・ビルドした日とコミット・付け方・変更の履歴へのリンクが見える
  await ribbon.getByRole("button", { name: "バージョン", exact: true }).click();
  const version = page.getByRole("dialog", { name: "バージョン" });
  await expect(version.getByTestId("app-version")).toContainText(/^(\d+\.\d+\.\d+)(\1 のあとの変更を含むビルドです)?\d{4}-\d{2}-\d{2} にビルド(・コミット [0-9a-f]{7,})?変更の履歴$/);
  await expect(version.getByRole("link", { name: "変更の履歴" })).toHaveAttribute("href", "https://github.com/tomy5/frogel/blob/main/docs/CHANGELOG.md");
  await version.getByRole("button", { name: "閉じる" }).click();
  await expect(version).toBeHidden();

  await ribbon.getByRole("button", { name: "Frogel について" }).click();
  const about = page.getByRole("dialog", { name: "Frogel について" });
  await expect(about).toContainText("表のデータを正しく、速く扱うための表計算ソフトです");
  // バージョンは「バージョン」の画面だけに出す
  await expect(about.getByTestId("app-version")).toHaveCount(0);
  await expect(about.getByRole("heading", { level: 3 })).toHaveText([
    "大事にしていること",
    "型のアイコン",
    "できないようにしていることと、代わりの方法",
    "作らないもの",
    "データの置き場所",
    "ライセンス",
  ]);
  // 使っているライブラリのライセンスの一覧を開ける
  const href = await about.getByRole("link", { name: "使っているライブラリのライセンスの一覧" }).getAttribute("href");
  const licenses = await page.request.get(href!);
  expect(licenses.ok()).toBe(true);
  const body = await licenses.text();
  for (const name of ["react 19", "react-dom 19", "scheduler"]) expect(body).toContain(name);
  // 閉じるボタンにフォーカスがあり、Enter・Esc で閉じる
  await expect(about.getByRole("button", { name: "閉じる" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(about).toBeHidden();

  await ribbon.getByRole("button", { name: "ショートカットキー" }).click();
  const keys = page.getByRole("dialog", { name: "ショートカットキー" });
  const isMac = await page.evaluate(() => /Mac/.test(navigator.platform));
  await expect(keys.getByRole("row", { name: /^保存/ })).toContainText(isMac ? "⌘S" : "Ctrl+S");
  await expect(keys.getByRole("row", { name: /^名前を付けて保存/ })).toContainText(isMac ? "⇧⌘S" : "Ctrl+Shift+S");
  await keys.getByRole("button", { name: "閉じる" }).click();
  await expect(keys).toBeHidden();

  // 「操作を探す」からも開ける
  await page.keyboard.press("ControlOrMeta+KeyK");
  await page.keyboard.type("趣旨");
  await page.keyboard.press("Enter");
  await expect(about).toBeVisible();
});
