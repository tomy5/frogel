// 紹介ページに載せる紹介動画（日本語の画面と英語の画面。3分ほど）。npm run docs:video で撮り直す。
// 問い合わせの一覧（小さな CSV）を開き、Frogel ならではの機能を順に見せる：
// ① 列ごとの型 ② 数式 ③ 定数 ④ 集計 ⑤ 重複データ非表示 ⑥ 全文のパネル ⑦ URL のデコード ⑧ 列の移動 ⑨ 行と列の入れ替え。字幕を重ねる。
// 録画は Playwright の動画で、マウスの指先は映らないので、ページの上に丸い印を重ねて動きを見せる。
// 撮れた動画は test-results/video/ に置き、scripts/video.ts が頭の待ち時間を切って ../docs/images/intro-ja.mp4・intro-en.mp4 にする
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { chooseFileToOpen, csv, openApp, waitForGridDrawn } from "../e2e/helpers";
import { ja } from "../../src/shared/i18n/ja";
import en from "../../src/shared/i18n/en";
import { CREDIT, type NarrationKey } from "./narration";

const OUT = "test-results/video";

/** URL の日本語などの部分を %xx にする（動画の中でデコードして戻す） */
const enc = (url: string) => encodeURI(url);

/** 動画で使う表。担当ごとにまとまるよう並べてある。本文は改行を含む */
const DATA = {
  ja: {
    name: "問い合わせ",
    header: ["日付", "担当", "種類", "時間（分）", "URL", "本文"],
    rows: [
      ["2026-12-01", "佐藤", "質問", "15", enc("https://example.com/ヘルプ/返品"), "返品の送り先を知りたい。\n箱は開けてしまったが、使ってはいない。"],
      ["2026-12-01", "佐藤", "不具合", "40", enc("https://example.com/注文/12345"), "注文の確認メールが届かない。\n迷惑メールにも入っていなかった。\n再送をお願いしたい。"],
      ["2026-12-01", "佐藤", "要望", "10", enc("https://ja.wikipedia.org/wiki/ニホンアマガエル"), "アマガエルの絵の柄を増やしてほしい。"],
      ["2026-12-02", "鈴木", "質問", "20", enc("https://example.com/ヘルプ/支払い"), "請求書払いはできますか。\n会社の経理に回すため。"],
      ["2026-12-02", "鈴木", "質問", "5", enc("https://example.com/検索?q=カエル 柄"), "カエルの柄はいつ入荷しますか。"],
      ["2026-12-03", "鈴木", "不具合", "35", enc("https://example.com/会員/ログイン"), "パスワードを変えたらログインできなくなった。\nスマートフォンから。"],
      ["2026-12-03", "田中", "要望", "15", enc("https://example.com/お知らせ/年末年始"), "年末年始の営業日を早めに知らせてほしい。"],
      ["2026-12-03", "田中", "質問", "25", enc("https://ja.wikipedia.org/wiki/カエル"), "カエルの置物の飾り方の説明書は付いていますか。\n英語版もあると助かる。"],
      ["2026-12-04", "田中", "不具合", "30", enc("https://example.com/注文/12399"), "届いた箱がへこんでいた。\n中身は無事。\n写真を送ります。"],
    ],
  },
  en: {
    name: "Inquiries",
    header: ["Date", "Owner", "Category", "Minutes", "URL", "Message"],
    rows: [
      ["2026-12-01", "Alice", "Question", "15", enc("https://example.com/ヘルプ/返品"), "Where should I send a return?\nThe box is open, but the item is unused."],
      ["2026-12-01", "Alice", "Bug", "40", enc("https://example.com/注文/12345"), "No order confirmation email.\nIt isn't in the spam folder either.\nPlease resend it."],
      ["2026-12-01", "Alice", "Request", "10", enc("https://ja.wikipedia.org/wiki/ニホンアマガエル"), "More patterns with tree frogs, please."],
      ["2026-12-02", "Ben", "Question", "20", enc("https://example.com/ヘルプ/支払い"), "Can I pay by invoice?\nOur accounts team needs one."],
      ["2026-12-02", "Ben", "Question", "5", enc("https://example.com/検索?q=カエル 柄"), "When will the frog design be back?"],
      ["2026-12-03", "Ben", "Bug", "35", enc("https://example.com/会員/ログイン"), "I changed my password and now can't sign in.\nThis is on my phone."],
      ["2026-12-03", "Chloe", "Request", "15", enc("https://example.com/お知らせ/年末年始"), "Please announce the holiday hours early."],
      ["2026-12-03", "Chloe", "Question", "25", enc("https://ja.wikipedia.org/wiki/カエル"), "Does the frog figurine come with display instructions?\nAn English version would help."],
      ["2026-12-04", "Chloe", "Bug", "30", enc("https://example.com/注文/12399"), "The box arrived dented.\nThe contents are fine.\nI'll send a photo."],
    ],
  },
} as const;

