import { describe, expect, it } from "vitest";
import { classify, countLines, languageOf, lastCommitPerDay, toCsv, CATEGORIES, LANGUAGES, type DayCounts } from "../../scripts/stats";

// コードの量の推移（npm run stats）の数え方
describe("stats", () => {
  it("分類：テストは置き場所によらず単体テスト。docs は docs/ と app/docs/。どれにも入らなければ null", () => {
    expect(classify("app/src/engine/handler.ts")).toBe("engine");
    expect(classify("app/src/engine/file/xlsx.ts")).toBe("engine");
    expect(classify("app/src/engine/handler.test.ts")).toBe("unit");
    expect(classify("app/src/app/App.tsx")).toBe("app");
    expect(classify("app/src/grid/theme.ts")).toBe("grid");
    expect(classify("app/src/shared/i18n/ja.ts")).toBe("shared");
    expect(classify("app/tests/unit/fonts.test.ts")).toBe("unit");
    expect(classify("app/tests/e2e/helpers.ts")).toBe("e2e");
    expect(classify("docs/index.html")).toBe("docs");
    expect(classify("app/docs/design.md")).toBe("docs");
    expect(classify("app/src/main.tsx")).toBeNull();
    expect(classify("app/src/pwa/sw.js")).toBeNull();
    expect(classify("app/tests/perf/scroll.spec.ts")).toBeNull();
    expect(classify("README.md")).toBeNull();
    // SVG は絵なので数えない
    expect(classify("docs/images/icon.svg")).toBeNull();
  });

  it("言語は拡張子で見分ける。.ts と .tsx は TypeScript、表にない拡張子は「その他」", () => {
    expect(languageOf("app/src/engine/handler.ts")).toBe("typescript");
    expect(languageOf("app/src/app/App.tsx")).toBe("typescript");
    expect(languageOf("app/src/pwa/sw.js")).toBe("javascript");
    expect(languageOf("app/src/app/app.css")).toBe("css");
    expect(languageOf("docs/index.html")).toBe("html");
    expect(languageOf("app/docs/design.md")).toBe("markdown");
    expect(languageOf("app/tests/e2e/data.json")).toBe("other");
    expect(languageOf("app/tests/e2e/Makefile")).toBe("other");
  });

  it("行数は空行（空白だけの行も）を数えない。0 のバイトがあれば文字のファイルではない", () => {
    const enc = new TextEncoder();
    expect(countLines(enc.encode("a\n\n  \nb\r\n\tc\n"))).toBe(3);
    expect(countLines(enc.encode(""))).toBe(0);
    expect(countLines(new Uint8Array([0x89, 0x50, 0x00, 0x47]))).toBeNull();
  });

  it("日ごとに、その日の最後（git log で一番上）のコミットを選び、古い順に並べる", () => {
    const log = "2026-12-10 ccc\n2026-12-10 bbb\n2026-12-09 aaa\n2026-12-05 zzz\n";
    expect(lastCommitPerDay(log)).toEqual([
      { date: "2026-12-05", commit: "zzz" },
      { date: "2026-12-09", commit: "aaa" },
      { date: "2026-12-10", commit: "ccc" },
    ]);
  });

  it("CSV は BOM 付きで、日付・コミット・分類ごとのファイル数と行数のあとに、言語ごとのファイル数と行数", () => {
    const row: DayCounts = {
      date: "2026-12-10",
      commit: "abc1234",
      categories: Object.fromEntries(CATEGORIES.map((c, i) => [c.id, { files: i, lines: i * 10 }])) as DayCounts["categories"],
      languages: Object.fromEntries(LANGUAGES.map((l, i) => [l.id, { files: i + 1, lines: (i + 1) * 100 }])) as DayCounts["languages"],
    };
    const csv = toCsv([row]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const [header, line] = csv.slice(1).split("\r\n");
    expect(header).toBe(
      "日付,コミット,engine ファイル数,engine 行数,grid ファイル数,grid 行数,app ファイル数,app 行数,shared ファイル数,shared 行数,単体テスト ファイル数,単体テスト 行数,E2E ファイル数,E2E 行数,docs ファイル数,docs 行数," +
        "TypeScript ファイル数,TypeScript 行数,JavaScript ファイル数,JavaScript 行数,CSS ファイル数,CSS 行数,HTML ファイル数,HTML 行数,Markdown ファイル数,Markdown 行数,その他 ファイル数,その他 行数",
    );
    expect(line).toBe("2026-12-10,abc1234,0,0,1,10,2,20,3,30,4,40,5,50,6,60,1,100,2,200,3,300,4,400,5,500,6,600");
  });
});
