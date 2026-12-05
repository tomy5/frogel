import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // 公開する場所のパス。GitHub Pages（https://tomy5.github.io/sheetless/）へ載せるときは BASE_PATH=/sheetless/ でビルドする。
  // 開発・テストでは "/"
  base: process.env.BASE_PATH ?? "/",
  plugins: [react()],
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
