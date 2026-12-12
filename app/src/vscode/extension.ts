// Frogel の VS Code 拡張。マクロの .ts を開いて F5 を押すと、ブックを一覧から選び、型を確かめてから動かす。
//
// 流れ（デバッガーの種類 frogel の DebugConfigurationProvider）：
//   1. launch.json がなくても、開いているファイルが .ts なら frogel の構成を補う
//   2. ブックを選ぶ（このマクロで前に使ったもの・前に使ったもの・同じフォルダの .frogel・ほかのファイルを選ぶ…）
//   3. マクロのフォルダに型定義を書く（拡張の中のコマンドの setup。VS Code で候補が出るように）
//   4. 「Frogel マクロ」のターミナル（Pseudoterminal）に、拡張が起こしたコマンドの出力を流す。
//      F5 は debug（1手ずつ書き戻し、デバッガーの口 127.0.0.1:9230 を開いて待つ）、Ctrl+F5 は run（最後に1回書き戻す）
//   5. F5 なら、口が開くのを待って、node のデバッガーの「つなぐ」構成を startDebugging で始める。
//      frogel の構成そのものは何もせずに終える（変数を置き換えたあとの段階で種類を node に変えて返すと、
//      VS Code が node のデバッガーを用意しないまま始めようとして止まるため）
//
// マクロは、VS Code の中の Node ではなく、外の Node（25 以上。設定 frogel.nodePath）で動かす（通信を止める権限の仕組みのため）。
// 型の確かめには、VS Code に入っている TypeScript（JavaScript のライブラリ typescript.js）を使う（拡張に TypeScript を入れると、OS ごとに分かれて大きくなるため）。
// エンジンは import しない（ブックを読むのも、型定義を書くのも、拡張の中のコマンド frogel.js が行う）

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import * as vscode from "vscode";
import { detectLocale, msg, setLocale, type Locale } from "../shared/i18n";
import { DEBUG_PORT } from "../macro/frogelTypes";
import { bookChoices, MIN_NODE_MAJOR, nodeMajor, rememberBook, type BookChoice } from "./bookPicker";

const DEBUG_TYPE = "frogel";
const RECENT_KEY = "frogel.recentBooks";
const LAST_KEY = "frogel.lastBookForMacro";

let locale: Locale = "en";
let extensionPath = "";
let state: vscode.Memento;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  locale = detectLocale([vscode.env.language]);
  await setLocale(locale);
  extensionPath = context.extensionPath;
  state = context.globalState;
  context.subscriptions.push(vscode.debug.registerDebugConfigurationProvider(DEBUG_TYPE, new MacroConfigurationProvider()));
}

export function deactivate(): void {
  running?.kill();
}

type MacroConfig = vscode.DebugConfiguration & { program?: string; book?: string; slow?: number };

class MacroConfigurationProvider implements vscode.DebugConfigurationProvider {
  /** launch.json がない F5：開いているファイルが .ts なら、frogel の構成を補う */
  resolveDebugConfiguration(_folder: vscode.WorkspaceFolder | undefined, config: MacroConfig): MacroConfig | undefined {
    if (!config.type && !config.request && !config.name) {
      return { type: DEBUG_TYPE, request: "launch", name: msg.vscode.launchName, program: "${file}" };
    }
    return config;
  }

  async resolveDebugConfigurationWithSubstitutedVariables(folder: vscode.WorkspaceFolder | undefined, config: MacroConfig): Promise<vscode.DebugConfiguration | undefined> {
    try {
      return await start(folder, config);
    } catch (e) {
      void vscode.window.showErrorMessage(e instanceof Error ? e.message : String(e));
      return undefined;
    }
  }
}

/** 使う人に見せる誤り（理由と直し方） */
class ShownError extends Error {}

