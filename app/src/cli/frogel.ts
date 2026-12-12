// マクロのコマンド（ターミナルから使う）。VS Code で書いたマクロ（.ts）を、.frogel のブックに対して動かす。
//
//   npm run macro -- init <フォルダ> <ブック.frogel>    マクロを書くフォルダを作る（型定義・tsconfig.json・例）
//   npm run macro -- types <フォルダ> <ブック.frogel>   ブックの表・列の型（book.d.ts）を作り直す
//   npm run macro -- run <マクロ.ts> <ブック.frogel>    型を確かめてから動かし、ブックに書き戻す
//     --slow <ミリ秒>                                   1手ごとに書き戻し、決めた時間だけ待つ
//   npm run macro -- debug <マクロ.ts> <ブック.frogel>  1手ずつ書き戻しながら、VS Code のデバッガーがつながるのを待つ
//   setup <フォルダ> <ブック.frogel>                     VS Code の拡張が使う。型定義を書き、tsconfig.json・package.json はなければ書く
//
// 型の確かめに使う tsc は、FROGEL_TSC（tsc の .js の場所）で決められる（VS Code の拡張は、VS Code に入っている TypeScript を渡す）。
// なければ app/node_modules の typescript を使う。
//
// run の流れ：TypeScript だけを受け付け、型の確かめを外す書き方（@ts-ignore など）を断る → 手元の tsc で、
// 決めた設定（strict など）とブックから作った型で確かめる → 子のプロセスを Node の権限の仕組みで起こし
// （通信・ほかのプロセス・ワーカーを使えず、書けるのは一時フォルダだけ）、その中でマクロを動かす →
// 最後まで動いたら、一時フォルダに書いたブックで元のファイルを置き換える。途中で止まったら元のファイルは変えない。
// 1手ずつ（--slow・debug）のときは、ブックを変える操作のたびに子がブックへ直接書き戻す（アプリが読み直して、画面が1手ずつ変わる）。
// 始める前に親が「<名前>.before.frogel」に写しを残し、最後まで動いたら消す。途中で止まったら写しを残して、戻し方を出す。
// debug は子に --allow-inspector と --inspect-brk を足す（デバッガーの口が開くので、デバッグのあいだは守りが弱くなる）。
// Vite で dist-cli/frogel.js にまとめてから動かす（vite.cli.config.ts）

import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, openAsBlob, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { detectLocale, isLocale, msg, setLocale, type Locale } from "../shared/i18n";
import { Workbook } from "../engine/workbook";
import { FileFormatError, FILE_EXTENSION, readFrogelInto, writeFrogel, writeFrogelSync } from "../engine/file/frogel";
import { backupOf } from "./backup";
import { defaultContext } from "../engine/types/values";
import { emptyStats, macroBook, type MacroStats } from "../macro/api";
import { MacroError } from "../macro/values";
import { apiVersionOf, bookDts, COMPILER_OPTIONS, DEBUG_PORT, frogelDts, launchJson, MACRO_API_VERSION, packageJson, sampleMacro, tsconfigJson } from "../macro/frogelTypes";

/** 通信を止められる Node の版（権限の仕組みで通信を止められるのは 25 から） */
const MIN_NODE_MAJOR = 25;

/** 使う人に見せる誤り（理由と直し方）。出して終わる */
class CliError extends Error {}

/** npm run は app/ の中で動くので、パスは打った場所（INIT_CWD）から数える */
const base = process.env["INIT_CWD"] ?? process.cwd();
const here = (path: string) => resolve(base, path);
/** 見せるパス：打った場所の中なら、そこからの相対パス（本当の場所に直したパスも、打った場所の本当の場所から数える） */
const realBase = process.env["FROGEL_REAL_BASE"] ?? realOrSame(base);
const shown = (path: string) => {
  for (const from of [base, realBase]) {
    const rel = relative(from, path);
    if (rel !== "" && !rel.startsWith("..") && !isAbsolute(rel)) return rel;
  }
  return path;
};