/** 数式・定数で使う名前 */
const NAMES = {
  ja: { cost: "費用", rate: "時給", minutes: "時間（分）" },
  en: { cost: "Cost", rate: "HourlyRate", minutes: "Minutes" },
} as const;

const CAPTIONS = {
  ja: {
    title: "Frogel\nデータを壊さない、読みやすい表計算アプリ",
    open: "問い合わせの一覧（CSV）を開きます",
    types: "① 列ごとに型があります",
    typeIcons: "列名の左のアイコンが型。押すと型を変えられます",
    typeNumber: "「時間（分）」は数値の列。ここに「30分」と入れると…",
    typeStop: "入りません。理由を示して止めます\n数字に見える文字が紛れ込み、合計が合わなくなることがありません",
    formula: "② 数式は列の名前で書きます",
    formulaHow: "A1 のような番地ではなく、[時間（分）] のように列の名前で。入力中に候補も出ます",
    formulaDone: "すべての行をいっぺんに計算します。行を足しても、数式を写す手間はありません",
    constant: "③ 定数",
    constantHow: "時給のような決まった値は、左の「定数」に名前を付けて置きます",
    constantUse: "数式では {時給} と書きます",
    constantChange: "定数の値を変えると、使っている数式がすべて計算し直されます",
    summary: "④ 集計",
    summaryHow: "表の下の集計行で、列ごとに合計や平均を選びます",
    summaryFilter: "絞り込むと、見えている行だけを集計し直します",
    repeats: "⑤ 重複データ非表示",
    repeatsHow: "見出しのボタンで、上の行と同じ値を表示しないようにします",
    repeatsMore: "担当ごとのまとまりが見やすくなります。セルの結合と違い、値は1行ずつ残ります",
    repeatsSelect: "選んだセルでは値が見えます。並べ替えや計算も今までどおり",
    panel: "⑥ 長い文章は右の「全文」のパネルで",
    panelRead: "表の中では改行を「↵」にして1行で見せ、選ぶと全文が右に出ます",
    panelEdit: "パネルでそのまま書き足し、⌘Enter で確定します",
    decode: "⑦ URL のデコード",
    decodeBefore: "日本語の入った URL は、%E3%83%98… のような読めない形になりがちです",
    decodeAfter: "右クリックの「デコード」で、読める形に戻します（元に戻すこともできます）",
    move: "⑧ 列の移動",
    moveHow: "列を選び、見出しをドラッグするだけで順番を変えられます",
    transpose: "⑨ 行と列を入れ替えて表示",
    transposeHow: "列の多い表は、1件ずつ縦に並べて読めます",
    transposeNote: "見せ方を変えるだけで、データは変わりません。もう一度押すと元に戻ります",
    end: "無料・インストール不要。ブラウザで開くだけ",
  },
  en: {
    title: "Frogel\nA spreadsheet app that keeps your data safe and easy to read",
    open: "Open a list of customer inquiries (CSV)",
    types: "① Every column has a type",
    typeIcons: "The icon left of the name shows the type. Click it to change the type",
    typeNumber: "“Minutes” is a number column. Type “30 min” into it and…",
    typeStop: "It won’t go in — you’re told why.\nText that looks like a number can’t sneak in and break your totals",
    formula: "② Formulas use column names",
    formulaHow: "No cell addresses like A1 — just write [Minutes]. Names are suggested as you type",
    formulaDone: "Every row is calculated at once. Add rows and there’s nothing to copy down",
    constant: "③ Constants",
    constantHow: "Keep fixed values such as an hourly rate under “Constants”, with a name",
    constantUse: "In a formula, write {HourlyRate}",
    constantChange: "Change the value and every formula that uses it is recalculated",
    summary: "④ Totals",
    summaryHow: "In the totals row under the table, pick a sum, an average and more for each column",
    summaryFilter: "Filter the table and the totals cover only the visible rows",
    repeats: "⑤ Hide duplicates",
    repeatsHow: "The header button hides values that repeat the row above",
    repeatsMore: "Groups are easy to see. Unlike merged cells, every row keeps its value",
    repeatsSelect: "The selected cell shows its value. Sorting and formulas work as before",
    panel: "⑥ Long text in the side panel",
    panelRead: "In the table, line breaks show as “↵”. Select a cell to read it all on the right",
    panelEdit: "Add to it right in the panel and press ⌘Enter",
    decode: "⑦ Decode URLs",
    decodeBefore: "URLs with non-English text often turn into %E3%83%98… and can’t be read",
    decodeAfter: "Right-click → “Decode” makes them readable again (and Undo brings them back)",
    move: "⑧ Move columns",
    moveHow: "Select a column and drag its header to change the order",
    transpose: "⑨ Swap rows and columns",
    transposeHow: "Read a wide table one record at a time, top to bottom",
    transposeNote: "Only the view changes, not the data. Click again to switch back",
    end: "Free. Nothing to install — just open it in your browser",
  },
} as const;

