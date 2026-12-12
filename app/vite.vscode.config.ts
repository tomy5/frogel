import { defineConfig } from "vite";

// Frogel の VS Code 拡張（src/vscode/extension.ts）を、VS Code が読む1つの CommonJS の .js（dist-vscode/extension.cjs）にまとめる。
// vscode と Node の機能は VS Code が渡すので入れない。言語の文言（i18n）は4言語とも入れる。
// マクロを動かすコマンド（dist-cli/frogel.js）は、scripts/vscodePackage.ts が隣に写す
export default defineConfig({
  logLevel: "warn",
  // アプリの public/（アイコン・フォントなど）は写さない
  publicDir: false,
  build: {
    ssr: "src/vscode/extension.ts",
    outDir: "dist-vscode",
    emptyOutDir: true,
    // VS Code の中の Node（拡張を動かすほう）。マクロは外の Node 25 以上で動かすので、ここは古めでよい
    target: "node20",
    minify: false,
    rollupOptions: {
      external: ["vscode"],
      output: { entryFileNames: "extension.cjs", format: "cjs", inlineDynamicImports: true },
    },
  },
});