/** リンクをたどった本当の場所（読めなければそのまま。子のプロセスは打った場所を読めないので、親が求めて FROGEL_REAL_BASE で渡す） */
function realOrSame(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** ターミナルの言語（LC_ALL・LC_MESSAGES・LANG の順。なければ OS の言語） */
function terminalLocale(): Locale {
  const forced = process.env["FROGEL_LANG"];
  if (isLocale(forced)) return forced;
  const tags = [process.env["LC_ALL"], process.env["LC_MESSAGES"], process.env["LANG"]]
    .filter((v): v is string => !!v && v !== "C" && v !== "POSIX")
    .map((v) => v.split(".")[0]!.replace("_", "-"));
  tags.push(Intl.DateTimeFormat().resolvedOptions().locale);
  return detectLocale(tags);
}

const TSC_LOCALES: Record<Locale, string> = { ja: "ja", en: "en", zh: "zh-cn", fr: "fr" };

async function openBook(path: string): Promise<Workbook> {
  if (!existsSync(path)) throw new CliError(msg.macro.notFound(shown(path)));
  if (extname(path).toLowerCase() !== FILE_EXTENSION) throw new CliError(msg.macro.onlyFrogel(shown(path)));
  const wb = new Workbook(defaultContext);
  try {
    await readFrogelInto(wb, await openAsBlob(path));
  } catch (e) {
    if (e instanceof FileFormatError) throw new CliError(msg.macro.cantOpenBook(shown(path), e.message));
    throw e;
  }
  wb.recalc();
  return wb;
}

/**
 * フォルダに型定義を書く。kind が init なら tsconfig.json・package.json・例のマクロ・VS Code の設定（.vscode/launch.json）も、
 * setup（VS Code の拡張から）なら tsconfig.json・package.json も書く（あるものは書き換えない）。bookPath は launch.json に書くブックの場所
 */
function writeFolder(folder: string, wb: Workbook, kind: "init" | "types" | "setup", bookPath: string): void {
  mkdirSync(folder, { recursive: true });
  const written: string[] = [];
  const kept: string[] = [];
  const put = (name: string, content: string, overwrite: boolean) => {
    const path = join(folder, name);
    if (!overwrite && existsSync(path)) {
      kept.push(name);
      return;
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    written.push(name);
  };
  put("frogel.d.ts", frogelDts(), true);
  put("book.d.ts", bookDts(wb), true);
  if (kind !== "types") {
    put("tsconfig.json", tsconfigJson(), false);
    put("package.json", packageJson(), false);
  }
  if (kind === "init") {
    put(msg.macroTypes.sampleFile, sampleMacro(), false);
    // VS Code の「実行とデバッグ」の構成。コマンドのある app/ は、このコマンド（dist-cli/frogel.js）の1つ上
    const app = dirname(dirname(realpathSync(fileURLToPath(import.meta.url))));
    const real = realpathSync(folder);
    const rel = relative(real, realpathSync(bookPath));
    const book = !rel.startsWith("..") && !isAbsolute(rel) ? `\${workspaceFolder}/${rel.split(sep).join("/")}` : realpathSync(bookPath);
    put(join(".vscode", "launch.json"), launchJson(app, book), false);
  }
  console.log(msg.macro.wrote(shown(folder), written.join(", ")));
  if (kept.length > 0) console.log(msg.macro.kept(kept.join(", ")));
}

/** フォルダの中の .ts（node_modules は除く） */
function tsFiles(folder: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const path = join(folder, entry.name);
    if (entry.isDirectory()) out.push(...tsFiles(path));
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

/** 型の確かめを外す書き方。1つでもあれば動かさない */
const CHECK_OFF = /@ts-(ignore|nocheck|expect-error)\b/;

function refuseCheckOff(folder: string): void {
  const found: string[] = [];
  for (const file of tsFiles(folder)) {
    readFileSync(file, "utf-8")
      .split("\n")
      .forEach((line, i) => {
        const m = CHECK_OFF.exec(line);
        if (m) found.push(msg.macro.checkOffAt(shown(file), i + 1, m[0]));
      });
  }
  if (found.length > 0) throw new CliError(`${msg.macro.checkOff}\n${found.join("\n")}`);
}

/** 手元の tsc（app/node_modules の typescript）で型を確かめる。誤りがあれば並べて止める */
async function typeCheck(macro: string, wb: Workbook, work: string): Promise<void> {
  writeFileSync(join(work, "frogel.d.ts"), frogelDts());
  writeFileSync(join(work, "book.d.ts"), bookDts(wb));
  // マクロの形（export default function (book: Book): void）も確かめる
  writeFileSync(
    join(work, "check.ts"),
    `import type { Macro } from "frogel";\nimport macro from ${JSON.stringify(macro)};\nconst checked: Macro = macro;\nvoid checked;\n`,
  );
  const tsc = tscPath();
  // 空の一覧（types: []）は渡さない（TypeScript 6 は空の値を受け付けない。一時フォルダには @types もないので、渡さなくても同じ）
  const options = Object.entries(COMPILER_OPTIONS).flatMap(([name, value]) =>
    value === true ? [`--${name}`] : Array.isArray(value) ? (value.length > 0 ? [`--${name}`, value.join(",")] : []) : [`--${name}`, String(value)],
  );
  const tscArgs = [...options, "--pretty", "false", "--locale", TSC_LOCALES[currentLocale], "frogel.d.ts", "book.d.ts", "check.ts"];
  // VS Code に入っている TypeScript には tsc（コマンド）がなく、ライブラリ（typescript.js）だけがあるので、その入口を呼ぶ
  const args = basename(tsc) === "typescript.js" ? ["-e", TSC_FROM_LIBRARY, tsc, ...tscArgs] : [tsc, ...tscArgs];
  const { code, output } = await new Promise<{ code: number | null; output: string }>((done, fail) => {
    const child = spawn(process.execPath, args, { cwd: work, env: childEnv() });
    activeChild = child;
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString("utf-8")));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString("utf-8")));
    child.on("error", fail);
    child.on("close", (code) => done({ code, output }));
  });
  if (code === 0) return;
  const lines = output
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((line) => {
      const m = /^(.+?)\((\d+),(\d+)\): (.*)$/.exec(line);
      if (!m) return line;
      const file = resolve(work, m[1]!);
      // check.ts の誤りは、マクロの形（既定の書き出し）が違うということ
      if (file === join(work, "check.ts")) return `${shown(macro)}: ${msg.macro.badShape}\n  ${m[4]}`;
      return `${shown(file)}:${m[2]}:${m[3]} ${m[4]}`;
    });
  throw new CliError(`${msg.macro.typeErrors}\n${lines.join("\n")}`);
}

