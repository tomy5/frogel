import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";

/**
 * Service Worker（src/pwa/sw.js）を、そのビルドのファイルの一覧と版を入れて dist/sw.js として書き出す。
 * 一覧があるので、入れたときに計算エンジンの Worker も含めて確実に取り置ける。
 * 依存ライブラリ（vite-plugin-pwa など）を増やさないよう、ここで自前で行う
 */
function serviceWorker(): Plugin {
  return {
    name: "frogel-service-worker",
    apply: "build",
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle).filter((file) => !file.endsWith(".map") && file !== "index.html");
      // public の中のフォルダ（fonts など）の中のファイルも入れる
      const fromPublic = (readdirSync("public", { recursive: true }) as string[])
        .map((file) => file.split(sep).join("/"))
        .filter((file) => !file.split("/").some((part) => part.startsWith(".")) && statSync(`public/${file}`).isFile());
      const files = [...new Set([...built, ...fromPublic])].sort();
      const version = createHash("sha256").update(files.join("\n")).digest("hex").slice(0, 12);
      // 印（__PRECACHE__・__VERSION__）は sw.js の中に1つずつだけ書く
      const source = readFileSync("src/pwa/sw.js", "utf-8")
        .replace("__PRECACHE__", JSON.stringify(files))
        .replace("__VERSION__", JSON.stringify(version));
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

/**
 * 紹介ページ（../docs/about/、英語版は about/en/）と、そこで使う画面の写真（../docs/images/）と動画（../docs/videos/）、試すためのサンプルを、
 * ビルドした場所の about/・images/・videos/・samples/ に写す（https://tomy5.github.io/frogel/about/ で見られるように）。アプリではないので、
 * Service Worker の取り置きの一覧には入れない（書き出したあとに写すので、一覧を作るときには見えない）
 */
/** 紹介ページからダウンロードできるサンプル（../samples/ の中の場所） */
/** 公開の場所の samples/ に写すサンプル（リポジトリの samples/ からの場所 → 公開の場所の samples/ からの場所）。
 * リポジトリではフォルダを分けているが、公開の場所では前からのリンクが切れないよう、置き場所を変えない */
const INTRO_SAMPLES: readonly [string, string][] = [
  ["csv/01_売上_基本.csv", "01_売上_基本.csv"],
  ["csv/14_長い文章.csv", "14_長い文章.csv"],
  ["frogel/15_数式.frogel", "15_数式.frogel"],
  ["large/売上_10万行.csv", "large/売上_10万行.csv"],
];

/** ハンドブックのページ：使い方・設計思想と決めたこと・企業で使うとき */
const HANDBOOK_PAGES = ["index.html", "philosophy.html", "enterprise.html"];

function introSite(): Plugin {
  let outDir = "dist";
  return {
    name: "frogel-intro-site",
    apply: "build",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    writeBundle() {
      cpSync("../docs/about", join(outDir, "about"), { recursive: true });
      cpSync("../docs/images", join(outDir, "images"), { recursive: true });
      // 動画（mp4）は git に入れず、GitHub の Releases の media に置く。公開版のビルド（pages.yml）が先に取ってくる。手元になければ写さない
      cpSync("../docs/videos", join(outDir, "videos"), { recursive: true });
      // ハンドブックの3つのページと見た目（CSS）も docs/ に載せる（情シスなどにリンク1つで渡せるように）。写真は紹介ページと同じ images/ を使う
      mkdirSync(join(outDir, "docs"), { recursive: true });
      for (const page of HANDBOOK_PAGES) {
        writeFileSync(join(outDir, "docs", page), readFileSync(join("../docs", page), "utf-8").replaceAll('src="images/', 'src="../images/').replaceAll('href="images/', 'href="../images/'));
      }
      cpSync("../docs/handbook.css", join(outDir, "docs", "handbook.css"));
      // 紹介ページからダウンロードして試せるサンプル（同じ場所から配ると、押しただけでダウンロードになる）。
      // 10万行のサンプル（18MB）は git に入れず、なければここで作る（乱数の種を固定しているので毎回同じ中身。2026-12-11）
      execFileSync(process.execPath, ["scripts/gen-csv.ts", "100000", "../samples/large/売上_10万行.csv", "--if-missing"], { stdio: "ignore" });
      for (const [from, to] of INTRO_SAMPLES) cpSync(join("../samples", from), join(outDir, "samples", to));
    },
  };
}

/**
 * Content-Security-Policy（ビルドしたアプリだけ。開発中の Vite はページの中にスクリプトを入れるので付けない）。
 * 通信・スクリプト・Worker・フォント・画像は、アプリを置いた場所（'self'）からだけにする。データを外へ送らないことを、
 * ブラウザにも守らせるため（2026-12-10）。GitHub Pages ではレスポンスのヘッダーを付けられないので <meta> で付ける。
 * 画像の blob: は貼り付けた画像などのため、data: は SVG の中の小さな絵のため。スタイルは React の style（CSSOM）だけで、
 * ページの中の <style> は使わない
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");

function contentSecurityPolicy(): Plugin {
  return {
    name: "frogel-csp",
    apply: "build",
    // 文字コードの宣言のすぐ後（それより後のスクリプト・スタイルにかかる）
    transformIndexHtml: (html) => {
      const charset = '<meta charset="UTF-8" />';
      if (!html.includes(charset)) throw new Error("index.html に文字コードの宣言がありません");
      return html.replace(charset, `${charset}\n    <meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}" />`);
    },
  };
}

/**
 * 配るアプリに入るライブラリ（package-lock.json で開発用でないもの）のライセンスの全文を、licenses.txt にまとめる。
 * MIT・BSD などは、配るものに著作権の表示とライセンスの文を付ける決まりなので。ヘルプの「Frogel について」から開く
 */
function licensesText(): string {
  const lock = JSON.parse(readFileSync("package-lock.json", "utf-8")) as {
    packages: Record<string, { version?: string; license?: string; dev?: boolean }>;
  };
  const sections = Object.entries(lock.packages)
    .filter(([path, info]) => path.startsWith("node_modules/") && !info.dev)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, info]) => {
      const files = readdirSync(path)
        .filter((file) => /^(licen[sc]e|notice|third-party-notices)/i.test(file))
        .sort();
      const texts = files.map((file) => readFileSync(`${path}/${file}`, "utf-8").trim());
      return [`${path.slice("node_modules/".length)} ${info.version}（${info.license}）`, "=".repeat(60), ...texts].join("\n\n");
    });
  const head = [
    "Frogel",
    "Copyright 2026 tomy5",
    "Apache License 2.0 で公開しています（https://www.apache.org/licenses/LICENSE-2.0）。",
    "",
    "Frogel には、次のライブラリとフォントが入っています。それぞれのライセンスの全文を載せます。",
  ].join("\n");
  // アプリに入れたフォント（public/fonts）
  const fonts = [
    ["Noto Sans Mono（SIL Open Font License 1.1。Google Fonts から。public/fonts/NotoSansMono-*.woff2）", "=".repeat(60), readFileSync("public/fonts/OFL.txt", "utf-8").trim()].join("\n\n"),
  ];
  return [head, ...sections, ...fonts].join("\n\n\n") + "\n";
}

