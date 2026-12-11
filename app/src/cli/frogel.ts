// マクロのコマンド（ターミナルから使う）。VS Code で書いたマクロ（.ts）を、.frogel のブックに対して動かす。
//
//   npm run macro -- init <フォルダ> <ブック.frogel>    マクロを書くフォルダを作る（型定義・tsconfig.json・例）
//   npm run macro -- types <フォルダ> <ブック.frogel>   ブックの表・列の型（book.d.ts）を作り直す
//   npm run macro -- run <マクロ.ts> <ブック.frogel>    型を確かめてから動かし、ブックに書き戻す
//
// run の流れ：TypeScript だけを受け付け、型の確かめを外す書き方（@ts-ignore など）を断る → 手元の tsc で、
// 決めた設定（strict など）とブックから作った型で確かめる → 子のプロセスを Node の権限の仕組みで起こし
// （通信・ほかのプロセス・ワーカーを使えず、書けるのは一時フォルダだけ）、その中でマクロを動かす →
// 最後まで動いたら、一時フォルダに書いたブックで元のファイルを置き換える。途中で止まったら元のファイルは変えない。
// Vite で dist-cli/frogel.js にまとめてから動かす（vite.cli.config.ts）

import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, openAsBlob, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { detectLocale, isLocale, msg, setLocale, type Locale } from "../shared/i18n";
import { Workbook } from "../engine/workbook";
import { FileFormatError, FILE_EXTENSION, readFrogelInto, writeFrogel } from "../engine/file/frogel";
import { defaultContext } from "../engine/types/values";
import { emptyStats, macroBook, type MacroStats } from "../macro/api";
import { MacroError } from "../macro/values";
import { apiVersionOf, bookDts, COMPILER_OPTIONS, frogelDts, MACRO_API_VERSION, packageJson, sampleMacro, tsconfigJson } from "../macro/frogelTypes";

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

/** フォルダに型定義を書く。starter なら tsconfig.json・package.json・例のマクロも（あるものは書き換えない） */
function writeFolder(folder: string, wb: Workbook, starter: boolean): void {
  mkdirSync(folder, { recursive: true });
  const written: string[] = [];
  const kept: string[] = [];
  const put = (name: string, content: string, overwrite: boolean) => {
    const path = join(folder, name);
    if (!overwrite && existsSync(path)) {
      kept.push(name);
      return;
    }
    writeFileSync(path, content);
    written.push(name);
  };
  put("frogel.d.ts", frogelDts(), true);
  put("book.d.ts", bookDts(wb), true);
  if (starter) {
    put("tsconfig.json", tsconfigJson(), false);
    put("package.json", packageJson(), false);
    put(msg.macroTypes.sampleFile, sampleMacro(), false);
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
  const require = createRequire(import.meta.url);
  const tsc = join(dirname(require.resolve("typescript/package.json")), "bin", "tsc");
  const options = Object.entries(COMPILER_OPTIONS).flatMap(([name, value]) =>
    value === true ? [`--${name}`] : Array.isArray(value) ? [`--${name}`, value.join(",")] : [`--${name}`, String(value)],
  );
  const args = [tsc, ...options, "--pretty", "false", "--locale", TSC_LOCALES[currentLocale], "frogel.d.ts", "book.d.ts", "check.ts"];
  const { code, output } = await new Promise<{ code: number | null; output: string }>((done, fail) => {
    const child = spawn(process.execPath, args, { cwd: work });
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

async function run(macroArg: string, bookArg: string): Promise<void> {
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

  const work = realpathSync(mkdtempSync(join(tmpdir(), "frogel-macro-")));
  try {
    console.log(msg.macro.checking(basename(macro)));
    await typeCheck(macro, wb, work);
    console.log(msg.macro.running(basename(macro), basename(book)));
    const self = realpathSync(fileURLToPath(import.meta.url));
    const args = [
      "--permission",
      `--allow-fs-read=${dirname(self)}`,
      `--allow-fs-read=${folder}`,
      `--allow-fs-read=${book}`,
      `--allow-fs-write=${work}`,
      self,
      "exec",
      macro,
      book,
      work,
      currentLocale,
    ];
    const code = await new Promise<number | null>((done, fail) => {
      const child = spawn(process.execPath, args, { stdio: "inherit", env: { ...process.env, FROGEL_REAL_BASE: realBase } });
      child.on("error", fail);
      child.on("close", done);
    });
    const resultPath = join(work, "result.json");
    if (code !== 0 || !existsSync(resultPath)) throw new CliError(msg.macro.notSaved(shown(book)));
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
    rmSync(work, { recursive: true, force: true });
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

/** 子のプロセス：権限を絞った中でマクロを動かし、変えたブックを一時フォルダに書く */
async function exec(macro: string, book: string, work: string): Promise<void> {
  const wb = new Workbook(defaultContext);
  await readFrogelInto(wb, await openAsBlob(book));
  wb.recalc();
  const stats = emptyStats();
  const folder = dirname(macro);
  try {
    const module = (await import(pathToFileURL(macro).href)) as { default?: unknown };
    if (typeof module.default !== "function") throw new MacroError(msg.macro.badShape);
    await (module.default as (book: unknown) => unknown)(macroBook(wb, stats));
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
    const [macro, book, work, locale] = rest;
    await setLocale(isLocale(locale) ? locale : "ja");
    await exec(macro!, book!, work!);
    return;
  }
  currentLocale = terminalLocale();
  await setLocale(currentLocale);
  try {
    if (command === "init" || command === "types") {
      if (rest.length !== 2) throw new CliError(msg.macro.usage);
      const wb = await openBook(here(rest[1]!));
      writeFolder(here(rest[0]!), wb, command === "init");
    } else if (command === "run") {
      if (rest.length !== 2) throw new CliError(msg.macro.usage);
      await run(rest[0]!, rest[1]!);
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