let currentLocale: Locale = "ja";

/** TypeScript のライブラリ（typescript.js）から tsc と同じことをする（引数の1つ目がライブラリの場所、残りが tsc の引数） */
const TSC_FROM_LIBRARY = "const ts = require(process.argv[1]); ts.executeCommandLine(ts.sys, () => {}, process.argv.slice(2));";

/** 型の確かめに使う tsc（FROGEL_TSC があればそれ。tsc か、TypeScript のライブラリ typescript.js。なければ app/node_modules の typescript） */
function tscPath(): string {
  const given = process.env["FROGEL_TSC"];
  if (given) {
    if (!existsSync(given)) throw new CliError(msg.macro.noTsc(given));
    return given;
  }
  try {
    const require = createRequire(import.meta.url);
    return join(dirname(require.resolve("typescript/package.json")), "bin", "tsc");
  } catch {
    throw new CliError(msg.macro.noTsc("typescript"));
  }
}

/** 動かし方。once：最後に1回書き戻す（失敗したら変えない）。live：1手ずつ書き戻す（slow ミリ秒ずつ待つ。debug ならデバッガーを待つ） */
type RunMode = { live: false } | { live: true; slow: number; debug: boolean };

/** run・debug のうしろ（<マクロ.ts> <ブック.frogel> [--slow ミリ秒]）を読む */
function runArgs(rest: string[], debug: boolean): { macro: string; book: string; mode: RunMode } {
  const plain: string[] = [];
  let slow: number | null = null;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--slow") {
      const value = rest[++i] ?? "";
      const ms = Number(value);
      if (!/^\d+$/.test(value) || ms > 60_000) throw new CliError(msg.macro.badSlow(value));
      slow = ms;
    } else plain.push(rest[i]!);
  }
  if (plain.length !== 2) throw new CliError(msg.macro.usage);
  const mode: RunMode = debug || slow !== null ? { live: true, slow: slow ?? 0, debug } : { live: false };
  return { macro: plain[0]!, book: plain[1]!, mode };
}