function licenses(): Plugin {
  return {
    name: "frogel-licenses",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "licenses.txt", source: licensesText() });
    },
    configureServer(server) {
      server.middlewares.use("/licenses.txt", (_req, res) => {
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(licensesText());
      });
    },
  };
}

/** アプリの版・ビルドしたコミット・ビルドした日（src/app/build.d.ts）。ヘルプの「Frogel について」に出す */
function buildInfo() {
  let commit = "";
  try {
    commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    // git のない所でのビルド（zip を展開してビルドし直したときなど）は、コミットを出さない
  }
  const version = (JSON.parse(readFileSync("package.json", "utf-8")) as { version: string }).version;
  // その版そのもののビルドか（今のコミットにタグ v0.4.0 が付いているか、タグのコミットからアプリのコードが変わっていないか）。
  // 違えば、そのあとの変更を含むビルド。文書だけを直した push では番号を上げないので、app/ の中（app/docs を除く）だけを比べる。
  // git がなければ分からないので、その版とみなす（番号だけを出す）
  let released = commit === "";
  try {
    const tags = execFileSync("git", ["tag", "--points-at", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    released ||= tags.split("\n").some((t) => t.trim() === `v${version}`);
  } catch {
    // タグを読めなければ、そのあとのビルドとして出す
  }
  if (!released && commit !== "") {
    try {
      // 違いがなければ 0 で終わる。違いがあるか、タグがなければ例外になる
      execFileSync("git", ["diff", "--quiet", `v${version}`, "HEAD", "--", ".", ":(exclude)docs"], { stdio: "ignore" });
      released = true;
    } catch {
      // 変わっている（またはタグのコミットがない）ので、そのあとのビルドとして出す
    }
  }
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return { version, commit, date, released };
}

export default defineConfig({
  define: { __APP_BUILD__: JSON.stringify(buildInfo()) },
  // 置く場所のパスによらず動くよう、相対パスでビルドする（GitHub Pages の /frogel/ にも、社内のサーバーの
  // /tools/frogel/ のような途中のパスにも、同じビルドをそのまま置ける。2026-12-10）
  base: "./",
  // licenses は serviceWorker より先に置く（licenses.txt も取り置く一覧に入れるため）
  plugins: [react(), contentSecurityPolicy(), licenses(), serviceWorker(), introSite()],
  worker: {
    format: "es",
  },
  test: {
    include: ["src/**/*.test.ts", "tests/unit/**/*.test.ts"],
    environment: "node",
    benchmark: {
      include: ["bench/**/*.bench.ts"],
    },
  },
});
