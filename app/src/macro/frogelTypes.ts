// マクロを書くフォルダに置くファイル：API の型（frogel.d.ts）、ブックの表と列の型（book.d.ts）、
// VS Code 用の tsconfig.json・package.json と、はじめの例のマクロ。
// 型の確かめ（cli/frogel.ts）でも、ここで作る型を使う（フォルダの中の写しは VS Code に見せるためのもの）

import type { ColumnMeta } from "../shared/schema";
import { msg } from "../shared/i18n";
import type { Workbook } from "../engine/workbook";

/** マクロの API の番号。API の形を変えたら上げる（どの API に合わせて書いたかを確かめるため） */
export const MACRO_API_VERSION = 1;

/** 型定義のファイルの1行目に書く印（API の番号を読み取る） */
export const API_MARK = "// frogel-macro-api:";

export function apiVersionOf(dts: string): number | null {
  const first = dts.split("\n", 1)[0] ?? "";
  if (!first.startsWith(API_MARK)) return null;
  const n = Number(first.slice(API_MARK.length).trim());
  return Number.isInteger(n) ? n : null;
}

/** 説明の文（/** … *\/）。行の途中の「*\/」で閉じないようにする */
const doc = (text: string, indent = "  ") => `${indent}/** ${text.replaceAll("*/", "*\\/")} */\n`;

/**
 * マクロの API の型（frogel.d.ts）。説明は今の言語で書く。
 * ColumnFor は [V] extends […] の形にする（V extends … だと、選択肢の列の型 "東京" | "大阪" が1つずつに分かれ、
 * setValues に選択肢の名前の配列を渡せなくなるため。2026-12-12 にサンプルのマクロで見つけた）
 */
export function frogelDts(): string {
  const d = msg.macroTypes;
  return (
    `${API_MARK} ${MACRO_API_VERSION}\n` +
    `// ${d.generated}\n\n` +
    `declare module "frogel" {\n` +
    doc(d.dateText) +
    `  type DateText = string;\n` +
    doc(d.datetimeText) +
    `  type DatetimeText = string;\n` +
    `  type Value = number | string | boolean | null;\n` +
    doc(d.computed) +
    `  interface Computed<T> {\n    readonly __computed: T;\n  }\n` +
    doc(d.tables) +
    `  interface Tables {}\n` +
    `  type TableName = keyof Tables & string;\n` +
    `  type ColumnFor<V> = [V] extends [Computed<infer T>] ? ComputedColumn<T> : Column<V>;\n\n` +
    doc(d.column) +
    `  interface Column<T> {\n` +
    `    readonly name: string;\n` +
    `    readonly computed: false;\n` +
    doc(d.values, "    ") +
    `    values(): (T | null)[];\n` +
    doc(d.setValues, "    ") +
    `    setValues(values: readonly (T | null)[]): void;\n` +
    `  }\n\n` +
    doc(d.computedColumn) +
    `  interface ComputedColumn<T> {\n` +
    `    readonly name: string;\n` +
    `    readonly computed: true;\n` +
    doc(d.values, "    ") +
    `    values(): (T | null)[];\n` +
    `  }\n\n` +
    `  interface SortKey<K extends string> {\n    column: K;\n` +
    doc(d.direction, "    ") +
    `    direction?: "asc" | "desc";\n  }\n\n` +
    doc(d.table) +
    `  interface Table<C = Record<string, Value>> {\n` +
    `    readonly name: string;\n` +
    doc(d.rowCount, "    ") +
    `    readonly rowCount: number;\n` +
    `    readonly columnNames: (keyof C & string)[];\n` +
    doc(d.columnMethod, "    ") +
    `    column<K extends keyof C & string>(name: K): ColumnFor<C[K]>;\n` +
    doc(d.rowsWhere, "    ") +
    `    rowsWhere(test: (row: number) => boolean): number[];\n` +
    doc(d.addRows, "    ") +
    `    addRows(count: number): void;\n` +
    doc(d.deleteRows, "    ") +
    `    deleteRows(rows: readonly number[]): void;\n` +
    doc(d.sort, "    ") +
    `    sort(keys: readonly SortKey<keyof C & string>[]): void;\n` +
    doc(d.replaceRows, "    ") +
    `    replaceRows<S>(source: Table<S>, rows: readonly number[], columns: readonly (keyof C & keyof S & string)[]): void;\n` +
    `  }\n\n` +
    `  type ColumnType = "text" | "number" | "currency" | "date" | "datetime" | "boolean" | "choice";\n\n` +
    `  interface NewColumn {\n    name: string;\n    type: ColumnType;\n` +
    doc(d.currency, "    ") +
    `    currency?: "JPY" | "USD" | "EUR";\n` +
    doc(d.choices, "    ") +
    `    choices?: readonly string[];\n  }\n\n` +
    doc(d.book) +
    `  interface Book {\n` +
    `    readonly tableNames: TableName[];\n` +
    doc(d.tableMethod, "    ") +
    `    table<N extends TableName>(name: N): Table<Tables[N]>;\n` +
    doc(d.addTable, "    ") +
    `    addTable(name: string, columns: readonly NewColumn[]): Table;\n` +
    `  }\n\n` +
    doc(d.macro) +
    `  type Macro = (book: Book) => void;\n` +
    `}\n\n` +
    doc(d.console, "") +
    `declare var console: {\n  log(...values: unknown[]): void;\n  error(...values: unknown[]): void;\n};\n`
  );
}

