// コードの量の推移を数える。git の履歴から、日ごとにその日の最後のコミットの時点のファイル数と行数を、分類ごとに数え、
// memo/stats.csv（git に入れない）に書く。作業中のファイルには触れず、git から直接読む（取り出し・ブランチの切り替えはしない）。
//
//   npm run stats
//
// 決めたこと（2026-12-10 に開発者が決めた）：
// - 行数は空行（空白だけの行も）を数えない
// - *.test.ts(x) は置き場所によらず「単体テスト」に数え、engine などには入れない
// - docs は docs/ と app/docs/ をまとめる。写真などの文字でないファイルは、どの分類でも数えない
// - どの分類にも入らないファイル（app/src/main.tsx、app/src/pwa/、app/tests/perf など）は数えない
// - 日付はコミットした時刻（committer date）を、この PC の時刻で区切る

import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

/** 分類。CSV の列もこの順 */
export const CATEGORIES = [
  { id: "engine", label: "engine" },
  { id: "grid", label: "grid" },
  { id: "app", label: "app" },
  { id: "shared", label: "shared" },
  { id: "unit", label: "単体テスト" },
  { id: "e2e", label: "E2E" },
  { id: "docs", label: "docs" },
] as const;

export type Category = (typeof CATEGORIES)[number]["id"];

/** リポジトリの一番上から見たパスの分類。どれにも入らなければ null */
export function classify(path: string): Category | null {
  if (path.startsWith("app/tests/unit/") || (path.startsWith("app/src/") && /\.test\.tsx?$/.test(path))) return "unit";
  if (path.startsWith("app/tests/e2e/")) return "e2e";
  for (const dir of ["engine", "grid", "app", "shared"] as const) {
    if (path.startsWith(`app/src/${dir}/`)) return dir;
  }
  if (path.startsWith("docs/") || path.startsWith("app/docs/")) return "docs";
  return null;
}

/** 文字のファイルなら空行を除いた行数、文字でない（先頭 8000 バイトに 0 のバイトがある）なら null */
export function countLines(content: Uint8Array): number | null {
  if (content.subarray(0, 8000).includes(0)) return null;
  let lines = 0;
  for (const line of new TextDecoder().decode(content).split("\n")) {
    if (line.trim() !== "") lines++;
  }
  return lines;
}

/** git log の「日付 コミット」の行（新しい順）から、日ごとに最後のコミットを選び、古い順に並べる */
export function lastCommitPerDay(log: string): { date: string; commit: string }[] {
  const seen = new Map<string, string>();
  for (const line of log.split("\n")) {
    const [date, commit] = line.trim().split(" ");
    if (!date || !commit) continue;
    if (!seen.has(date)) seen.set(date, commit);
  }
  return [...seen].map(([date, commit]) => ({ date, commit })).sort((a, b) => a.date.localeCompare(b.date));
}

type Totals = Record<Category, { files: number; lines: number }>;

/** CSV の文字列（BOM 付き。Excel でも文字化けしないように） */
export function toCsv(rows: { date: string; commit: string; totals: Totals }[]): string {
  const header = ["日付", "コミット", ...CATEGORIES.flatMap((c) => [`${c.label} ファイル数`, `${c.label} 行数`])];
  const body = rows.map((r) => [r.date, r.commit, ...CATEGORIES.flatMap((c) => [String(r.totals[c.id].files), String(r.totals[c.id].lines)])]);
  return "﻿" + [header, ...body].map((cells) => cells.join(",")).join("\r\n") + "\r\n";
}

/** git cat-file --batch で中身を読み、ファイルごとの行数（文字でなければ null）を返す */
async function readLineCounts(root: string, blobs: string[]): Promise<Map<string, number | null>> {
  const counts = new Map<string, number | null>();
  if (blobs.length === 0) return counts;
  const child = spawn("git", ["-C", root, "cat-file", "--batch"], { stdio: ["pipe", "pipe", "inherit"] });
  const chunks: Buffer[] = [];
  child.stdout.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`git cat-file が失敗しました（${code}）`))));
  });
  child.stdin.end(blobs.join("\n") + "\n");
  await done;
  const out = Buffer.concat(chunks);
  // 1件ごとに「<sha> blob <バイト数>\n<中身>\n」
  let at = 0;
  for (const blob of blobs) {
    const headerEnd = out.indexOf(0x0a, at);
    const [sha, type, size] = out.subarray(at, headerEnd).toString().split(" ");
    if (sha !== blob || type !== "blob") throw new Error(`git cat-file の出力が読めません：${out.subarray(at, headerEnd).toString()}`);
    const start = headerEnd + 1;
    const end = start + Number(size);
    counts.set(blob, countLines(out.subarray(start, end)));
    at = end + 1;
  }
  return counts;
}

async function main(): Promise<void> {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: dirname(fileURLToPath(import.meta.url)), encoding: "utf8" }).trim();
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 1 << 30 });
  const days = lastCommitPerDay(git("log", "--format=%cd %h", "--date=format-local:%Y-%m-%d"));
  const lineCounts = new Map<string, number | null>();
  const rows: { date: string; commit: string; totals: Totals }[] = [];
  for (const [i, { date, commit }] of days.entries()) {
    process.stdout.write(`\r${date}（${i + 1}/${days.length}）を数えています…`);
    const files: { blob: string; category: Category }[] = [];
    for (const entry of git("ls-tree", "-r", "-z", commit).split("\0")) {
      // 「<mode> <type> <sha>\t<path>」
      const tab = entry.indexOf("\t");
      if (tab < 0) continue;
      const [, type, blob] = entry.slice(0, tab).split(" ");
      const category = classify(entry.slice(tab + 1));
      if (type === "blob" && blob && category) files.push({ blob, category });
    }
    const unread = [...new Set(files.map((f) => f.blob))].filter((b) => !lineCounts.has(b));
    for (const [blob, lines] of await readLineCounts(root, unread)) lineCounts.set(blob, lines);
    const totals = Object.fromEntries(CATEGORIES.map((c) => [c.id, { files: 0, lines: 0 }])) as Totals;
    for (const f of files) {
      const lines = lineCounts.get(f.blob);
      if (lines === null || lines === undefined) continue;
      totals[f.category].files++;
      totals[f.category].lines += lines;
    }
    rows.push({ date, commit, totals });
  }
  const out = `${root}/memo/stats.csv`;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, toCsv(rows));
  process.stdout.write(`\r${days.length}日分を ${out} に書きました\n`);
  const last = rows.at(-1);
  if (last) console.log(`${last.date}：` + CATEGORIES.map((c) => `${c.label} ${last.totals[c.id].files}ファイル・${last.totals[c.id].lines}行`).join("、"));
}

if (import.meta.main) {
  main().catch((e: unknown) => {
    console.error(`\n数えられませんでした：${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
