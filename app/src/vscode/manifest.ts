// Frogel の VS Code 拡張の宣言（package.json）と、拡張の一覧・設定に出る言葉（package.nls*.json）を作る。
// 言葉は i18n の表（msg.vscode）から作る（VS Code の nls は、既定が英語で、ja・zh-cn・fr を言語ごとのファイルに書く）。
// scripts/vscodePackage.ts が、ビルドのときに使う

import en from "../shared/i18n/en";
import fr from "../shared/i18n/fr";
import { ja } from "../shared/i18n/ja";
import zh from "../shared/i18n/zh";
import type { Messages } from "../shared/i18n";

/** 拡張の名前（.vsix のファイル名にも使う） */
export const EXTENSION_NAME = "frogel-macro";

/** 拡張の宣言。言葉は %キー% で nls から引く */
export function extensionManifest(version: string): Record<string, unknown> {
  return {
    name: EXTENSION_NAME,
    displayName: "%displayName%",
    description: "%description%",
    version,
    publisher: "frogel",
    license: "Apache-2.0",
    repository: { type: "git", url: "https://github.com/tomy5/frogel" },
    icon: "icon.png",
    engines: { vscode: "^1.150.0" },
    categories: ["Debuggers", "Programming Languages"],
    main: "./extension.cjs",
    // 隣のマクロのコマンド（frogel.js）は ES モジュール。書いておかないと、Node が一度 CommonJS として読もうとして警告を出す
    // （拡張の本体は拡張子が .cjs なので、これに左右されない）
    type: "module",
    activationEvents: ["onDebugResolve:frogel", "onDebugInitialConfigurations"],
    contributes: {
      debuggers: [
        {
          type: "frogel",
          label: "%debuggerLabel%",
          languages: ["typescript"],
          configurationAttributes: {
            launch: {
              properties: {
                program: { type: "string", description: "%programDescription%", default: "${file}" },
                book: { type: "string", description: "%bookDescription%" },
                slow: { type: "number", description: "%slowDescription%", minimum: 0, maximum: 60000 },
              },
            },
          },
          initialConfigurations: [{ type: "frogel", request: "launch", name: "%launchName%", program: "${file}" }],
        },
      ],
      configuration: {
        title: "Frogel",
        properties: {
          "frogel.nodePath": { type: "string", default: "", description: "%nodePathDescription%" },
        },
      },
    },
  };
}

const NLS_KEYS = ["displayName", "description", "debuggerLabel", "launchName", "programDescription", "bookDescription", "slowDescription", "nodePathDescription"] as const;

const nlsOf = (m: Messages) => Object.fromEntries(NLS_KEYS.map((k) => [k, m.vscode[k]]));

/** package.nls*.json のファイル名と中身（既定は英語） */
export function extensionNls(): Record<string, Record<string, string>> {
  return {
    "package.nls.json": nlsOf(en),
    "package.nls.ja.json": nlsOf(ja),
    "package.nls.zh-cn.json": nlsOf(zh),
    "package.nls.fr.json": nlsOf(fr),
  };
}

/** .vsix に入れる README（拡張の画面に出る） */
export function extensionReadme(): string {
  return [
    "# Frogel Macros",
    "",
    "Write Frogel macros in TypeScript and run them on a `.frogel` book with F5.",
    "",
    "1. Open a folder, create `my-macro.ts` and write `import type { Book } from \"frogel\";` then `export default function (book: Book): void { … }`.",
    "2. Press F5 (choose “Frogel Macro” the first time), then choose the book. Types are checked first; breakpoints work, and a book open in Frogel (Chrome, Edge) is reloaded after each step.",
    "3. Ctrl+F5 runs without the debugger.",
    "",
    "Requires Node 25 or later (set `frogel.nodePath` if `node` is not on the PATH). Macros run without network access and can only write to the book.",
    "",
    "---",
    "",
    "# Frogel マクロ",
    "",
    "TypeScript で Frogel のマクロを書き、F5 で `.frogel` のブックに対して動かします。",
    "",
    "1. フォルダを開いて `督促.ts` などを作り、`import type { Book } from \"frogel\";` と `export default function (book: Book): void { … }` を書きます。",
    "2. F5 を押し（初めてのときはデバッガーの選択で「Frogel マクロ」）、ブックを選びます。型を確かめてから動き、ブレークポイントで止められます。Frogel（Chrome・Edge）で開いているブックは、1手ごとに読み直されます。",
    "3. Ctrl+F5 では、デバッガーなしで動かします。",
    "",
    "Node 25 以上が要ります（PATH に node がなければ、設定 `frogel.nodePath` に場所を書きます）。マクロは通信のできない環境で動き、書けるのはブックだけです。",
    "",
  ].join("\n");
}
