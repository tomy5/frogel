// コードの量の推移を数える。git の履歴から、コミットごとに、その時点のファイル数と行数を分類ごとに数え、
// memo/stats.csv（git に入れない）に書く。作業中のファイルには触れず、git から直接読む（取り出し・ブランチの切り替えはしない）。
//
//   npm run stats
//
// 決めたこと（2026-12-10 に開発者が決めた）：
// - 行数は空行（空白だけの行も）を数えない
// - *.test.ts(x) は置き場所によらず「単体テスト」に数え、engine などには入れない
// - docs は docs/ と app/docs/ をまとめる。写真などの文字でないファイルは、どの分類でも数えない
// - どの分類にも入らないファイル（app/src/main.tsx、app/src/pwa/、app/tests/perf など）は数えない
// - 1コミットを1行にし、古い順に並べる。日時はコミットした時刻（committer date）を、この PC の時刻で書く（2026-12-12 に開発者が決めた。前は日ごとに、その日の最後のコミットだけ）
// - 言語別の列も足す（拡張子で見分ける。.ts と .tsx はまとめて TypeScript）。数えるのは分類に入るファイルだけで、分類の合計と言語の合計は同じになる
// - SVG は絵なので、分類でも言語でも数えない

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
  { id: "cli", label: "cli" },
  { id: "vscode", label: "vscode" },
  { id: "macro", label: "macro" },
  { id: "unit", label: "単体テスト" },
  { id: "e2e", label: "E2E" },
  { id: "docs", label: "docs" },
] as const;

export type Category = (typeof CATEGORIES)[number]["id"];

/** 言語。CSV では分類の列の後ろに、この順で並べる。表にない拡張子の文字のファイルは「その他」 */
export const LANGUAGES = [
  { id: "typescript", label: "TypeScript", extensions: ["ts", "tsx"] },
  { id: "javascript", label: "JavaScript", extensions: ["js", "mjs"] },
  { id: "css", label: "CSS", extensions: ["css"] },
  { id: "html", label: "HTML", extensions: ["html"] },
  { id: "markdown", label: "Markdown", extensions: ["md"] },
  { id: "other", label: "その他", extensions: [] },
] as const;

export type Language = (typeof LANGUAGES)[number]["id"];

/** パスの拡張子から言語を決める */
export function languageOf(path: string): Language {
  const extension = /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
  return LANGUAGES.find((l) => (l.extensions as readonly string[]).includes(extension))?.id ?? "other";
}

/** リポジトリの一番上から見たパスの分類。どれにも入らなければ null（SVG は絵なので数えない） */
export function classify(path: string): Category | null {
  if (/\.svg$/i.test(path)) return null;
  if (path.startsWith("app/tests/unit/") || (path.startsWith("app/src/") && /\.test\.tsx?$/.test(path))) return "unit";
  if (path.startsWith("app/tests/e2e/")) return "e2e";
  for (const dir of ["engine", "grid", "app", "shared", "cli", "vscode", "macro"] as const) {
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

/** git log の「日付 時刻 コミット」の行（新しい順）を、古い順に並べる。同じ秒のコミットがあるので、日時では並べ替えず git の順を逆にする */
export function parseCommits(log: string): { time: string; commit: string }[] {
  const commits: { time: string; commit: string }[] = [];
  for (const line of log.split("\n")) {
    const [date, time, commit] = line.trim().split(" ");
    if (date && time && commit) commits.push({ time: `${date} ${time}`, commit });
  }
  return commits.reverse();
}

type Count = { files: number; lines: number };
/** 1コミット分の数。分類ごとと言語ごと（数えるファイルは同じなので、合計は同じになる） */
export type CommitCounts = { time: string; commit: string; categories: Record<Category, Count>; languages: Record<Language, Count> };

/** CSV の文字列（BOM 付き。Excel でも文字化けしないように）。分類の列のあとに言語の列 */
export function toCsv(rows: CommitCounts[]): string {
  const groups = [...CATEGORIES.map((c) => ({ label: c.label, get: (r: CommitCounts) => r.categories[c.id] })), ...LANGUAGES.map((l) => ({ label: l.label, get: (r: CommitCounts) => r.languages[l.id] }))];
  const header = ["日時", "コミット", ...groups.flatMap((g) => [`${g.label} ファイル数`, `${g.label} 行数`])];
  const body = rows.map((r) => [r.time, r.commit, ...groups.flatMap((g) => [String(g.get(r).files), String(g.get(r).lines)])]);
  return "\uFEFF" + [header, ...body].map((cells) => cells.join(",")).join("\r\n") + "\r\n";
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
  const commits = parseCommits(git("log", "--format=%cd %h", "--date=format-local:%Y-%m-%d %H:%M:%S"));
  const lineCounts = new Map<string, number | null>();
  const rows: CommitCounts[] = [];
  for (const [i, { time, commit }] of commits.entries()) {
    process.stdout.write(`\r${time}（${i + 1}/${commits.length}）を数えています…`);
    const files: { blob: string; category: Category; language: Language }[] = [];
    for (const entry of git("ls-tree", "-r", "-z", commit).split("\0")) {
      // 「<mode> <type> <sha>\t<path>」
      const tab = entry.indexOf("\t");
      if (tab < 0) continue;
      const [, type, blob] = entry.slice(0, tab).split(" ");
      const path = entry.slice(tab + 1);
      const category = classify(path);
      if (type === "blob" && blob && category) files.push({ blob, category, language: languageOf(path) });
    }
    const unread = [...new Set(files.map((f) => f.blob))].filter((b) => !lineCounts.has(b));
    for (const [blob, lines] of await readLineCounts(root, unread)) lineCounts.set(blob, lines);
    const categories = Object.fromEntries(CATEGORIES.map((c) => [c.id, { files: 0, lines: 0 }])) as Record<Category, Count>;
    const languages = Object.fromEntries(LANGUAGES.map((l) => [l.id, { files: 0, lines: 0 }])) as Record<Language, Count>;
    for (const f of files) {
      const lines = lineCounts.get(f.blob);
      if (lines === null || lines === undefined) continue;
      for (const count of [categories[f.category], languages[f.language]]) {
        count.files++;
        count.lines += lines;
      }
    }
    rows.push({ time, commit, categories, languages });
  }
  const out = `${root}/memo/stats.csv`;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, toCsv(rows));
  process.stdout.write(`\r${commits.length}コミット分を ${out} に書きました\n`);
  const last = rows.at(-1);
  if (last) {
    const show = (label: string, c: Count) => `${label} ${c.files}ファイル・${c.lines}行`;
    console.log(`${last.time}：` + CATEGORIES.map((c) => show(c.label, last.categories[c.id])).join("、"));
    console.log(`言語別：` + LANGUAGES.map((l) => show(l.label, last.languages[l.id])).join("、"));
  }
}

if (import.meta.main) {
  main().catch((e: unknown) => {
    console.error(`\n数えられませんでした：${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
