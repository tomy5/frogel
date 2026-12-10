// 紹介ページに載せる紹介動画（日本語の画面と英語の画面。2分ほど）。npm run docs:video で撮り直す。
// 問い合わせの一覧（小さな CSV）を開き、INOSHIKA ならではの機能を順に見せる：
// ① 列ごとの型 ② 重複データ非表示 ③ 全文のパネル ④ URL のデコード ⑤ 行と列の入れ替え。字幕を重ねる。
// 録画は Playwright の動画で、マウスの指先は映らないので、ページの上に丸い印を重ねて動きを見せる。
// 撮れた動画は test-results/video/ に置き、scripts/video.ts が頭の待ち時間を切って ../docs/images/intro-ja.mp4・intro-en.mp4 にする
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { chooseFileToOpen, csv, openApp, waitForGridDrawn } from "../e2e/helpers";
import { ja } from "../../src/shared/i18n/ja";
import en from "../../src/shared/i18n/en";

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
      ["2026-12-01", "佐藤", "要望", "10", enc("https://ja.wikipedia.org/wiki/猪"), "猪の絵の柄を増やしてほしい。"],
      ["2026-12-02", "鈴木", "質問", "20", enc("https://example.com/ヘルプ/支払い"), "請求書払いはできますか。\n会社の経理に回すため。"],
      ["2026-12-02", "鈴木", "質問", "5", enc("https://example.com/検索?q=鹿 蝶"), "鹿と蝶の柄はいつ入荷しますか。"],
      ["2026-12-03", "鈴木", "不具合", "35", enc("https://example.com/会員/ログイン"), "パスワードを変えたらログインできなくなった。\nスマートフォンから。"],
      ["2026-12-03", "田中", "要望", "15", enc("https://example.com/お知らせ/年末年始"), "年末年始の営業日を早めに知らせてほしい。"],
      ["2026-12-03", "田中", "質問", "25", enc("https://ja.wikipedia.org/wiki/花札"), "花札の遊び方の説明書は付いていますか。\n英語版もあると助かる。"],
      ["2026-12-04", "田中", "不具合", "30", enc("https://example.com/注文/12399"), "届いた箱がへこんでいた。\n中身は無事。\n写真を送ります。"],
    ],
  },
  en: {
    name: "Inquiries",
    header: ["Date", "Owner", "Category", "Minutes", "URL", "Message"],
    rows: [
      ["2026-12-01", "Alice", "Question", "15", enc("https://example.com/ヘルプ/返品"), "Where should I send a return?\nThe box is open, but the item is unused."],
      ["2026-12-01", "Alice", "Bug", "40", enc("https://example.com/注文/12345"), "No order confirmation email.\nIt isn't in the spam folder either.\nPlease resend it."],
      ["2026-12-01", "Alice", "Request", "10", enc("https://ja.wikipedia.org/wiki/猪"), "More patterns with boars, please."],
      ["2026-12-02", "Ben", "Question", "20", enc("https://example.com/ヘルプ/支払い"), "Can I pay by invoice?\nOur accounts team needs one."],
      ["2026-12-02", "Ben", "Question", "5", enc("https://example.com/検索?q=鹿 蝶"), "When will the deer and butterfly design be back?"],
      ["2026-12-03", "Ben", "Bug", "35", enc("https://example.com/会員/ログイン"), "I changed my password and now can't sign in.\nThis is on my phone."],
      ["2026-12-03", "Chloe", "Request", "15", enc("https://example.com/お知らせ/年末年始"), "Please announce the holiday hours early."],
      ["2026-12-03", "Chloe", "Question", "25", enc("https://ja.wikipedia.org/wiki/花札"), "Does it come with rules for hanafuda?\nAn English version would help."],
      ["2026-12-04", "Chloe", "Bug", "30", enc("https://example.com/注文/12399"), "The box arrived dented.\nThe contents are fine.\nI'll send a photo."],
    ],
  },
} as const;