/** ポートが空いているか（デバッガーの口を開く前に確かめる。使われていれば、子を起こす前に理由を出して止める） */
function portFree(port: number): Promise<boolean> {
  return new Promise((done) => {
    const server = createServer();
    server.once("error", () => done(false));
    server.listen(port, "127.0.0.1", () => server.close(() => done(true)));
  });
}

/** 子のプロセスに渡す環境。VS Code のデバッガーが足す NODE_OPTIONS（自動でつなぐ仕組み）は外す（権限を絞った子では通信できず、つながらないため） */
function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, FROGEL_REAL_BASE: realBase };
  delete env["NODE_OPTIONS"];
  delete env["VSCODE_INSPECTOR_OPTIONS"];
  return env;
}

/** いま動かしている子のプロセス（型の確かめ・マクロ） */
let activeChild: ChildProcess | null = null;

const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

async function run(macroArg: string, bookArg: string, mode: RunMode = { live: false }): Promise<void> {
  const major = Number(process.versions.node.split(".")[0]);
  if (major < MIN_NODE_MAJOR) throw new CliError(msg.macro.oldNode(process.versions.node, MIN_NODE_MAJOR));
  const ext = extname(macroArg).toLowerCase();
  if (ext !== ".ts" || macroArg.endsWith(".d.ts")) throw new CliError(msg.macro.onlyTs(shown(here(macroArg))));
  if (!existsSync(here(macroArg)) || !statSync(here(macroArg)).isFile()) throw new CliError(msg.macro.notFound(shown(here(macroArg))));
  // 権限の仕組みは、リンクをたどった本当の場所で確かめるので、本当の場所に直しておく（macOS の /var → /private/var など）
  const macro = realpathSync(here(macroArg));
  const wb = await openBook(here(bookArg));
  const book = realpathSync(here(bookArg));
  const folder = dirname(macro);
  refuseCheckOff(folder);

  // フォルダの型定義が古ければ知らせる（確かめるときは、いつもブックから作り直した型を使う）
  const folderApi = existsSync(join(folder, "frogel.d.ts")) ? apiVersionOf(readFileSync(join(folder, "frogel.d.ts"), "utf-8")) : null;
  const folderBook = existsSync(join(folder, "book.d.ts")) ? readFileSync(join(folder, "book.d.ts"), "utf-8") : null;
  if (folderApi !== MACRO_API_VERSION || folderBook !== bookDts(wb)) {
    console.log(msg.macro.typesOutdated(shown(folder), shown(book)));
  }

  const backup = backupOf(book);
  if (mode.live && existsSync(backup)) throw new CliError(msg.macro.backupExists(shown(backup)));
  if (mode.live && mode.debug && !(await portFree(DEBUG_PORT))) throw new CliError(msg.macro.portInUse(DEBUG_PORT));

  const work = realpathSync(mkdtempSync(join(tmpdir(), "frogel-macro-")));
  let backedUp = false;
  // 止める合図を受けたら、子のプロセスも止め、終わるのを待って片付ける
  // （何もしないと子だけが残り、ブレークポイントで止まったままデバッガーの口を開き続ける）
  let stopped = false;
  const stop = () => {
    stopped = true;
    activeChild?.kill();
  };
  for (const signal of STOP_SIGNALS) process.on(signal, stop);
  try {
    console.log(msg.macro.checking(basename(macro)));
    try {
      await typeCheck(macro, wb, work);
    } catch (e) {
      // 確かめの途中で止めたときは、型の誤りとは言わない
      if (!stopped) throw e;
    }
    if (stopped) throw new CliError(msg.macro.notSaved(shown(book)));
    if (mode.live) {
      copyFileSync(book, backup);
      backedUp = true;
      console.log(msg.macro.liveStart(shown(backup)));
    }
    console.log(msg.macro.running(basename(macro), basename(book)));
    const self = realpathSync(fileURLToPath(import.meta.url));
    // 置き換え（rename）には、書きかけのファイルを読む許可も要る
    const live = mode.live ? [`--allow-fs-write=${book}`, `--allow-fs-write=${book}.macro-step`, `--allow-fs-read=${book}.macro-step`] : [];
    // Node の英語の警告（--allow-inspector で守りが弱くなる）は出さない。同じことを、始めるときに今の言語で知らせているため
    const debug = mode.live && mode.debug ? ["--allow-inspector", "--disable-warning=PERM0004", `--inspect-brk=127.0.0.1:${DEBUG_PORT}`] : [];
    if (debug.length > 0) {
      console.log(msg.macro.debugWarning);
      console.log(msg.macro.debugWaiting(DEBUG_PORT));
    }
    const args = [
      "--permission",
      `--allow-fs-read=${dirname(self)}`,
      `--allow-fs-read=${folder}`,
      `--allow-fs-read=${book}`,
      `--allow-fs-write=${work}`,
      ...live,
      ...debug,
      self,
      "exec",
      macro,
      book,
      work,
      currentLocale,
      mode.live ? String(mode.slow) : "once",
    ];
    const code = await new Promise<number | null>((done, fail) => {
      const child = spawn(process.execPath, args, { stdio: "inherit", env: childEnv() });
      activeChild = child;
      child.on("error", fail);
      child.on("close", done);
    });
    const resultPath = join(work, "result.json");
    if (code !== 0 || !existsSync(resultPath)) {
      // 1手ずつのときは、止まった所まで書き戻してある。写しを残して戻し方を出す
      if (mode.live) {
        // 書きかけで止められたときの残り
        rmSync(`${book}.macro-step`, { force: true });
        // 1手も書き戻さないうちに止めたなら、ブックは変わっていないので、写しも要らない
        if (stopped && readFileSync(book).equals(readFileSync(backup))) {
          rmSync(backup, { force: true });
          backedUp = false;
          throw new CliError(msg.macro.notSaved(shown(book)));
        }
        backedUp = false;
        throw new CliError(msg.macro.livePartial(shown(book), shown(backup)));
      }
      throw new CliError(msg.macro.notSaved(shown(book)));
    }
    const stats = JSON.parse(readFileSync(resultPath, "utf-8")) as MacroStats;
    if (!changed(stats)) {
      console.log(msg.macro.unchanged(shown(book)));
      return;
    }
    // 同じフォルダに写してから置き換える（置き換えの途中で止まっても、元のファイルが半分にならないように）
    const next = `${book}.macro-${process.pid}`;
    copyFileSync(join(work, "out.frogel"), next);
    renameSync(next, book);
    console.log(msg.macro.done(shown(book), stats.cellsChanged, stats.rowsAdded, stats.rowsDeleted, stats.tablesAdded, stats.sorted));
  } finally {
    for (const signal of STOP_SIGNALS) process.off(signal, stop);
    rmSync(work, { recursive: true, force: true });
    // 最後まで動いたか、動かす前に止まった（型の誤りなど）なら、写しは要らない
    if (backedUp) {
      rmSync(backup, { force: true });
      console.log(msg.macro.liveDone(shown(backup)));
    }
  }
}

