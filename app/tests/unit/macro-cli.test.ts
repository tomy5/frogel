import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { build } from "vite";
import { readFrogelInto, writeFrogel } from "../../src/engine/file/frogel";
import { Workbook } from "../../src/engine/workbook";
import { macroBook } from "../../src/macro/api";
import { DEBUG_PORT } from "../../src/macro/frogelTypes";
import { MACRO_SAMPLE_BOOK, MACRO_SAMPLE_DIR } from "../../scripts/macroSample";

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

describe("1手ずつ動かす（--slow・debug）", () => {
  beforeEach(() => {
    expect(cli("init", "macros", "売上.frogel").code).toBe(0);
  });

  const backup = () => join(dir, "売上.before.frogel");

  /** 金額を書き換え、行を足し、そのあと止まるマクロ（1手ずつなら、止まる前の2手はブックに書き戻してある） */
  const stopsAfterTwoSteps = `import type { Book } from "frogel";
export default function (book: Book): void {
  const sales = book.table("売上");
  sales.column("金額").setValues([1, 2, 3]);
  sales.addRows(1);
  throw new Error("ここで止める");
}
`;

  it("--slow では1手ごとに書き戻す。途中で止まったら止まった所まで変わっていて、動かす前の写しを残し、戻し方を出す", async () => {
    write("止まる.ts", stopsAfterTwoSteps);
    const { code, out } = cli("run", "macros/止まる.ts", "売上.frogel", "--slow", "0");
    expect(code).toBe(1);
    expect(out).toContain("1手ずつブックに書き戻します");
    expect(out).toContain("ここで止める");
    expect(out).toContain("止まった所まで変わっています。元に戻すには、売上.before.frogel を 売上.frogel の名前に変えてください");
    const sales = macroBook(await open()).table("売上");
    expect(sales.column("金額").values()).toEqual([1, 2, 3, null]);
    // 写しは動かす前のまま
    const before = new Workbook(ctx);
    await readFrogelInto(before, new Blob([readFileSync(backup())]));
    expect(macroBook(before).table("売上").column("金額").values()).toEqual([100, 200, 300]);
    expect(existsSync(join(dir, "売上.frogel.macro-step"))).toBe(false);
  }, 30_000);

  it("--slow で最後まで動いたら、写しを消し、圧縮したブックで置き換える。待つ時間のぶん遅くなる", async () => {
    write(
      "二手.ts",
      `import type { Book } from "frogel";
export default function (book: Book): void {
  const sales = book.table("売上");
  sales.column("金額").setValues([1, 2, 3]);
  sales.addRows(1);
}
`,
    );
    const started = Date.now();
    const { code, out } = cli("run", "macros/二手.ts", "売上.frogel", "--slow", "300");
    expect(out).toContain("写し 売上.before.frogel を消しました");
    expect(code).toBe(0);
    expect(Date.now() - started).toBeGreaterThanOrEqual(600);
    expect(existsSync(backup())).toBe(false);
    expect(macroBook(await open()).table("売上").column("金額").values()).toEqual([1, 2, 3, null]);
  }, 30_000);

  it("前の写しが残っていれば、黙って上書きせずに止める（ブックも変えない）", () => {
    writeFileSync(backup(), "前の写し");
    write("止まる.ts", stopsAfterTwoSteps);
    const before = statSync(join(dir, "売上.frogel")).mtimeMs;
    const { code, out } = cli("run", "macros/止まる.ts", "売上.frogel", "--slow", "0");
    expect(code).toBe(1);
    expect(out).toContain("売上.before.frogel がすでにあります");
    expect(readFileSync(backup(), "utf-8")).toBe("前の写し");
    expect(statSync(join(dir, "売上.frogel")).mtimeMs).toBe(before);
  });

  it("型の誤りで動かさなかったときは、写しを残さない", () => {
    write("誤り.ts", `import type { Book } from "frogel";\nexport default function (book: Book): void {\n  const n: number = "a";\n  void n; void book;\n}\n`);
    const { code } = cli("run", "macros/誤り.ts", "売上.frogel", "--slow", "0");
    expect(code).toBe(1);
    expect(existsSync(backup())).toBe(false);
  }, 30_000);

  it("--slow のあとが数でなければ、理由を出して止める", () => {
    const { code, out } = cli("run", "macros/例.ts", "売上.frogel", "--slow", "はやく");
    expect(code).toBe(1);
    expect(out).toContain("--slow のあとには、待つ時間をミリ秒の整数");
  });

  it("init は VS Code の launch.json も書く（デバッグの構成と、つなぐポート）", () => {
    const launch = JSON.parse(readFileSync(join(dir, "macros", ".vscode", "launch.json"), "utf-8"));
    expect(launch.compounds[0].name).toBe("Frogel：マクロをデバッグ");
    const attach = launch.configurations.find((c: { request: string }) => c.request === "attach");
    expect(attach.port).toBe(DEBUG_PORT);
    const start = launch.configurations.find((c: { runtimeArgs?: string[] }) => c.runtimeArgs?.includes("debug"));
    expect(start.runtimeArgs).toEqual(["run", "macro", "--", "debug", "${file}", realpathSync(join(dir, "売上.frogel"))]);
    expect(start.cwd).toBe(realpathSync(APP));
  });

  it("debug はデバッガーの口を開いて待ち、つないで続けさせると最後まで動く", async () => {
    write(
      "二手.ts",
      `import type { Book } from "frogel";
export default function (book: Book): void {
  book.table("売上").column("金額").setValues([7, 8, 9]);
}
`,
    );
    const child = spawn(process.execPath, [CLI, "debug", "macros/二手.ts", "売上.frogel"], {
      cwd: APP,
      env: { ...process.env, INIT_CWD: dir, FROGEL_LANG: "ja" },
    });
    let out = "";
    child.stdout.on("data", (c: Buffer) => (out += c.toString("utf-8")));
    child.stderr.on("data", (c: Buffer) => (out += c.toString("utf-8")));
    const closed = new Promise<number | null>((done) => child.on("close", done));
    try {
      // 口が開くのを待つ
      let targets: { webSocketDebuggerUrl: string }[] = [];
      for (let i = 0; i < 200 && targets.length === 0; i++) {
        targets = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)
          .then((r) => r.json() as Promise<{ webSocketDebuggerUrl: string }[]>)
          .catch(() => []);
        if (targets.length === 0) await new Promise((r) => setTimeout(r, 100));
      }
      expect(out).toContain("デバッガーを待っています");
      expect(out).toContain("守り（通信やファイルの制限）が弱くなります");
      // 最初の行で止まっているので、ブックはまだ変わっていない
      expect(macroBook(await open()).table("売上").column("金額").values()).toEqual([100, 200, 300]);
      const ws = new WebSocket(targets[0]!.webSocketDebuggerUrl);
      await new Promise((r) => ws.addEventListener("open", r, { once: true }));
      ws.send(JSON.stringify({ id: 1, method: "Runtime.runIfWaitingForDebugger" }));
      // マクロが終わると、Node はデバッガーが離れるのを待つので、離れる
      for (let i = 0; i < 300 && !out.includes("Waiting for the debugger to disconnect"); i++) await new Promise((r) => setTimeout(r, 100));
      ws.close();
      expect(await closed).toBe(0);
    } finally {
      child.kill();
    }
    expect(out).toContain("売上.frogel に書き戻しました");
    expect(macroBook(await open()).table("売上").column("金額").values()).toEqual([7, 8, 9]);
    expect(existsSync(backup())).toBe(false);
  }, 60_000);

  // Windows には止める合図がない（拡張は taskkill で子ごと止める）
  it.skipIf(process.platform === "win32")("debug を途中で止めると、子のプロセスも止めてデバッガーの口を閉じる。変える前なら写しも残さない", async () => {
    write("待つ.ts", `import type { Book } from "frogel";\nexport default function (book: Book): void {\n  book.table("売上").addRows(1);\n}\n`);
    const child = spawn(process.execPath, [CLI, "debug", "macros/待つ.ts", "売上.frogel"], {
      cwd: APP,
      env: { ...process.env, INIT_CWD: dir, FROGEL_LANG: "ja" },
    });
    const closed = new Promise<number | null>((done) => child.on("close", done));
    const answers = () =>
      fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)
        .then((r) => r.ok)
        .catch(() => false);
    let opened = false;
    for (let i = 0; i < 200 && !opened; i++) {
      opened = await answers();
      if (!opened) await new Promise((r) => setTimeout(r, 100));
    }
    child.kill();
    expect(await closed).toBe(1);
    expect(opened).toBe(true);
    expect(await answers()).toBe(false);
    expect(existsSync(backup())).toBe(false);
    expect(macroBook(await open()).table("売上").rowCount).toBe(3);
  }, 60_000);

  it.skipIf(process.platform === "win32")("1手書き戻したあとで止めると、動かす前の写しを残す", async () => {
    write("二手.ts", `import type { Book } from "frogel";\nexport default function (book: Book): void {\n  book.table("売上").addRows(1);\n  book.table("売上").addRows(1);\n}\n`);
    const child = spawn(process.execPath, [CLI, "run", "macros/二手.ts", "売上.frogel", "--slow", "60000"], {
      cwd: APP,
      env: { ...process.env, INIT_CWD: dir, FROGEL_LANG: "ja" },
    });
    const closed = new Promise<number | null>((done) => child.on("close", done));
    let rows = 3;
    for (let i = 0; i < 200 && rows === 3; i++) {
      await new Promise((r) => setTimeout(r, 100));
      rows = macroBook(await open()).table("売上").rowCount;
    }
    child.kill();
    expect(await closed).toBe(1);
    expect(rows).toBe(4);
    expect(existsSync(backup())).toBe(true);
  }, 60_000);
});

