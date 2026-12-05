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
    name: "sheetless-service-worker",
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

export default defineConfig({
  // 公開する場所のパス。GitHub Pages（https://tomy5.github.io/sheetless/）へ載せるときは BASE_PATH=/sheetless/ でビルドする。
  // 開発・テストでは "/"
  base: process.env.BASE_PATH ?? "/",
  plugins: [react(), serviceWorker()],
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