const CAPTIONS = {
  ja: {
    title: "INOSHIKA\nデータを壊さない、読みやすい表計算",
    open: "問い合わせの一覧（CSV）を開きます",
    types: "① 列ごとに型があります",
    typeIcons: "列名の左のアイコンが型。押すと型を変えられます",
    typeNumber: "「時間（分）」は数値の列。ここに「30分」と入れると…",
    typeStop: "入りません。理由を示して止めます\n数字に見える文字が紛れ込み、合計が合わなくなることがありません",
    repeats: "② 重複データ非表示",
    repeatsHow: "見出しのボタンで、上の行と同じ値を表示しないようにします",
    repeatsMore: "担当ごとのまとまりが見やすくなります。セルの結合と違い、値は1行ずつ残ります",
    repeatsSelect: "選んだセルでは値が見えます。並べ替えや計算も今までどおり",
    panel: "③ 長い文章は右の「全文」のパネルで",
    panelRead: "表の中では改行を「↵」にして1行で見せ、選ぶと全文が右に出ます",
    panelEdit: "パネルでそのまま書き足し、⌘Enter で確定します",
    decode: "④ URL のデコード",
    decodeBefore: "日本語の入った URL は、%E3%83%98… のような読めない形になりがちです",
    decodeAfter: "右クリックの「デコード」で、読める形に戻します（元に戻すこともできます）",
    transpose: "⑤ 行と列を入れ替えて表示",
    transposeHow: "列の多い表は、1件ずつ縦に並べて読めます",
    transposeNote: "見せ方を変えるだけで、データは変わりません。もう一度押すと元に戻ります",
    end: "INOSHIKA\n無料・インストール不要。ブラウザで開くだけ\ntomy5.github.io/inoshika",
  },
  en: {
    title: "INOSHIKA\nA spreadsheet that keeps your data intact and easy to read",
    open: "Open a list of customer inquiries (CSV)",
    types: "① Every column has a type",
    typeIcons: "The icon left of the name shows the type. Click it to change the type",
    typeNumber: "“Minutes” is a number column. Type “30 min” into it and…",
    typeStop: "It won’t go in — you’re told why.\nText that looks like a number can’t sneak in and break your totals",
    repeats: "② Hide duplicates",
    repeatsHow: "The header button hides values that repeat the row above",
    repeatsMore: "Groups are easy to see. Unlike merged cells, every row keeps its value",
    repeatsSelect: "The selected cell shows its value. Sorting and formulas work as before",
    panel: "③ Long text in the side panel",
    panelRead: "In the table, line breaks show as “↵”. Select a cell to read it all on the right",
    panelEdit: "Add to it right in the panel and press ⌘Enter",
    decode: "④ Decode URLs",
    decodeBefore: "URLs with non-English text often turn into %E3%83%98… and can’t be read",
    decodeAfter: "Right-click → “Decode” makes them readable again (and Undo brings them back)",
    transpose: "⑤ Swap rows and columns",
    transposeHow: "Read a wide table one record at a time, top to bottom",
    transposeNote: "Only the view changes, not the data. Click again to switch back",
    end: "INOSHIKA\nFree. Nothing to install — just open it in your browser\ntomy5.github.io/inoshika",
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
      document.body.append(cursor, caption);
      addEventListener("mousemove", (e) => {
        cursor.style.display = "block";
        cursor.style.left = `${e.clientX}px`;
        cursor.style.top = `${e.clientY}px`;
      }, true);
      addEventListener("mousedown", () => (cursor.style.transform = "scale(0.7)"), true);
      addEventListener("mouseup", () => (cursor.style.transform = ""), true);
      (window as unknown as { __caption: (text: string, big?: boolean) => void }).__caption = (text, big = false) => {
        caption.style.opacity = text === "" ? "0" : "1";
        if (text === "") return;
        caption.textContent = text;
        caption.style.fontSize = big ? "38px" : "26px";
        caption.style.bottom = big ? "290px" : "40px";
      };
    };
    if (document.readyState === "loading") addEventListener("DOMContentLoaded", ready);
    else ready();
  });
}

