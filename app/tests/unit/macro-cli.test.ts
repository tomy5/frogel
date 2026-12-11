import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { build } from "vite";
import { readFrogelInto, writeFrogel } from "../../src/engine/file/frogel";
import { Workbook } from "../../src/engine/workbook";
import { macroBook } from "../../src/macro/api";

// マクロのコマンド（src/cli/frogel.ts）を、まとめた dist-cli/frogel.js で通しで動かす。
// 一時フォルダにブックとマクロを作り、型の確かめ・権限を絞った実行・書き戻しを確かめる
const APP = join(import.meta.dirname, "../..");
const CLI = join(APP, "dist-cli", "frogel.js");
const ctx = () => ({ currentYear: 2026 });

let dir: string;

beforeAll(async () => {
  await build({ configFile: join(APP, "vite.cli.config.ts"), root: APP, logLevel: "error" });
}, 60_000);

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "frogel-cli-test-"));
  const wb = new Workbook(ctx);
  wb.addTableWithColumns("売上", [
    { name: "顧客", type: "text" },
    { name: "金額", type: "currency" },
    { name: "状態", type: "choice", choices: ["未入金", "入金済み"] },
  ]);
  const book = macroBook(wb);
  const sales = book.table("売上");
  sales.addRows(3);
  sales.column("顧客").setValues(["青木", "井上", "上田"]);
  sales.column("金額").setValues([100, 200, 300]);
  sales.column("状態").setValues(["未入金", "入金済み", "未入金"]);
  book.addTable("督促リスト", [
    { name: "顧客", type: "text" },
    { name: "金額", type: "currency" },
  ]);
  writeFileSync(join(dir, "売上.frogel"), new Uint8Array(await (await writeFrogel(wb)).arrayBuffer()));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function cli(...args: string[]): { code: number | null; out: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: APP,
    env: { ...process.env, INIT_CWD: dir, FROGEL_LANG: "ja" },
    encoding: "utf-8",
  });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

async function open(): Promise<Workbook> {
  const wb = new Workbook(ctx);
  await readFrogelInto(wb, new Blob([readFileSync(join(dir, "売上.frogel"))]));
  wb.recalc();
  return wb;
}

const write = (name: string, source: string) => writeFileSync(join(dir, "macros", name), source);

