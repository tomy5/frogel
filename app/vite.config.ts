import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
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
      const fromPublic = readdirSync("public").filter((file) => !file.startsWith("."));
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
    "INOSHIKA には、次のライブラリが入っています。それぞれのライセンスの全文を載せます。",
  ].join("\n");
  return [head, ...sections].join("\n\n\n") + "\n";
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
  plugins: [react(), licenses(), serviceWorker()],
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