const caption = (page: Page, text: string, big = false) =>
  page.evaluate(([t, b]) => (window as unknown as { __caption: (text: string, big?: boolean) => void }).__caption(t as string, b as boolean), [text, big] as const);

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
  const cellBox = (row: number, col: number) => page.evaluate(([r, c]) => window.__inoshika!.grid!.cellBox(r!, c!), [row, col]);
  /** 列の見出しの右の境目をドラッグして、幅を width にする */
  const setWidth = async (col: number, width: number) => {
    const b = (await cellBox(0, col))!;
    await page.mouse.move(box.x + b.x + b.width - 1, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + b.x + width - 1, box.y + 20, { steps: 4 });
    await page.mouse.up();
  };
  for (const [col, width] of [[0, 112], [1, 120], [2, 120], [3, 124], [4, 290], [5, 300]] as const) await setWidth(col, width);
  await page.evaluate(() => window.__inoshika!.grid!.select({ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } }));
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
  const clickLocator = async (locator: ReturnType<Page["getByRole"]>) => {
    const b = (await locator.boundingBox())!;
    await moveTo(page, b.x + b.width / 2, b.y + b.height / 2);
    await pause(200);
    await click(page);
  };
  /** 章の題（大きな字幕） */
  const chapter = async (text: string) => {
    await caption(page, text, true);
    await pause(2000);
    await caption(page, "");
    await pause(300);
  };

  // 題名
  await caption(page, c.title, true);
  await pause(3200);
  await caption(page, "");
  await pause(300);

  // ① 列ごとの型
  await chapter(c.types);
  await caption(page, c.typeIcons);
  for (const col of [0, 1, 3]) {
    const icon = (await page.evaluate((c) => window.__inoshika!.grid!.typeIconBox(c), col))!;
    await moveTo(page, box.x + icon.x + icon.width / 2, box.y + icon.y + icon.height / 2);
    await pause(500);
  }
  await click(page);
  await expect(page.getByTestId("type-menu")).toBeVisible();
  await pause(2600);
  await page.keyboard.press("Escape");
  await pause(400);
  await caption(page, c.typeNumber);
  await clickCell(1, 3);
  await pause(600);
  await page.keyboard.type(lang === "ja" ? "30分" : "30 min", { delay: 160 });
  await pause(500);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toBeVisible();
  await caption(page, c.typeStop);
  await pause(4200);
  await page.keyboard.press("Escape");
  await pause(300);
  await page.keyboard.press("Escape");
  await caption(page, "");
  await pause(400);

  // ② 重複データ非表示：担当と日付の列を、見出しのボタンで切り替える
  await chapter(c.repeats);
  await caption(page, c.repeatsHow);
  for (const col of [1, 0]) {
    const head = (await cellBox(0, col))!;
    await moveTo(page, box.x + head.x + head.width / 3, box.y + 20);
    await pause(500);
    const hide = (await page.evaluate((c) => window.__inoshika!.grid!.headerButtonBox(c, "hide"), col))!;
    await moveTo(page, box.x + hide.x + hide.width / 2, box.y + hide.y + hide.height / 2, 12);
    await pause(400);
    await click(page);
    await expect.poll(() => page.evaluate((c) => window.__inoshika!.grid!.hideButtonState(c), col)).toBe("on");
    await pause(1400);
    if (col === 1) await caption(page, c.repeatsMore);
  }
  await pause(2400);
  await caption(page, c.repeatsSelect);
  await clickCell(4, 1);
  await pause(1200);
  await page.keyboard.press("ArrowDown");
  await pause(3000);
  await caption(page, "");
  await pause(300);

  // ③ 全文のパネル：本文のセルを選ぶと右に全文が出る
  await chapter(c.panel);
  await caption(page, c.panelRead);
  await clickCell(3, 5);
  const panelInput = page.getByTestId("text-panel-input");
  await expect(panelInput).toBeVisible();
  await pause(1800);
  await page.keyboard.press("ArrowDown");
  await pause(1300);
  await page.keyboard.press("ArrowDown");
  await pause(1600);
  await caption(page, c.panelEdit);
  const pb = (await panelInput.boundingBox())!;
  await moveTo(page, pb.x + pb.width / 2, pb.y + 60);
  await click(page);
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type(lang === "ja" ? "→ 12/5 に再設定の案内を送った。" : "→ Sent reset steps on 12/5.", { delay: 90 });
  await pause(800);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => page.evaluate(() => window.__inoshika!.grid!.cellText(5, 5))).toContain("12/5");
  await pause(2400);
  // パネルを閉じる（「表示」タブの「全文」）
  await clickLocator(page.getByRole("tab", { name: t.ribbon.tabs.view }));
  await pause(300);
  await clickLocator(page.getByRole("banner").getByRole("button", { name: t.ribbon.textPanel, exact: true }).first());
  await expect(panelInput).toBeHidden();
  await caption(page, "");
  await pause(300);

  // ④ URL のデコード：URL の列を選び、右クリックの「デコード」
  await chapter(c.decode);
  await caption(page, c.decodeBefore);
  const first = await center(0, 4);
  const last = await center(d.rows.length - 1, 4);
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
  await expect.poll(() => page.evaluate(() => window.__inoshika!.grid!.cellText(0, 4))).not.toContain("%");
  await caption(page, c.decodeAfter);
  await pause(4200);
  await caption(page, "");
  await pause(300);

  // ⑤ 行と列の入れ替え
  await chapter(c.transpose);
  await caption(page, c.transposeHow);
  const transpose = page.getByRole("banner").getByRole("button", { name: t.ribbon.transpose, exact: true }).first();
  await clickLocator(transpose);
  await expect.poll(() => page.evaluate(() => window.__inoshika!.grid!.isTransposed)).toBe(true);
  // 左端（1件目）から見せる
  await page.evaluate(() => window.__inoshika!.grid!.scrollTo(0, 0));
  await waitForGridDrawn(page);
  await pause(3000);
  await caption(page, c.transposeNote);
  await pause(2200);
  await clickLocator(transpose);
  await expect.poll(() => page.evaluate(() => window.__inoshika!.grid!.isTransposed)).toBe(false);
  await pause(2000);

  // 終わり
  await caption(page, c.end, true);
  await pause(4000);

  const end = (Date.now() - started) / 1000;
  const video = page.video()!;
  await page.close();
  mkdirSync(OUT, { recursive: true });
  await video.saveAs(`${OUT}/intro-${lang}.webm`);
  writeFileSync(`${OUT}/intro-${lang}.json`, JSON.stringify({ begin, end }));
});