describe("VS Code の拡張から使うもの（setup・FROGEL_TSC）", () => {
  it("setup は型定義・tsconfig.json・package.json を書き、例のマクロと launch.json は書かない", () => {
    const { code, out } = cli("setup", "macros", "売上.frogel");
    expect(code).toBe(0);
    expect(out).toContain("frogel.d.ts, book.d.ts, tsconfig.json, package.json");
    for (const name of ["frogel.d.ts", "book.d.ts", "tsconfig.json", "package.json"]) expect(existsSync(join(dir, "macros", name))).toBe(true);
    expect(existsSync(join(dir, "macros", "例.ts"))).toBe(false);
    expect(existsSync(join(dir, "macros", ".vscode"))).toBe(false);
  });

  it("FROGEL_TSC で型を確かめる tsc を決められる。ないパスなら理由を出して動かさない", () => {
    expect(cli("setup", "macros", "売上.frogel").code).toBe(0);
    writeFileSync(join(dir, "macros", "誤り.ts"), `import type { Book } from "frogel";\nexport default function (book: Book): void {\n  const n: number = "a";\n  void n; void book;\n}\n`);
    const tsc = join(APP, "node_modules", "typescript", "bin", "tsc");
    const given = spawnSync(process.execPath, [CLI, "run", "macros/誤り.ts", "売上.frogel"], {
      cwd: APP,
      env: { ...process.env, INIT_CWD: dir, FROGEL_LANG: "ja", FROGEL_TSC: tsc },
      encoding: "utf-8",
    });
    expect(`${given.stdout}${given.stderr}`).toContain("型の誤りがあるので、動かしません");
    const missing = spawnSync(process.execPath, [CLI, "run", "macros/誤り.ts", "売上.frogel"], {
      cwd: APP,
      env: { ...process.env, INIT_CWD: dir, FROGEL_LANG: "ja", FROGEL_TSC: join(dir, "ない", "tsc") },
      encoding: "utf-8",
    });
    expect(missing.status).toBe(1);
    expect(`${missing.stdout}${missing.stderr}`).toContain("型を確かめる TypeScript");
  }, 30_000);
});

