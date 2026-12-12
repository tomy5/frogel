// Frogel の VS Code 拡張（npm run vscode:package）を作る。
// 1. 拡張（vite.vscode.config.ts）とマクロのコマンド（vite.cli.config.ts）をビルドする
// 2. dist-vscode/ に、拡張の宣言（package.json）・言葉（package.nls*.json）・README・LICENSE・NOTICE・アイコン・コマンド（frogel.js）を並べる
//    （宣言と言葉は src/vscode/manifest.ts から作る。その .ts は Vite でまとめてから読む）
// 3. vsce で app/release/frogel-macro-<版>.vsix を作る。依存は1つの .js にまとめてあるので、node_modules は入れない
// 入れ方：code --install-extension app/release/frogel-macro-<版>.vsix
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";

const APP = join(import.meta.dirname, "..");
const OUT = join(APP, "dist-vscode");
const version = (JSON.parse(readFileSync(join(APP, "package.json"), "utf-8")) as { version: string }).version;

await build({ configFile: join(APP, "vite.vscode.config.ts"), root: APP });
await build({ configFile: join(APP, "vite.cli.config.ts"), root: APP });

// 宣言と言葉を作る部分を、一時的にまとめて読む
const work = join(OUT, ".manifest");
await build({
  configFile: false,
  root: APP,
  logLevel: "warn",
  publicDir: false,
  build: { ssr: "src/vscode/manifest.ts", outDir: work, emptyOutDir: true, rollupOptions: { output: { entryFileNames: "manifest.mjs" } } },
});
const manifest = (await import(pathToFileURL(join(work, "manifest.mjs")).href)) as typeof import("../src/vscode/manifest");
rmSync(work, { recursive: true, force: true });

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
writeFileSync(join(OUT, "package.json"), json(manifest.extensionManifest(version)));
for (const [name, nls] of Object.entries(manifest.extensionNls())) writeFileSync(join(OUT, name), json(nls));
writeFileSync(join(OUT, "README.md"), manifest.extensionReadme());
copyFileSync(join(APP, "..", "LICENSE"), join(OUT, "LICENSE"));
copyFileSync(join(APP, "..", "NOTICE"), join(OUT, "NOTICE"));
copyFileSync(join(APP, "public", "icon-192.png"), join(OUT, "icon.png"));
copyFileSync(join(APP, "dist-cli", "frogel.js"), join(OUT, "frogel.js"));
// vsce が除くファイルの一覧（ビルドで作ったものだけを入れる）
writeFileSync(join(OUT, ".vscodeignore"), ".manifest/**\n");

mkdirSync(join(APP, "release"), { recursive: true });
const vsix = join(APP, "release", `${manifest.EXTENSION_NAME}-${version}.vsix`);
const vsce = join(APP, "node_modules", "@vscode", "vsce", "vsce");
execFileSync(process.execPath, [vsce, "package", "--no-dependencies", "--allow-missing-repository", "--out", vsix], { cwd: OUT, stdio: "inherit" });
console.log(`作りました：${vsix}\n入れ方：code --install-extension ${vsix}`);
