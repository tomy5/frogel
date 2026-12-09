import { createHash } from "node:crypto";
import { cpSync, readdirSync, readFileSync, statSync } from "node:fs";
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
    name: "inoshika-service-worker",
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
 * 紹介ページ（../docs/about/、英語版は about/en/）と、そこで使う画面の写真（../docs/images/）、試すためのサンプルを、
 * ビルドした場所の about/・images/・samples/ に写す（https://tomy5.github.io/inoshika/about/ で見られるように）。アプリではないので、
 * Service Worker の取り置きの一覧には入れない（書き出したあとに写すので、一覧を作るときには見えない）
 */
/** 紹介ページからダウンロードできるサンプル（../samples/ の中の場所） */
const INTRO_SAMPLES = ["01_売上_基本.csv", "14_長い文章.csv", "15_数式.ishk", "large/売上_10万行.csv"];

function introSite(): Plugin {
  let outDir = "dist";
  return {
    name: "inoshika-intro-site",
    apply: "build",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    writeBundle() {
      cpSync("../docs/about", join(outDir, "about"), { recursive: true });
      cpSync("../docs/images", join(outDir, "images"), { recursive: true });
      // 紹介ページからダウンロードして試せるサンプル（同じ場所から配ると、押しただけでダウンロードになる）
      for (const file of INTRO_SAMPLES) cpSync(join("../samples", file), join(outDir, "samples", file));
    },
  };
}

/**
 * 配るアプリに入るライブラリ（package-lock.json で開発用でないもの）のライセンスの全文を、licenses.txt にまとめる。
 * MIT・BSD などは、配るものに著作権の表示とライセンスの文を付ける決まりなので。ヘルプの「INOSHIKA について」から開く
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
    "INOSHIKA",
    "Copyright 2026 tomy5",
    "Apache License 2.0 で公開しています（https://www.apache.org/licenses/LICENSE-2.0）。",
    "",
    "INOSHIKA には、次のライブラリとフォントが入っています。それぞれのライセンスの全文を載せます。",
  ].join("\n");
  // アプリに入れたフォント（public/fonts）
  const fonts = [
    ["Noto Sans Mono（SIL Open Font License 1.1。Google Fonts から。public/fonts/NotoSansMono-*.woff2）", "=".repeat(60), readFileSync("public/fonts/OFL.txt", "utf-8").trim()].join("\n\n"),
  ];
  return [head, ...sections, ...fonts].join("\n\n\n") + "\n";
}

function licenses(): Plugin {
  return {
    name: "inoshika-licenses",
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

export default defineConfig({
  // 公開する場所のパス。GitHub Pages（https://tomy5.github.io/inoshika/）へ載せるときは BASE_PATH=/inoshika/ でビルドする。
  // 開発・テストでは "/"
  base: process.env.BASE_PATH ?? "/",
  // licenses は serviceWorker より先に置く（licenses.txt も取り置く一覧に入れるため）
  plugins: [react(), licenses(), serviceWorker(), introSite()],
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