async function start(folder: vscode.WorkspaceFolder | undefined, config: MacroConfig): Promise<undefined> {
  const program = config.program ?? vscode.window.activeTextEditor?.document.uri.fsPath;
  if (!program || program.includes("${")) throw new ShownError(msg.vscode.noFile);
  if (extname(program).toLowerCase() !== ".ts" || program.endsWith(".d.ts")) throw new ShownError(msg.vscode.notTs(basename(program)));

  const node = await findNode();
  // VS Code に入っているのはライブラリ（typescript.js）だけで、tsc はない。コマンドがライブラリの入口を呼ぶ
  const tsc = join(vscode.env.appRoot, "extensions", "node_modules", "typescript", "lib", "typescript.js");
  if (!existsSync(tsc)) throw new ShownError(msg.vscode.noTypeScript);

  const book = config.book ?? (await pickBook(program));
  if (!book) return undefined;
  await state.update(RECENT_KEY, rememberBook(state.get<string[]>(RECENT_KEY, []), book, realOrSame));
  await state.update(LAST_KEY, { ...state.get<Record<string, string>>(LAST_KEY, {}), [program]: book });
  if (folder) writeLaunchJson(folder);

  const terminal = macroTerminal();
  const env = { ...process.env, FROGEL_LANG: locale, FROGEL_TSC: tsc, INIT_CWD: dirname(program) };
  const cli = join(extensionPath, "frogel.js");
  // マクロのフォルダに型定義を書く（VS Code の候補のもと。確かめるときは、コマンドがいつも今のブックの型を使う）
  const setup = await terminal.run(node, [cli, "setup", dirname(program), book], env);
  if (setup !== 0) throw new ShownError(msg.vscode.failed);

  const debug = !config.noDebug;
  const slow = typeof config.slow === "number" ? ["--slow", String(config.slow)] : [];
  const finished = terminal.run(node, [cli, debug ? "debug" : "run", program, book, ...slow], env);
  if (!debug) {
    void finished.then((code) => {
      if (code !== 0) void vscode.window.showErrorMessage(msg.vscode.failed);
    });
    return undefined;
  }
  // デバッガーの口が開くのを待つ。先にコマンドが終わったら（型の誤りなど）、つながない
  const opened = await Promise.race([waitForPort(), finished.then(() => false)]);
  if (!opened) {
    void vscode.window.showErrorMessage(msg.vscode.failed);
    return undefined;
  }
  await vscode.debug.startDebugging(folder, {
    type: "node",
    request: "attach",
    name: msg.vscode.launchName,
    address: "127.0.0.1",
    port: DEBUG_PORT,
    // 子は最初の行で止まって待つので、つないだらすぐ続け、マクロのブレークポイントで止まる
    continueOnAttach: true,
    skipFiles: ["<node_internals>/**", `${extensionPath}/**`],
  });
  return undefined;
}