const changed = (s: MacroStats) => s.cellsChanged + s.rowsAdded + s.rowsDeleted + s.tablesAdded + s.sorted > 0;

/** 誤りの場所：スタックの中で、マクロのフォルダのファイルの最初の行 */
function whereInMacro(error: unknown, folder: string): string | null {
  const stack = error instanceof Error ? (error.stack ?? "") : "";
  for (const m of stack.matchAll(/(file:\/\/[^\s)]+|\/[^\s)]+?):(\d+):(\d+)/g)) {
    const path = m[1]!.startsWith("file://") ? fileURLToPath(m[1]!) : m[1]!;
    if (path.startsWith(folder + sep)) return msg.macro.at(shown(path), Number(m[2]), Number(m[3]));
  }
  return null;
}

/** マクロの外の誤り（TypeError など）。原因（cause）があれば、その理由も添える（fetch の ERR_ACCESS_DENIED など） */
function describeError(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const code = (e as { code?: unknown }).code;
  const cause = e.cause as { code?: unknown; message?: unknown } | undefined;
  const parts = [code, cause?.code, cause?.message].filter((v): v is string => typeof v === "string" && v !== "");
  return `${e.name}: ${e.message}${parts.length > 0 ? ` (${parts.join(": ")})` : ""}`;
}