describe("マクロのコマンド", () => {
  beforeEach(() => {
    const { code } = cli("init", "macros", "売上.frogel");
    expect(code).toBe(0);
  });

  it("init は型定義・tsconfig.json・package.json・例のマクロを書き、例は動く（変わらなければ書き戻さない）", () => {
    for (const name of ["frogel.d.ts", "book.d.ts", "tsconfig.json", "package.json", "例.ts"]) expect(existsSync(join(dir, "macros", name))).toBe(true);
    expect(readFileSync(join(dir, "macros", "book.d.ts"), "utf-8")).toContain('"状態": "未入金" | "入金済み";');
    const before = statSync(join(dir, "売上.frogel")).mtimeMs;
    const { code, out } = cli("run", "macros/例.ts", "売上.frogel");
    expect(out).toContain("売上: 3");
    expect(out).toContain("変わったところはないので、書き戻していません");
    expect(code).toBe(0);
    expect(statSync(join(dir, "売上.frogel")).mtimeMs).toBe(before);
  }, 30_000);

  it("マクロで変えたブックを書き戻す", async () => {
    write(
      "督促.ts",
      `import type { Book } from "frogel";
export default function (book: Book): void {
  const sales = book.table("売上");
  const state = sales.column("状態").values();
  const unpaid = sales.rowsWhere((i) => state[i] === "未入金");
  book.table("督促リスト").replaceRows(sales, unpaid, ["顧客", "金額"]);
  console.log(\`\${unpaid.length} 件\`);
}
`,
    );
    const { code, out } = cli("run", "macros/督促.ts", "売上.frogel");
    expect(out).toContain("2 件");
    expect(out).toContain("売上.frogel に書き戻しました");
    expect(code).toBe(0);
    const list = macroBook(await open()).table("督促リスト");
    expect(list.column("顧客").values()).toEqual(["青木", "上田"]);
    expect(list.column("金額").values()).toEqual([100, 300]);
  }, 30_000);

  it("型の誤りがあれば、場所と理由を出して動かさない", async () => {
    write(
      "誤り.ts",
      `import type { Book } from "frogel";
export default function (book: Book): void {
  const amount: string = book.table("売上").column("金額").values()[0] ?? "";
  book.table("売り上げ");
}
`,
    );
    const { code, out } = cli("run", "macros/誤り.ts", "売上.frogel");
    expect(code).toBe(1);
    expect(out).toContain("型の誤りがあるので、動かしません");
    expect(out).toMatch(/macros\/誤り\.ts:3:9 error TS2322/);
    expect(out).toMatch(/macros\/誤り\.ts:4:14 error TS2345/);
  }, 30_000);

  it("既定の書き出しの形が違えば、形を示して止める", () => {
    write("形.ts", `export default function (book: number): void { void book; }\n`);
    const { code, out } = cli("run", "macros/形.ts", "売上.frogel");
    expect(code).toBe(1);
    expect(out).toContain("export default function (book: Book): void");
  }, 30_000);

  it("JavaScript と、型の確かめを外す書き方は断る", () => {
    write("古い.js", `export default function () {}\n`);
    let r = cli("run", "macros/古い.js", "売上.frogel");
    expect(r.code).toBe(1);
    expect(r.out).toContain("JavaScript では書けません");
    write("外す.ts", `// @ts-ignore\nexport default function (): void {}\n`);
    r = cli("run", "macros/外す.ts", "売上.frogel");
    expect(r.code).toBe(1);
    expect(r.out).toContain("型の確かめを外す書き方があるので、動かしません");
    expect(r.out).toContain("macros/外す.ts:1 @ts-ignore");
  }, 30_000);

  it("動かしている途中の誤りは、行を出して止め、ブックは変えない", () => {
    write(
      "途中.ts",
      `import type { Book } from "frogel";
export default function (book: Book): void {
  const sales = book.table("売上");
  sales.column("金額").setValues([1, 2, 3]);
  sales.column("金額").setValues([1, 2]);
}
`,
    );
    const before = readFileSync(join(dir, "売上.frogel"));
    const { code, out } = cli("run", "macros/途中.ts", "売上.frogel");
    expect(code).toBe(1);
    expect(out).toContain("マクロが途中で止まりました。ブックは変えていません。");
    expect(out).toContain("macros/途中.ts の 5行目");
    expect(out).toContain("2個の値を入れようとしましたが、表は 3行です");
    expect(readFileSync(join(dir, "売上.frogel")).equals(before)).toBe(true);
  }, 30_000);

  it("通信とファイルへの書き込みは、権限の仕組みで止まる", () => {
    write(
      "通信.ts",
      `import type { Book } from "frogel";
type Fetch = (url: string) => Promise<unknown>;
export default async function (book: Book): Promise<void> {
  void book;
  await (globalThis as unknown as { fetch: Fetch }).fetch("http://127.0.0.1:45678/");
}
`,
    );
    let r = cli("run", "macros/通信.ts", "売上.frogel");
    expect(r.code).toBe(1);
    expect(r.out).toContain("マクロが途中で止まりました");
    expect(r.out).toContain("ERR_ACCESS_DENIED");

    const target = join(dir, "書いた.txt");
    write(
      "書く.ts",
      `import type { Book } from "frogel";
type Fs = { writeFileSync(path: string, data: string): void };
type Process = { getBuiltinModule(name: string): Fs };
export default function (book: Book): void {
  void book;
  (globalThis as unknown as { process: Process }).process.getBuiltinModule("node:fs").writeFileSync(${JSON.stringify(target)}, "x");
}
`,
    );
    r = cli("run", "macros/書く.ts", "売上.frogel");
    expect(r.code).toBe(1);
    expect(r.out).toContain("ERR_ACCESS_DENIED");
    expect(existsSync(target)).toBe(false);
  }, 30_000);

  it("Frogel 形式でないブックは断る", () => {
    writeFileSync(join(dir, "売上.csv"), "a\n1\n");
    const { code, out } = cli("run", "macros/例.ts", "売上.csv");
    expect(code).toBe(1);
    expect(out).toContain("Frogel 形式（.frogel）ではありません");
  }, 30_000);

  it("ブックの表や列が変わったら、型定義を作り直すよう知らせる", async () => {
    const wb = await open();
    wb.addTableWithColumns("新しい表", [{ name: "a", type: "text" }]);
    writeFileSync(join(dir, "売上.frogel"), new Uint8Array(await (await writeFrogel(wb)).arrayBuffer()));
    const { out } = cli("run", "macros/例.ts", "売上.frogel");
    expect(out).toContain("型定義が、今のブックや API と合っていません");
    expect(cli("types", "macros", "売上.frogel").code).toBe(0);
    expect(cli("run", "macros/例.ts", "売上.frogel").out).not.toContain("合っていません");
  }, 30_000);
});