/** 字幕とマウスの印を、ページの上に重ねる（アプリの外の飾り。style は CSSOM で付けるので CSP に触れない） */
async function addOverlay(page: Page) {
  await page.addInitScript(() => {
    const ready = () => {
      const cursor = document.createElement("div");
      Object.assign(cursor.style, {
        position: "fixed", left: "0", top: "0", width: "22px", height: "22px", margin: "-11px 0 0 -11px", borderRadius: "50%",
        background: "rgba(220, 38, 38, 0.35)", border: "2px solid rgba(220, 38, 38, 0.9)", zIndex: "2147483647", pointerEvents: "none",
        transition: "transform 0.12s", display: "none",
      });
      const caption = document.createElement("div");
      Object.assign(caption.style, {
        position: "fixed", left: "50%", bottom: "40px", transform: "translateX(-50%)", width: "max-content", maxWidth: "1180px", padding: "14px 28px", borderRadius: "12px",
        background: "rgba(17, 24, 39, 0.88)", color: "#fff", font: "600 26px/1.45 system-ui, -apple-system, 'Hiragino Sans', sans-serif",
        textAlign: "center", zIndex: "2147483646", pointerEvents: "none", opacity: "0", transition: "opacity 0.3s", whiteSpace: "pre-line",
      });
      // 最後の場面：白い地の真ん中にアプリのアイコンと名前、その下に一言。一番下に小さくナレーションのクレジット
      const ending = document.createElement("div");
      Object.assign(ending.style, {
        position: "fixed", inset: "0", background: "#ffffff", zIndex: "2147483647", display: "flex", flexDirection: "column",
        alignItems: "center", justifyContent: "center", gap: "18px", opacity: "0", transition: "opacity 0.8s", pointerEvents: "none",
        font: "600 26px/1.45 system-ui, -apple-system, 'Hiragino Sans', sans-serif", color: "#2b2b2b",
      });
      const icon = document.createElement("img");
      icon.src = new URL("icon.svg", document.baseURI).href;
      Object.assign(icon.style, { width: "200px", height: "200px" });
      const name = document.createElement("div");
      name.textContent = "Frogel";
      Object.assign(name.style, { fontSize: "72px", fontWeight: "700", color: "#1a1a1a", letterSpacing: "0.01em" });
      const tagline = document.createElement("div");
      Object.assign(tagline.style, { fontSize: "28px", fontWeight: "500", color: "#5f6368" });
      const credit = document.createElement("div");
      Object.assign(credit.style, { position: "absolute", bottom: "32px", fontSize: "18px", fontWeight: "400", color: "#80868b" });
      ending.append(icon, name, tagline, credit);
      document.body.append(cursor, caption, ending);
      addEventListener("mousemove", (e) => {
        cursor.style.display = "block";
        cursor.style.left = `${e.clientX}px`;
        cursor.style.top = `${e.clientY}px`;
      }, true);
      addEventListener("mousedown", () => (cursor.style.transform = "scale(0.7)"), true);
      addEventListener("mouseup", () => (cursor.style.transform = ""), true);
      (window as unknown as { __caption: (text: string, big?: boolean, high?: boolean) => void }).__caption = (text, big = false, high = false) => {
        caption.style.opacity = text === "" ? "0" : "1";
        if (text === "") return;
        caption.textContent = text;
        caption.style.fontSize = big ? "38px" : "26px";
        caption.style.bottom = big ? "290px" : high ? "150px" : "40px";
      };
      (window as unknown as { __ending: (text: string, creditText: string) => void }).__ending = (text, creditText) => {
        tagline.textContent = text;
        credit.textContent = creditText;
        caption.style.opacity = "0";
        cursor.style.display = "none";
        ending.style.opacity = "1";
      };
    };
    if (document.readyState === "loading") addEventListener("DOMContentLoaded", ready);
    else ready();
  });
}

