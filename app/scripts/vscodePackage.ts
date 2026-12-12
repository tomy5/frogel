// Frogel の VS Code 拡張（npm run vscode:package）を作る。
// 1. 拡張（vite.vscode.config.ts）とマクロのコマンド（vite.cli.config.ts）をビルドする
// 2. 拡張の宣言（package.json）・言葉（package.nls*.json）・README と、LICENSE・NOTICE・アイコン・コマンド（frogel.js）をまとめて、
//    app/release/frogel-macro-<版>.vsix を作る（src/vscode/vsix.ts。依存は1つの .js にまとめてあるので、node_modules は入れない）
// 入れ方：code --install-extension app/release/frogel-macro-<版>.vsix
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { deflateRawSync } from "node:zlib";
import { build } from "vite";

const APP = join(import.meta.dirname, "..");
const OUT = join(APP, "dist-vscode");
const version = (JSON.parse(readFileSync(join(APP, "package.json"), "utf-8")) as { version: string }).version;

await build({ configFile: join(APP, "vite.vscode.config.ts"), root: APP });
await build({ configFile: join(APP, "vite.cli.config.ts"), root: APP });

// .vsix を作る部分を、一時的にまとめて読む（エンジンの ZIP は拡張子なしで import しているので、Node でそのままは読めないため）
const work = join(OUT, ".vsix");
await build({
  configFile: false,
  root: APP,
  logLevel: "warn",
  publicDir: false,
  build: { ssr: "src/vscode/vsix.ts", outDir: work, emptyOutDir: true, rollupOptions: { output: { entryFileNames: "vsix.mjs" } } },
});
const { buildVsix, EXTENSION_NAME } = (await import(pathToFileURL(join(work, "vsix.mjs")).href)) as typeof import("../src/vscode/vsix");
rmSync(work, { recursive: true, force: true });

const vsix = join(APP, "release", `${EXTENSION_NAME}-${version}.vsix`);
mkdirSync(join(APP, "release"), { recursive: true });
writeFileSync(
  vsix,
  buildVsix(
    version,
    {
      "extension.cjs": readFileSync(join(OUT, "extension.cjs")),
      "frogel.js": readFileSync(join(APP, "dist-cli", "frogel.js")),
      "icon.png": readFileSync(join(APP, "public", "icon-192.png")),
      "LICENSE.txt": readFileSync(join(APP, "..", "LICENSE")),
      "NOTICE.txt": readFileSync(join(APP, "..", "NOTICE")),
    },
    (data) => deflateRawSync(data),
  ),
);
console.log(`作りました：${vsix}\n入れ方：code --install-extension ${vsix}`);