const key = (name: string) => JSON.stringify(name);

function valueType(meta: ColumnMeta): string {
  switch (meta.type) {
    case "text":
      return "string";
    case "number":
    case "currency":
      return "number";
    case "boolean":
      return "boolean";
    case "date":
      return "DateText";
    case "datetime":
      return "DatetimeText";
    case "choice":
      return meta.options.length === 0 ? "string" : meta.options.map((o) => key(o.label)).join(" | ");
  }
}

/** ブックの表と列の型（book.d.ts）。表や列を変えたら作り直す */
export function bookDts(wb: Pick<Workbook, "tables">): string {
  const tables = wb.tables.map((t) => {
    const columns = t.columns.map((c) => {
      const type = valueType(c.meta);
      return `      ${key(c.meta.name)}: ${c.meta.formula !== undefined ? `Computed<${type}>` : type};\n`;
    });
    return `    ${key(t.name)}: {\n${columns.join("")}    };\n`;
  });
  return (
    `${API_MARK} ${MACRO_API_VERSION}\n` +
    `// ${msg.macroTypes.bookGenerated}\n\n` +
    `declare module "frogel" {\n  interface Tables {\n${tables.join("")}  }\n}\n`
  );
}

/** 型を確かめるときの決まり（VS Code 用の tsconfig.json と、コマンドで確かめるときの両方で使う） */
export const COMPILER_OPTIONS = {
  strict: true,
  noUncheckedIndexedAccess: true,
  erasableSyntaxOnly: true,
  verbatimModuleSyntax: true,
  allowImportingTsExtensions: true,
  module: "esnext",
  moduleResolution: "bundler",
  target: "es2022",
  lib: ["es2022"],
  types: [] as string[],
  noEmit: true,
} as const;

export function tsconfigJson(): string {
  return `${JSON.stringify({ compilerOptions: COMPILER_OPTIONS, include: ["**/*.ts"] }, null, 2)}\n`;
}

/** マクロを ES モジュールとして読ませる（Node と VS Code の両方） */
export function packageJson(): string {
  return `${JSON.stringify({ private: true, type: "module" }, null, 2)}\n`;
}

/** debug でデバッガーの口を開くポート（VS Code の「つなぐ」構成と同じ番号。127.0.0.1 だけで開く） */
export const DEBUG_PORT = 9230;

/**
 * VS Code の「実行とデバッグ」の構成（.vscode/launch.json）。app はコマンドのある app/ の場所、book はブックの場所（${workspaceFolder} から書けるならそう書く）。
 * 「マクロをデバッグ」は、開いているマクロ（${file}）を debug で動かす構成と、子のプロセスにつなぐ構成を一緒に始める
 * （権限を絞った子には VS Code が自動ではつなげないので、決めたポートでつなぐ）
 */
export function launchJson(app: string, book: string): string {
  const command = (mode: "debug" | "run") => ({
    type: "node",
    request: "launch",
    runtimeExecutable: "npm",
    runtimeArgs: ["run", "macro", "--", mode, "${file}", book, ...(mode === "run" ? ["--slow", "800"] : [])],
    cwd: app,
    console: "integratedTerminal",
    autoAttachChildProcesses: false,
  });
  const attachName = msg.macroTypes.launchAttach;
  const startName = `${msg.macroTypes.launchDebug} (npm)`;
  const config = {
    version: "0.2.0",
    configurations: [
      { name: startName, ...command("debug"), presentation: { hidden: true } },
      {
        name: attachName,
        type: "node",
        request: "attach",
        address: "127.0.0.1",
        port: DEBUG_PORT,
        // 子は最初の行で止まって待つので、つないだらすぐ続け、マクロのブレークポイントで止まる
        continueOnAttach: true,
        timeout: 60_000,
        skipFiles: ["<node_internals>/**", `${app}/dist-cli/**`],
      },
      { name: msg.macroTypes.launchRun, ...command("run") },
    ],
    compounds: [{ name: msg.macroTypes.launchDebug, configurations: [startName, attachName], stopAll: true }],
  };
  return `${JSON.stringify(config, null, 2)}\n`;
}

/** はじめの例のマクロ（テーブルごとの行数を出す） */
export function sampleMacro(): string {
  return (
    `import type { Book } from "frogel";\n\n` +
    `// ${msg.macroTypes.sampleComment}\n` +
    `export default function (book: Book): void {\n` +
    `  for (const name of book.tableNames) {\n` +
    `    const table = book.table(name);\n` +
    `    console.log(\`\${name}: \${table.rowCount}\`);\n` +
    `  }\n` +
    `}\n`
  );
}
