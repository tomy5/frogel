import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// 文書に書いたものが実際にあるかを確かめる：npm のコマンド、ページの中のリンク、ほかのファイルとその見出しへのリンク、画像。
// コマンドは動かさず、名前が package.json にあるかだけを見る。https:// のリンクは見に行かない。
// 見つからないものは「ファイル：もの」の形で並べて落とす

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

/** 動画は git に入れず、公開版のビルドが Releases から取ってくるので、手元や CI にはないことがある */
const NOT_IN_GIT = /^docs\/videos\//;

/** 文書に書いた npm run のコマンドのうち、package.json にないもの */
function missingScripts(file: string, text: string, scripts: readonly string[]): string[] {
  const names = [...text.matchAll(/npm run ([a-z][a-z0-9:-]*)/g)].map((m) => m[1]!);
  return [...new Set(names)].filter((name) => !scripts.includes(name)).map((name) => `${file}：npm run ${name}`);
}

/** GitHub が見出しに付ける id（記号を除き、空白を - にする） */
const slug = (heading: string) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replaceAll(" ", "-");

/** 文書の中の、リンクと画像の行き先。コードの中のものは除く */
function targetsOf(file: string, text: string): string[] {
  if (file.endsWith(".html")) {
    const html = text.replace(/<(script|style)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/g, "");
    return [...html.matchAll(/\s(?:href|src|poster)="([^"]+)"/g)].map((m) => m[1]!.replaceAll("&amp;", "&"));
  }
  const prose = text.replace(/^```[\s\S]*?^```/gm, "").replace(/`[^`\n]*`/g, "");
  return [...prose.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!);
}

/** ページの中で、リンクの行き先になれる id */
function idsOf(file: string, text: string): Set<string> {
  if (file.endsWith(".html")) return new Set([...text.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!));
  const prose = text.replace(/^```[\s\S]*?^```/gm, "");
  return new Set([...prose.matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug(m[1]!)));
}

/** リンクの行き先を開く。なければ null。フォルダと、見出しのないファイルは空の文字 */
function open(path: string): string | null {
  const full = join(ROOT, path);
  if (!existsSync(full)) return null;
  return /\.(html|md)$/.test(path) && statSync(full).isFile() ? readFileSync(full, "utf8") : "";
}

/** 行き先のないリンクと、ファイルのない画像 */
function brokenLinks(file: string, text: string, open: (path: string) => string | null): string[] {
  const ids = idsOf(file, text);
  return targetsOf(file, text)
    .filter((target) => {
      if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return false; // https:・mailto:・data: など
      if (target === "#") return false;
      if (target.startsWith("#")) return !ids.has(decodeURIComponent(target.slice(1)));
      const path = join(dirname(file), decodeURIComponent(target.replace(/[?#].*$/, "")));
      if (NOT_IN_GIT.test(path)) return false;
      const to = open(path);
      if (to === null) return true;
      const hash = target.split("#")[1];
      return !!hash && !idsOf(path, to).has(decodeURIComponent(hash));
    })
    .map((target) => `${file}：${target}`);
}

const scriptsOf = (path: string) => Object.keys((JSON.parse(read(path)) as { scripts: Record<string, string> }).scripts);
const APP = scriptsOf("app/package.json");
const TOP = scriptsOf("package.json");

describe("文書に書いたコマンドがある", () => {
  // README は一番上の場所、ほかは app/ の中で打つコマンドを書く
  it("README.md のコマンドは、一番上の場所で打てる", () => {
    expect(missingScripts("README.md", read("README.md"), TOP)).toEqual([]);
  });

  it.each(["app/README.md", "samples/README.md", "samples/macros/README.md", "CLAUDE.md", "docs/index.html", "docs/philosophy.html", "docs/enterprise.html"])("%s のコマンドは、app/ の中で打てる", (file) => {
    // setup だけは、一番上の場所から入れるときのコマンドとして書いている
    expect(missingScripts(file, read(file), [...APP, "setup"])).toEqual([]);
  });

  it("一番上の場所のコマンドは、app/ の同じ名前のコマンドへ中継する", () => {
    const top = (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts;
    expect(missingScripts("package.json", Object.values(top).join("\n").replaceAll("npm --prefix app run", "npm run"), APP)).toEqual([]);
  });

  it("ないコマンドを、ファイルの名前と一緒に見つける", () => {
    expect(missingScripts("README.md", "`npm run dev`、`npm run docs:video`、`npm run docs:video`", TOP)).toEqual(["README.md：npm run docs:video"]);
  });
});

describe("文書のリンクと画像の行き先がある", () => {
  it.each([
    "README.md",
    "CLAUDE.md",
    "AGENTS.md",
    "app/README.md",
    "app/docs/DESIGN.md",
    "samples/README.md",
    "samples/macros/README.md",
    "docs/CHANGELOG.md",
    "docs/vibe-coding-knowledge.md",
    "docs/vibe-coding-checklist.md",
    "docs/REQUIREMENTS-template.md",
    "docs/CLAUDE-template.md",
    "docs/REVIEW-template.md",
    "docs/RELEASE-checklist.md",
    "docs/index.html",
    "docs/philosophy.html",
    "docs/enterprise.html",
    "docs/about/index.html",
    "docs/about/en/index.html",
  ])("%s", (file) => {
    expect(brokenLinks(file, read(file), open)).toEqual([]);
  });

  it("行き先のないリンクと、ない画像を見つける。外のページ・動画・コードの中のものは見ない", () => {
    const html = '<h2 id="a">A</h2><a href="#a">1</a><a href="#b">2</a><img src="images/no.png"><video src="videos/intro.mp4"></video><a href="https://example.com/x">3</a>';
    expect(brokenLinks("docs/x.html", html, () => null)).toEqual(["docs/x.html：#b", "docs/x.html：images/no.png"]);
    const md = "## 作り（v0.1 のあと）\n[1](#作りv01-のあと) [2](#ない) [3](no.md) [4](yes.md#x) [5](yes.md#y) `[6](code.md)`\n";
    expect(brokenLinks("docs/x.md", md, (path) => (path === "docs/yes.md" ? "# x\n" : null))).toEqual(["docs/x.md：#ない", "docs/x.md：no.md", "docs/x.md：yes.md#y"]);
  });
});