/**
 * 子のプロセス：権限を絞った中でマクロを動かし、変えたブックを一時フォルダに書く。
 * slow が数（1手ずつ）なら、ブックを変える操作のたびに、待たずにその場でブックへ書き戻す（ブレークポイントで止まっているあいだも、
 * 止まった所までの中身がファイルにある）。書くのは「<ブック>.macro-step」に書いてから置き換える（アプリが書きかけを読まないように）。
 * 1手ごとは速さを優先して圧縮しない（最後に親が、圧縮したもので置き換える）
 */
async function exec(macro: string, book: string, work: string, slow: number | null): Promise<void> {
  const wb = new Workbook(defaultContext);
  await readFrogelInto(wb, await openAsBlob(book));
  wb.recalc();
  const stats = emptyStats();
  const folder = dirname(macro);
  const pause = slow !== null && slow > 0 ? new Int32Array(new SharedArrayBuffer(4)) : null;
  const step =
    slow === null
      ? undefined
      : () => {
          const next = `${book}.macro-step`;
          writeFileSync(next, writeFrogelSync(wb));
          renameSync(next, book);
          if (pause) Atomics.wait(pause, 0, 0, slow);
        };
  try {
    const module = (await import(pathToFileURL(macro).href)) as { default?: unknown };
    if (typeof module.default !== "function") throw new MacroError(msg.macro.badShape);
    await (module.default as (book: unknown) => unknown)(macroBook(wb, stats, step));
  } catch (e) {
    const where = whereInMacro(e, folder);
    const reason = e instanceof MacroError ? e.message : describeError(e);
    console.error(where ? `${msg.macro.failed}\n${where}\n${reason}` : `${msg.macro.failed}\n${reason}`);
    process.exitCode = 1;
    return;
  }
  if (changed(stats)) {
    const blob = await writeFrogel(wb);
    writeFileSync(join(work, "out.frogel"), new Uint8Array(await blob.arrayBuffer()));
  }
  writeFileSync(join(work, "result.json"), JSON.stringify(stats));
}

async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  if (command === "exec") {
    const [macro, book, work, locale, how] = rest;
    await setLocale(isLocale(locale) ? locale : "ja");
    await exec(macro!, book!, work!, how === undefined || how === "once" ? null : Number(how));
    return;
  }
  currentLocale = terminalLocale();
  await setLocale(currentLocale);
  try {
    if (command === "init" || command === "types" || command === "setup") {
      if (rest.length !== 2) throw new CliError(msg.macro.usage);
      const wb = await openBook(here(rest[1]!));
      writeFolder(here(rest[0]!), wb, command, here(rest[1]!));
    } else if (command === "run" || command === "debug") {
      const { macro, book, mode } = runArgs(rest, command === "debug");
      await run(macro, book, mode);
    } else {
      throw new CliError(command === undefined || command === "help" ? msg.macro.usage : `${msg.macro.unknownCommand(command)}\n\n${msg.macro.usage}`);
    }
  } catch (e) {
    if (!(e instanceof CliError)) throw e;
    console.error(e.message);
    process.exitCode = 1;
  }
}

await main(process.argv.slice(2));