// samples/macros/ のマクロを、フォルダごと一時フォルダに写して動かす（サンプルのブックは変えない）
describe("サンプルのマクロ", () => {
  const sample = () => join(dir, "sample");
  const book = () => join(sample(), MACRO_SAMPLE_BOOK);
  beforeEach(() => {
    cpSync(join(APP, "..", "samples", MACRO_SAMPLE_DIR), sample(), { recursive: true });
  });

  const runSample = (name: string) => {
    const r = cli("run", join("sample", name), join("sample", MACRO_SAMPLE_BOOK));
    expect(r.code, r.out).toBe(0);
    return r.out;
  };
  const opened = async () => {
    const wb = new Workbook(ctx);
    await readFrogelInto(wb, new Blob([readFileSync(book())]));
    wb.recalc();
    return macroBook(wb);
  };

  it("01：未入金の行を、督促リストに期日の早い順で写す（2回動かしても同じ）", async () => {
    expect(runSample("01_督促リスト.ts")).toContain("未入金の 7 件を督促リストに写しました");
    runSample("01_督促リスト.ts");
    const list = (await opened()).table("督促リスト");
    expect(list.column("顧客").values()).toEqual(["上田書房", "小川食品", "木村薬局", "斎藤印刷", "鈴木運輸", "田中工務店", "中村設計"]);
    expect(list.column("期日").values()[0]).toBe("2025-04-12");
  }, 30_000);

  it("02：税込の金額を、1円未満を切り捨てて入れる", async () => {
    runSample("02_税込を計算.ts");
    expect((await opened()).table("売上").column("税込").values()).toEqual([
      13200, 63800, 8250, 253000, 20240, 105600, 4730, 451000, 17380, 36300, 79200, 137500, 10780, 59400, 29150,
    ]);
  }, 30_000);

  it("03：支店ごとの件数と合計を、合計の大きい順で入れる（2回動かしても同じ）", async () => {
    runSample("03_支店別の集計.ts");
    runSample("03_支店別の集計.ts");
    const out = (await opened()).table("支店別");
    expect(out.column("支店").values()).toEqual(["大阪", "東京", "福岡"]);
    expect(out.column("件数").values()).toEqual([5, 6, 4]);
    expect(out.column("合計").values()).toEqual([637900, 388100, 146300]);
  }, 30_000);

  it("04：決めた日より前の行を消す", async () => {
    expect(runSample("04_古い行を消す.ts")).toContain("2025-04-01 より前の 3 行を消しました（残りは 12 行）");
    const sales = (await opened()).table("売上");
    expect(sales.rowCount).toBe(12);
    expect(sales.column("伝票番号").values()[0]).toBe("S-0004");
  }, 30_000);

  it("05：電話番号の書き方をそろえる（分けられない値はそのまま）", async () => {
    expect(runSample("05_電話番号をそろえる.ts")).toContain("9 件の電話番号の書き方をそろえました");
    expect((await opened()).table("売上").column("電話番号").values()).toEqual([
      "03-1234-5678", "06-6123-4567", "092-711-2345", "03-3210-9876", "090-1234-5678", "092-761-0000", "080-2345-6789", "06-6345-1200",
      "03-5555-0101", "092-712-3456", "03-6789-0123", "070-1111-2222", "092-711-3333", "03-4444-5555", "不明",
    ]);
  }, 30_000);

  it("フォルダの型定義は今のブックと合っている（古いと知らせない）", () => {
    expect(runSample("01_督促リスト.ts")).not.toContain("合っていません");
  }, 30_000);
});