/** 字幕を出す。big は章の題（画面の真ん中に大きく）、high は表の下の集計行を隠さないよう少し上に出す */
const caption = (page: Page, text: string, big = false, high = false) =>
  page.evaluate(([t, b, h]) => (window as unknown as { __caption: (text: string, big?: boolean, high?: boolean) => void }).__caption(t as string, b as boolean, h as boolean), [text, big, high] as const);

/** 印をなめらかに動かす（Playwright のマウスは今の位置から steps 回に分けて動く） */
const moveTo = (page: Page, x: number, y: number, steps = 25) => page.mouse.move(x, y, { steps });
const click = async (page: Page) => {
  await page.mouse.down();
  await page.mouse.up();
};

test("紹介動画", async ({ page }, info) => {
  const lang = info.project.name as "ja" | "en";
  const t = lang === "ja" ? ja : en;
  const c = CAPTIONS[lang];
  const d = DATA[lang];
  const n = NAMES[lang];
  const pause = (ms: number) => page.waitForTimeout(ms);
  const started = Date.now();

  await addOverlay(page);
  await openApp(page);
  const grid = page.locator('[role="grid"]');
  await expect(grid).toBeVisible();

  // 先に表を開き、列の幅を整えておく（ここまでは動画から切る）
  const quote = (s: string) => (/[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  const text = [d.header, ...d.rows].map((r) => r.map(quote).join(",")).join("\n") + "\n";
  await chooseFileToOpen(page, csv(`${d.name}.csv`, text));
  await expect(page.getByTestId("book-name")).toHaveText(d.name);
  await waitForGridDrawn(page);
  const box = (await grid.boundingBox())!;
  const cellBox = (row: number, col: number) => page.evaluate(([r, c]) => window.__frogel!.grid!.cellBox(r!, c!), [row, col]);
  /** 列の見出しの右の境目をドラッグして、幅を width にする */
  const setWidth = async (col: number, width: number) => {
    const b = (await cellBox(0, col))!;
    await page.mouse.move(box.x + b.x + b.width - 1, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + b.x + width - 1, box.y + 20, { steps: 4 });
    await page.mouse.up();
  };
  for (const [col, width] of [[0, 112], [1, 120], [2, 120], [3, 124], [4, 290], [5, 300]] as const) await setWidth(col, width);
  await page.evaluate(() => window.__frogel!.grid!.select({ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } }));
  await waitForGridDrawn(page);
  await page.mouse.move(640, 600);
  await pause(400);
  // ここから使う
  const begin = (Date.now() - started) / 1000;

  /** セルの中心（画面の位置） */
  const center = async (row: number, col: number) => {
    const b = (await cellBox(row, col))!;
    return { x: box.x + b.x + b.width / 2, y: box.y + b.y + b.height / 2 };
  };
  const clickCell = async (row: number, col: number) => {
    const p = await center(row, col);
    await moveTo(page, p.x, p.y);
    await click(page);
  };
  const clickLocator = async (locator: Locator) => {
    // パネルの中でスクロールして隠れている欄は、見えるところまで動かしてから押す（隠れたまま押すと、その位置のほかのボタンを押してしまう）
    await locator.scrollIntoViewIfNeeded({ timeout: 10_000 });
    const b = (await locator.boundingBox({ timeout: 10_000 }))!;
    await moveTo(page, b.x + b.width / 2, b.y + b.height / 2);
    await pause(200);
    await click(page);
  };
  /** 右に開いている列の設定・定数の設定のパネルを閉じる */
  const closeSidePanels = async () => {
    for (const name of [t.columnPanel.close, t.constant.close]) {
      const button = page.getByRole("button", { name, exact: true });
      if (await button.isVisible()) await clickLocator(button);
    }
  };
  // ナレーション（日本語版だけ）：scripts/video.ts が VOICEVOX で作った音声の長さ。字幕を出した時刻を cues に残し、video.ts が声を重ねる
  const voicePath = "test-results/voice/durations.json";
  const voice: Partial<Record<NarrationKey, number>> = lang === "ja" && existsSync(voicePath) ? JSON.parse(readFileSync(voicePath, "utf8")) : {};
  const cues: { key: NarrationKey; t: number }[] = [];
  let speechEnd = 0;
  /** 読み上げている声が終わるまで待つ（声が終わる前に字幕を変えない） */
  const waitSpeech = async () => {
    const left = speechEnd - Date.now();
    if (left > 0) await pause(left + 250);
  };
  /** 字幕を出し、ナレーションがあれば読み上げを始める。big・high は caption と同じ */
  const show = async (key: NarrationKey, big = false, high = false) => {
    await waitSpeech();
    await caption(page, c[key], big, high);
    const seconds = voice[key];
    if (seconds) {
      cues.push({ key, t: (Date.now() - started) / 1000 });
      speechEnd = Date.now() + seconds * 1000;
    }
  };
  /** 字幕を消す（読み上げが終わってから） */
  const hide = async () => {
    await waitSpeech();
    await caption(page, "");
  };
  /** 章の題（大きな字幕） */
  const chapter = async (key: NarrationKey) => {
    await show(key, true);
    await pause(2000);
    await hide();
    await pause(300);
  };

  // 題名
  await show("title", true);
  await pause(3200);
  await hide();
  await pause(300);

  // ① 列ごとの型
  await chapter("types");
  await show("typeIcons");
  for (const col of [0, 1, 3]) {
    const icon = (await page.evaluate((c) => window.__frogel!.grid!.typeIconBox(c), col))!;
    await moveTo(page, box.x + icon.x + icon.width / 2, box.y + icon.y + icon.height / 2);
    await pause(500);
  }
  await click(page);
  await expect(page.getByTestId("type-menu")).toBeVisible();
  await pause(2600);
  await page.keyboard.press("Escape");
  await pause(400);
  await show("typeNumber");
  await clickCell(1, 3);
  await pause(600);
  await page.keyboard.type(lang === "ja" ? "30分" : "30 min", { delay: 160 });
  await pause(500);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toBeVisible();
  await show("typeStop");
  await pause(4200);
  await page.keyboard.press("Escape");
  await pause(300);
  await page.keyboard.press("Escape");
  await hide();
  await pause(400);

  // ② 数式：時間（分）の右に計算列を足し、列の名前で書く
  await chapter("formula");
  await show("formulaHow");
  await clickCell(0, 3);
  await clickLocator(page.getByRole("tab", { name: t.ribbon.tabs.insert }));
  await pause(300);
  await clickLocator(page.getByRole("banner").getByRole("button", { name: t.commands.addColumns, exact: true }).first());
  await pause(300);
  await clickLocator(page.getByRole("radiogroup", { name: t.typeChange.group }).getByRole("radio", { name: t.types.formula }));
  const formula = page.getByRole("textbox", { name: t.columnPanel.formula });
  await expect(formula).toBeFocused();
  await formula.fill("");
  await formula.pressSequentially(`[${n.minutes}] / 60 * 3000`, { delay: 110 });
  await pause(700);
  await formula.press("ControlOrMeta+Enter");
  await expect.poll(() => page.evaluate(() => window.__frogel!.grid!.cellText(0, 4))).toBe("750");
  const nameBox = page.getByRole("textbox", { name: t.columnPanel.name, exact: true });
  await clickLocator(nameBox);
  await nameBox.selectText();
  await page.keyboard.type(n.cost, { delay: 120 });
  await page.keyboard.press("Enter");
  await show("formulaDone");
  await pause(3600);
  await hide();
  await pause(300);

  // ③ 定数：時給を定数にして、数式の 3000 を {時給} に替える。値を変えると計算し直す
  await chapter("constant");
  await show("constantHow");
  await clickLocator(page.getByRole("button", { name: t.app.newConstant, exact: true }));
  const constantField = (name: string) => page.getByTestId("constant-panel").locator(`[data-field=${name}]`);
  await expect(constantField("name")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(n.rate, { delay: 120 });
  await page.keyboard.press("Enter");
  await clickLocator(constantField("value"));
  await constantField("value").pressSequentially("3000", { delay: 120 });
  await constantField("value").press("Enter");
  await expect(page.locator(".constant-item", { hasText: n.rate })).toContainText("3000");
  await pause(1200);
  await show("constantUse");
  // 費用の列の見出しを押して列の設定を開き、数式を書き直す
  const costHead = (await cellBox(0, 4))!;
  await moveTo(page, box.x + costHead.x + 40, box.y + 36);
  await click(page);
  await expect(formula).toBeVisible();
  await clickLocator(formula);
  await formula.fill("");
  await formula.pressSequentially(`[${n.minutes}] / 60 * {${n.rate.slice(0, 2)}`, { delay: 110 });
  await expect(page.locator(".formula-suggestion", { hasText: `{${n.rate}}` })).toBeVisible();
  await pause(700);
  await formula.press("Enter");
  await expect(formula).toHaveValue(`[${n.minutes}] / 60 * {${n.rate}}`);
  await pause(600);
  await formula.press("ControlOrMeta+Enter");
  await pause(1200);
  await show("constantChange");
  await clickLocator(page.locator(".constant-item", { hasText: n.rate }));
  await clickLocator(constantField("value"));
  await constantField("value").selectText();
  await constantField("value").pressSequentially("3600", { delay: 140 });
  await constantField("value").press("Enter");
  await expect.poll(() => page.evaluate(() => window.__frogel!.grid!.cellText(0, 4))).toBe("900");
  await pause(3000);
  await closeSidePanels();
  await hide();
  await pause(300);

  // ④ 集計：費用の合計と時間の平均。担当で絞り込むと、見えている行だけを集計し直す
  await chapter("summary");
  await show("summaryHow", false, true);
  const summaryMenu = page.getByRole("menu", { name: t.app.summaryMenu });
  for (const [col, kind] of [[4, t.schema.summary.sum], [3, t.schema.summary.average]] as const) {
    const rect = (await page.evaluate((c) => window.__frogel!.grid!.summaryScreenRect(c), col))!;
    await moveTo(page, (rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
    await pause(300);
    await click(page);
    await expect(summaryMenu).toBeVisible();
    await pause(1200);
    await clickLocator(summaryMenu.getByRole("menuitemradio", { name: kind }).first());
    await expect.poll(() => page.evaluate((c) => window.__frogel!.grid!.summaryCell(c), col)).not.toBeNull();
    await pause(1000);
  }
  await pause(1200);
  await show("summaryFilter", false, true);
  // 担当の列のセルを選ぶと、見出しにじょうご（絞り込み）のボタンが出る
  await clickCell(0, 1);
  await expect.poll(() => page.evaluate(() => window.__frogel!.grid!.headerButtonBox(1, "filter"))).not.toBeNull();
  const funnel = (await page.evaluate(() => window.__frogel!.grid!.headerButtonBox(1, "filter")))!;
  await moveTo(page, box.x + funnel.x + funnel.width / 2, box.y + funnel.y + funnel.height / 2, 15);
  await pause(300);
  await click(page);
  const popover = page.getByTestId("filter-popover");
  await expect(popover).toBeVisible();
  await pause(600);
  const owners = [...new Set(d.rows.map((row) => row[1]))];
  for (const owner of owners.slice(1)) {
    await clickLocator(popover.getByRole("checkbox", { name: new RegExp(owner) }));
    await pause(300);
  }
  await clickLocator(page.getByTestId("filter-apply"));
  await expect(popover).toHaveCount(0);
  await pause(3600);
  await clickLocator(page.getByTestId("filter-clear-all"));
  await pause(1500);
  await hide();
  await pause(300);

  // ⑤ 重複データ非表示：担当と日付の列を、見出しのボタンで切り替える
  await chapter("repeats");
  await show("repeatsHow");
  for (const col of [1, 0]) {
    // 左端の列の見出しが隠れないよう、表を左端に戻しておく
    await page.evaluate(() => window.__frogel!.grid!.scrollTo(0, 0));
    await waitForGridDrawn(page);
    const head = (await cellBox(0, col))!;
    await moveTo(page, box.x + head.x + head.width / 3, box.y + 20);
    await pause(500);
    await expect.poll(() => page.evaluate((c) => window.__frogel!.grid!.headerButtonBox(c, "hide"), col)).not.toBeNull();
    const hide = (await page.evaluate((c) => window.__frogel!.grid!.headerButtonBox(c, "hide"), col))!;
    await moveTo(page, box.x + hide.x + hide.width / 2, box.y + hide.y + hide.height / 2, 12);
    await pause(400);
    await click(page);
    await expect.poll(() => page.evaluate((c) => window.__frogel!.grid!.hideButtonState(c), col)).toBe("on");
    await pause(1400);
    if (col === 1) await show("repeatsMore");
  }
  await pause(2400);
  await show("repeatsSelect");
  await clickCell(4, 1);
  await pause(1200);
  await page.keyboard.press("ArrowDown");
  await pause(3000);
  await hide();
  await pause(300);

  // ⑥ 全文のパネル：本文のセルを選ぶと右に全文が出る
  await closeSidePanels();
  await chapter("panel");
  await show("panelRead");
  // URL のセルを押し、→ で本文の列へ（表も本文の列まで動く）
  await clickCell(3, 5);
  await pause(400);
  await page.keyboard.press("ArrowRight");
  const panelInput = page.getByTestId("text-panel-input");
  await expect(panelInput).toBeVisible();
  await pause(1800);
  await page.keyboard.press("ArrowDown");
  await pause(1300);
  await page.keyboard.press("ArrowDown");
  await pause(1600);
  await show("panelEdit");
  const pb = (await panelInput.boundingBox())!;
  await moveTo(page, pb.x + pb.width / 2, pb.y + 60);
  await click(page);
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type(lang === "ja" ? "→ 12/5 に再設定の案内を送った。" : "→ Sent reset steps on 12/5.", { delay: 90 });
  await pause(800);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => page.evaluate(() => window.__frogel!.grid!.cellText(5, 6))).toContain("12/5");
  await pause(2400);
  // パネルを閉じる（「表示」タブの「全文」）
  await clickLocator(page.getByRole("tab", { name: t.ribbon.tabs.view }));
  await pause(300);
  await clickLocator(page.getByRole("banner").getByRole("button", { name: t.ribbon.textPanel, exact: true }).first());
  await expect(panelInput).toBeHidden();
  await hide();
  await pause(300);

  // ⑦ URL のデコード：URL の列を選び、右クリックの「デコード」
  await chapter("decode");
  await show("decodeBefore");
  const first = await center(0, 5);
  const last = await center(d.rows.length - 1, 5);
  await moveTo(page, first.x, first.y);
  await pause(600);
  await page.mouse.down();
  await moveTo(page, last.x, last.y, 30);
  await page.mouse.up();
  await pause(2400);
  await page.mouse.click(last.x, last.y - 60, { button: "right" });
  const item = page.getByRole("menu", { name: t.app.cellMenu }).getByRole("menuitem", { name: t.commands.decode });
  await expect(item).toBeVisible();
  await pause(600);
  await clickLocator(item);
  await expect.poll(() => page.evaluate(() => window.__frogel!.grid!.cellText(0, 5))).not.toContain("%");
  await show("decodeAfter");
  await pause(4200);
  await hide();
  await pause(300);

  // ⑧ 列の移動：種類の列を選び、見出しをつかんで左端へ
  await chapter("move");
  await show("moveHow");
  if (await panelInput.isVisible()) {
    await clickLocator(page.getByRole("banner").getByRole("button", { name: t.ribbon.textPanel, exact: true }).first());
    await expect(panelInput).toBeHidden();
  }
  await page.evaluate(() => window.__frogel!.grid!.scrollTo(0, 0));
  await waitForGridDrawn(page);
  const kind = d.rows[0]![2];
  const kindHead = (await cellBox(0, 2))!;
  const grab = { x: box.x + kindHead.x + 36, y: box.y + 36 };
  await moveTo(page, grab.x, grab.y);
  await pause(300);
  await page.evaluate((last) => window.__frogel!.grid!.select({ anchor: { row: 0, col: 2 }, focus: { row: last, col: 2 } }), d.rows.length - 1);
  await pause(1000);
  const dateHead = (await cellBox(0, 0))!;
  await page.mouse.down();
  await moveTo(page, box.x + dateHead.x + 20, grab.y, 40);
  await pause(400);
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.__frogel!.grid!.cellText(0, 0))).toBe(kind);
  await pause(3200);
  await hide();
  await pause(300);

  // ⑨ 行と列の入れ替え
  await chapter("transpose");
  await show("transposeHow");
  const transpose = page.getByRole("banner").getByRole("button", { name: t.ribbon.transpose, exact: true }).first();
  await clickLocator(transpose);
  await expect.poll(() => page.evaluate(() => window.__frogel!.grid!.isTransposed)).toBe(true);
  // 左端（1件目）から見せる
  await page.evaluate(() => window.__frogel!.grid!.scrollTo(0, 0));
  await waitForGridDrawn(page);
  await pause(3000);
  await show("transposeNote");
  await pause(2200);
  await clickLocator(transpose);
  await expect.poll(() => page.evaluate(() => window.__frogel!.grid!.isTransposed)).toBe(false);
  await pause(2000);

  // 終わり：白い地にアイコンと名前で締める（ナレーションのクレジットは日本語版だけ。VOICEVOX の利用規約の条件）
  await waitSpeech();
  await page.evaluate(([text, credit]) => (window as unknown as { __ending: (text: string, credit: string) => void }).__ending(text!, credit!), [c.end, lang === "ja" ? `ナレーション：${CREDIT}` : ""]);
  if (voice.end) {
    cues.push({ key: "end", t: (Date.now() - started) / 1000 });
    speechEnd = Date.now() + voice.end * 1000;
  }
  await pause(4500);
  await waitSpeech();
  await pause(500);

  const end = (Date.now() - started) / 1000;
  const video = page.video()!;
  await page.close();
  mkdirSync(OUT, { recursive: true });
  await video.saveAs(`${OUT}/intro-${lang}.webm`);
  writeFileSync(`${OUT}/intro-${lang}.json`, JSON.stringify({ begin, end, cues }));
});