/** リンクをたどった本当の場所（同じファイルを見分ける）。読めなければそのまま */
function realOrSame(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** 外の Node（設定 frogel.nodePath。空なら PATH の node）。見つからない・古いときは理由を出す */
async function findNode(): Promise<string> {
  const node = vscode.workspace.getConfiguration("frogel").get<string>("nodePath")?.trim() || "node";
  const version = await new Promise<string | null>((done) => execFile(node, ["--version"], (error, stdout) => done(error ? null : stdout)));
  if (version === null) throw new ShownError(msg.vscode.noNode(node));
  const major = nodeMajor(version);
  if (major === null || major < MIN_NODE_MAJOR) throw new ShownError(msg.vscode.oldNode(version.trim()));
  return node;
}

/** ブックを選ぶ。やめたら null */
async function pickBook(program: string): Promise<string | null> {
  const folder = dirname(program);
  let inFolder: string[] = [];
  try {
    inFolder = readdirSync(folder)
      .filter((name) => extname(name).toLowerCase() === ".frogel" && !name.endsWith(".before.frogel"))
      .sort()
      .map((name) => join(folder, name));
  } catch {
    // フォルダが読めなければ、同じフォルダのものは出さない
  }
  const choices = bookChoices({
    lastForMacro: state.get<Record<string, string>>(LAST_KEY, {})[program] ?? null,
    recent: state.get<string[]>(RECENT_KEY, []),
    folder: inFolder,
    exists: existsSync,
    key: realOrSame,
  });
  type Item = vscode.QuickPickItem & { book?: string; other?: true };
  const heading: Record<BookChoice["group"], string> = { last: msg.vscode.lastForMacro, recent: msg.vscode.recent, folder: msg.vscode.sameFolder };
  const items: Item[] = [];
  let group: BookChoice["group"] | null = null;
  for (const c of choices) {
    if (c.group !== group) {
      items.push({ label: heading[c.group], kind: vscode.QuickPickItemKind.Separator });
      group = c.group;
    }
    items.push({ label: basename(c.path), description: shortPath(dirname(c.path)), book: c.path });
  }
  items.push({ label: "", kind: vscode.QuickPickItemKind.Separator });
  items.push({ label: msg.vscode.other, other: true });
  const picked = await vscode.window.showQuickPick(items, { placeHolder: msg.vscode.pickBook, matchOnDescription: true });
  if (!picked) return null;
  if (picked.book) return picked.book;
  const uris = await vscode.window.showOpenDialog({
    canSelectMany: false,
    openLabel: msg.vscode.openLabel,
    filters: { Frogel: ["frogel"] },
    defaultUri: vscode.Uri.file(folder),
  });
  return uris?.[0]?.fsPath ?? null;
}

/** ホームの下なら ~ で短くする */
function shortPath(path: string): string {
  const home = homedir();
  return path === home || path.startsWith(home + "/") ? `~${path.slice(home.length)}` : path;
}

/** フォルダに launch.json がなければ、Frogel の構成だけのものを書く（次から F5 だけで動く。あれば書き換えない） */
function writeLaunchJson(folder: vscode.WorkspaceFolder): void {
  const path = join(folder.uri.fsPath, ".vscode", "launch.json");
  if (existsSync(path)) return;
  const config = { version: "0.2.0", configurations: [{ type: DEBUG_TYPE, request: "launch", name: msg.vscode.launchName, program: "${file}" }] };
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`);
  } catch {
    // 書けなくても、F5 のたびにデバッガーを選べば動く
  }
}

/** いま動かしているコマンド（1つだけ。新しく動かすときと、拡張を止めるときに止める） */
let running: ChildProcess | null = null;
let shownTerminal: vscode.Terminal | null = null;

/** 「Frogel マクロ」のターミナル。拡張が起こしたコマンドの出力を流す（前のものは閉じる） */
function macroTerminal(): { run(node: string, args: string[], env: NodeJS.ProcessEnv): Promise<number | null> } {
  running?.kill();
  shownTerminal?.dispose();
  const write = new vscode.EventEmitter<string>();
  let ready: () => void = () => {};
  const opened = new Promise<void>((done) => (ready = done));
  const pty: vscode.Pseudoterminal = {
    onDidWrite: write.event,
    open: () => ready(),
    // 使う人がターミナルを閉じたら、動いているコマンドも止める
    close: () => running?.kill(),
  };
  const terminal = vscode.window.createTerminal({ name: msg.vscode.terminalName, pty });
  shownTerminal = terminal;
  terminal.show(true);
  const out = (text: string) => void opened.then(() => write.fire(text.replace(/\r?\n/g, "\r\n")));
  return {
    run: (node, args, env) =>
      new Promise((done) => {
        const child = spawn(node, args, { cwd: env["INIT_CWD"], env });
        running = child;
        child.stdout.on("data", (chunk: Buffer) => out(chunk.toString("utf-8")));
        child.stderr.on("data", (chunk: Buffer) => out(chunk.toString("utf-8")));
        child.on("error", (e) => {
          out(`${e.message}\n`);
          done(null);
        });
        child.on("close", (code) => {
          if (running === child) running = null;
          if (args[1] !== "setup") out(`\n${msg.vscode.ended(code)}\n`);
          done(code);
        });
      }),
  };
}

/** デバッガーの口が開くまで待つ（1分まで）。開いたら true */
async function waitForPort(): Promise<boolean> {
  for (let i = 0; i < 600; i++) {
    const ok = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)
      .then((r) => r.ok)
      .catch(() => false);
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}
