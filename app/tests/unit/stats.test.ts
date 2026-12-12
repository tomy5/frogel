import { describe, expect, it } from "vitest";
import { classify, countLines, languageOf, lastPerDay, lastPerHour, localDate, parseCommits, toCsv, CATEGORIES, LANGUAGES, type CommitCounts } from "../../scripts/stats";

// コードの量の推移（npm run stats）の数え方
describe("stats", () => {
  it("分類：テストは置き場所によらず単体テスト。docs は docs/ と app/docs/。どれにも入らなければ null", () => {
    expect(classify("app/src/engine/handler.ts")).toBe("engine");
    expect(classify("app/src/engine/file/xlsx.ts")).toBe("engine");
    expect(classify("app/src/engine/handler.test.ts")).toBe("unit");
    expect(classify("app/src/app/App.tsx")).toBe("app");
    expect(classify("app/src/grid/theme.ts")).toBe("grid");
    expect(classify("app/src/shared/i18n/ja.ts")).toBe("shared");
    expect(classify("app/src/cli/frogel.ts")).toBe("cli");
    expect(classify("app/src/vscode/extension.ts")).toBe("vscode");
    expect(classify("app/src/macro/x.ts")).toBe("macro");
    expect(classify("app/src/macro/x.test.ts")).toBe("unit");
    expect(classify("app/tests/unit/fonts.test.ts")).toBe("unit");
    expect(classify("app/tests/e2e/helpers.ts")).toBe("e2e");
    expect(classify("docs/index.html")).toBe("docs");
    expect(classify("app/docs/DESIGN.md")).toBe("docs");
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
    expect(languageOf("app/docs/DESIGN.md")).toBe("markdown");
    expect(languageOf("app/tests/e2e/data.json")).toBe("other");
    expect(languageOf("app/tests/e2e/Makefile")).toBe("other");
  });

  it("行数は空行（空白だけの行も）を数えない。0 のバイトがあれば文字のファイルではない", () => {
    const enc = new TextEncoder();
    expect(countLines(enc.encode("a\n\n  \nb\r\n\tc\n"))).toBe(3);
    expect(countLines(enc.encode(""))).toBe(0);
    expect(countLines(new Uint8Array([0x89, 0x50, 0x00, 0x47]))).toBeNull();
  });

  it("git log の行を古い順に並べる。同じ秒のコミットも git の順のままにする", () => {
    const log = "2026-12-10 18:05:09 ddd\n2026-12-10 09:30:15 ccc\n2026-12-10 09:30:15 bbb\n2026-12-09 23:59:59 aaa\n";
    expect(parseCommits(log)).toEqual([
      { time: "2026-12-09 23:59:59", commit: "aaa" },
      { time: "2026-12-10 09:30:15", commit: "bbb" },
      { time: "2026-12-10 09:30:15", commit: "ccc" },
      { time: "2026-12-10 18:05:09", commit: "ddd" },
    ]);
  });

  const commits = [
    { time: "2026-12-10 23:59:59", commit: "aaa" },
    { time: "2026-12-12 00:00:00", commit: "bbb" },
    { time: "2026-12-12 13:00:00", commit: "ccc" },
    { time: "2026-12-12 13:59:59", commit: "ddd" },
    { time: "2026-12-12 13:59:59", commit: "eee" },
    { time: "2026-12-12 14:00:00", commit: "fff" },
  ];

  it("日ごとに、その日の最後のコミットを選ぶ。今日も1行で、コミットのない日は作らない", () => {
    expect(lastPerDay(commits)).toEqual([
      { time: "2026-12-10 23:59:59", commit: "aaa" },
      { time: "2026-12-12 14:00:00", commit: "fff" },
    ]);
  });

  it("今日の1時間ごとに、その時間の最後のコミットを選ぶ。ほかの日と、コミットのない時間は作らない", () => {
    expect(lastPerHour(commits, "2026-12-12")).toEqual([
      { time: "2026-12-12 00:00:00", commit: "bbb" },
      { time: "2026-12-12 13:59:59", commit: "eee" },
      { time: "2026-12-12 14:00:00", commit: "fff" },
    ]);
    expect(lastPerHour(commits, "2026-12-13")).toEqual([]);
  });

  it("今日の日付は、この PC の時刻で決める", () => {
    expect(localDate(new Date(2026, 0, 5, 0, 0, 0))).toBe("2026-01-05");
    expect(localDate(new Date(2026, 11, 12, 23, 59, 59))).toBe("2026-12-12");
  });

  it("CSV は BOM 付きで、1つの種類が1行。分類のあとに言語を並べ、ファイルのない種類は書かない", () => {
    const row: CommitCounts = {
      time: "2026-12-10 18:05:09",
      commit: "abc1234",
      categories: Object.fromEntries(CATEGORIES.map((c, i) => [c.id, { files: i, lines: i * 10 }])) as CommitCounts["categories"],
      languages: Object.fromEntries(LANGUAGES.map((l, i) => [l.id, { files: i, lines: i * 100 }])) as CommitCounts["languages"],
    };
    const header = "日時,コミット,種類,ファイル数,行数";
    const csv = toCsv([row]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const at = "2026-12-10 18:05:09,abc1234";
    expect(csv.slice(1).split("\r\n")).toEqual([
      header,
      // 0 ファイルの engine と TypeScript は書かない
      `${at},grid,1,10`,
      `${at},app,2,20`,
      `${at},shared,3,30`,
      `${at},cli,4,40`,
      `${at},vscode,5,50`,
      `${at},macro,6,60`,
      `${at},単体テスト,7,70`,
      `${at},E2E,8,80`,
      `${at},docs,9,90`,
      `${at},言語：JavaScript,1,100`,
      `${at},言語：CSS,2,200`,
      `${at},言語：HTML,3,300`,
      `${at},言語：Markdown,4,400`,
      `${at},言語：その他,5,500`,
      "",
    ]);
    // コミットがなければ見出しだけ
    expect(toCsv([])).toBe(`\uFEFF${header}\r\n`);
  });
});
