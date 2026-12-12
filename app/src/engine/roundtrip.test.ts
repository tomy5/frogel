// 書き出して読み直すと元に戻ることを、形式ごとに確かめる。
// - .frogel：型・書式・空の行を含めてすべて戻る（アプリで保存するときは、書き出す前に空の行・列を除く）
// - CSV・TSV：型は残らないので、元の型を渡して読む。値・空値・行数が戻る
// - XLSX：型はセルの種類と値から決まる。読むときに空の行は飛ばすので（設計書の「Excel 形式を開く」）、空でない行だけの表で比べる
import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, defaultWidth, type ColumnMeta, type ColumnType } from "../shared/schema";
import { readFrogelInto, writeFrogel } from "./file/frogel";
import { regionToTable } from "./file/sheetGrid";
import { writeXlsx, xmlAttr, xmlText } from "./file/xlsx";
import { readXlsx } from "./file/xlsxReader";
import { attr, decodeExcelEscapes, decodeXml } from "./file/xml";
import { importCsv } from "./io/csvLoader";
import { writeCsv } from "./io/csvWriter";
import type { Delimiter } from "./io/csvTokenizer";
import { createColumn } from "./store/column";
import type { CellRaw } from "./types/values";
import { Table } from "./store/table";
import { randomInt, randomText, seededRandom } from "./testing";
import { defaultContext } from "./types/values";
import { Workbook } from "./workbook";

const ctx = defaultContext();
const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

type Spec = { name: string; type: ColumnType; values: (CellRaw | null)[]; options?: ColumnMeta["options"] };

function tableOf(specs: Spec[], name = "表"): Table {
  const table = new Table("t1", name);
  table.columns = specs.map((s, i) => {
    const data = createColumn(s.type);
    for (const v of s.values) data.push(v);
    const meta: ColumnMeta = { id: `c${i + 1}`, name: s.name, type: s.type, format: { ...DEFAULT_FORMAT }, options: s.options ?? [], width: defaultWidth(s.type) };
    return { meta, data };
  });
  table.nextColumnId = specs.length + 1;
  table.resetOrder(specs[0]!.values.length);
  return table;
}

/** 列名・型・値（選択肢は名前）を、表示順で */
function contents(table: Table) {
  return table.columns.map(({ meta, data }) => ({
    name: meta.name,
    type: meta.type,
    values: Array.from({ length: table.rowCount }, (_, r) => {
      const slot = table.slot(r);
      if (data.isNull(slot)) return null;
      return meta.type === "choice" ? meta.options.find((o) => o.id === data.get(slot))!.label : data.get(slot);
    }),
  }));
}

async function viaCsv(table: Table, delimiter: Delimiter): Promise<Table> {
  const specs = table.columns.map(({ meta }) => ({ type: meta.type, format: meta.format, options: meta.options }));
  const result = await importCsv(await writeCsv(table, undefined, delimiter), specs, { id: "t1", name: table.name, ctx, delimiter });
  expect(result.failures).toEqual([]);
  return result.table;
}

async function viaXlsx(table: Table): Promise<Table> {
  const { sheets } = await readXlsx((await writeXlsx([table])).file);
  expect(sheets).toHaveLength(1);
  return regionToTable(sheets[0]!, sheets[0]!.regions()[0]!, { id: "t1", ctx }).table;
}

async function viaFrogel(table: Table): Promise<Table> {
  const book = new Workbook(defaultContext);
  await readFrogelInto(book, await writeFrogel({ tables: [table], constants: [] }));
  return book.tables[0]!;
}

const OPTIONS: ColumnMeta["options"] = [
  { id: 1, label: "東京", color: "blue" },
  { id: 2, label: "大阪, 北", color: "green" },
];
const DAY = 86_400_000;

/** すべての型の列を持つ表。nulls が false なら、最初の列（番号）は空にしない */
function randomTable(seed: number, nulls: boolean): Table {
  const random = seededRandom(seed);
  const rows = 30;
  const column = (make: (r: number) => CellRaw | null) => Array.from({ length: rows }, (_, r) => (random() < 0.3 ? null : make(r)));
  // 0〜20 桁目までの小数と、15桁までの整数
  const number = () => Number(((random() - 0.5) * 10 ** randomInt(random, 12)).toPrecision(1 + randomInt(random, 15)));
  const number1 = Array.from({ length: rows }, (_, r) => r + 1);
  return tableOf([
    { name: "番号", type: "number", values: nulls ? column((r) => r + 1) : number1 },
    { name: "数, 量", type: "number", values: column(number) },
    // 1900-03-01 から先（Excel の日付で表せる範囲）
    { name: "日付", type: "date", values: column(() => -25_000 + randomInt(random, 100_000)) },
    { name: "日時", type: "datetime", values: column(() => (-25_000 + randomInt(random, 100_000)) * DAY + randomInt(random, DAY)) },
    { name: "済み", type: "boolean", values: column(() => randomInt(random, 2)) },
    { name: "支店", type: "choice", values: column(() => 1 + randomInt(random, 2)), options: OPTIONS },
    // 文字だけの列だと分かるよう、始まりに行ごとに違う文字を付ける（XLSX では値から型を決めるため）
    { name: "_x0041_x0042_", type: "text", values: column((r) => `文${r}${randomText(random, 6)}`) },
  ]);
}

describe("すべての型の表を、書き出して読み直す", () => {
  it.each(SEEDS)("種 %i", async (seed) => {
    const withBlanks = randomTable(seed, true);
    expect(contents(await viaFrogel(withBlanks))).toEqual(contents(withBlanks));
    expect(contents(await viaCsv(withBlanks, ","))).toEqual(contents(withBlanks));
    expect(contents(await viaCsv(withBlanks, "\t"))).toEqual(contents(withBlanks));
    const filled = randomTable(seed, false);
    expect(contents(await viaXlsx(filled))).toEqual(contents(filled));
  });
});

describe("1列だけの表の空値", () => {
  const values: Record<string, [ColumnType, CellRaw]> = {
    テキスト: ["text", "A"],
    数値: ["number", 1.5],
    通貨: ["currency", 1200],
    日付: ["date", 20_000],
    日時: ["datetime", 20_000 * DAY + 1],
    真偽値: ["boolean", 0],
    選択肢: ["choice", 2],
  };
  const patterns: Record<string, string> = { 先頭: "-A", 中央: "A-A", 末尾: "A-", 続けて: "A--A--", すべて: "---" };
  for (const [typeName, [type, value]] of Object.entries(values)) {
    it.each(Object.entries(patterns))(`${typeName}の列：%s`, async (_, pattern) => {
      const table = tableOf([{ name: "列", type, values: [...pattern].map((c) => (c === "-" ? null : value)), options: type === "choice" ? OPTIONS : [] }]);
      for (const delimiter of [",", "\t"] as const) expect(contents(await viaCsv(table, delimiter))).toEqual(contents(table));
      expect(contents(await viaFrogel(table))).toEqual(contents(table));
    });
  }

  it("1列のときだけ \"\" と書き、2列以上では今までどおり何も書かない", async () => {
    const text = async (t: Table) => new TextDecoder().decode(await (await writeCsv(t)).arrayBuffer());
    expect(await text(tableOf([{ name: "a", type: "text", values: ["A", null] }]))).toBe('a\r\nA\r\n""\r\n');
    const two: Spec[] = [{ name: "a", type: "text", values: ["A", null] }, { name: "b", type: "number", values: [null, null] }];
    expect(await text(tableOf(two))).toBe("a,b\r\nA,\r\n,\r\n");
    expect(contents(await viaCsv(tableOf(two), ","))).toEqual(contents(tableOf(two)));
  });
});

describe("Excel の _xHHHH_ に見える文字", () => {
  const TEXTS = [
    "_x0041_", "_x005F_", "_x000D_", "_x0041_x0042_", "_x0041__x0042_", "_x005F_x0041_", "_x0041_x0042_x0043_", "_x00e9_",
    // すぐ後の制御文字・改行・タブを _xHHHH_ と書くと、_x0041_ の形ができてしまう値
    "_x0041\u0001", "_x0041\r\n", "_x0041\n", "_x0041\t", "\u0001x0041_", "東京_x0041_x0042_😀𠮷", "<&>\"']]>", " 前後 ", "1行目\r\n2行目\t値",
    // XML に書けない文字（U+FFFE・U+FFFF と、対になっていないサロゲート）
    "a\ufffeb", "\uffff", "a\ud83d", "\ude00b", "\ude00\ud83d", "\ud83d😀\ude00", "_x0041\ufffe", "_x0041\ud83d",
  ];
  const decodeText = (s: string) => decodeExcelEscapes(decodeXml(s));
  const decodeAttr = (s: string) => decodeExcelEscapes(attr(` name="${s}"`, "name")!);

  it.each(TEXTS)("%j は、要素の中身でも属性の値でも元に戻る", (s) => {
    expect(decodeText(xmlText(s))).toBe(s);
    expect(decodeAttr(xmlAttr(s))).toBe(s);
  });

  it.each(Array.from({ length: 500 }, (_, i) => i + 1).filter((n) => n % 50 === 1))("乱数の文字 50 個ずつ：種 %i から", (first) => {
    for (let seed = first; seed < first + 50; seed++) {
      const s = randomText(seededRandom(seed), 12);
      expect(decodeText(xmlText(s)), `種 ${seed}`).toBe(s);
      expect(decodeAttr(xmlAttr(s)), `種 ${seed}`).toBe(s);
    }
  });

  it("実際の .xlsx を読み直しても、値（共有の文字・直接書く文字）が変わらない", async () => {
    // 同じ値の多い列は共有の文字に、行ごとに違う列はセルに直接書かれる
    const repeated = Array.from({ length: 4 }, () => TEXTS).flat();
    const table = tableOf([
      { name: "くり返し", type: "text", values: repeated },
      { name: "番号付き", type: "text", values: repeated.map((s, i) => `${s}${i}番`) },
    ]);
    const { sheets } = await readXlsx((await writeXlsx([table])).file);
    const read = [0, 1].map((c) => repeated.map((_, r) => sheets[0]!.text(r + 1, c)));
    expect(read).toEqual([repeated, repeated.map((s, i) => `${s}${i}番`)]);
  });

  it("列名・テーブル名・選択肢も変わらない", async () => {
    const name = "_x0041_x0042_";
    // 選択肢は、入力規則に直接書くとき（1つ目）と、隠したシートに並べるとき（, があるので2つ目）
    for (const other of ["大阪", "大阪, 北"]) {
      const options: ColumnMeta["options"] = [{ id: 1, label: name, color: "blue" }, { id: 2, label: other, color: "green" }];
      const table = await viaXlsx(tableOf([{ name, type: "choice", values: [1, 2], options }], name));
      expect(table.name).toBe(name);
      expect(contents(table)).toEqual([{ name, type: "choice", values: [name, other] }]);
      expect(table.columns[0]!.meta.options.map((o) => o.label)).toEqual([name, other]);
    }
  });
});
