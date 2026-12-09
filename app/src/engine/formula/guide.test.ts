import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta } from "../../shared/schema";
import { guideFunctions, guideLookupTable, guideSampleRow } from "../../shared/formulaGuide";
import { msg, setLocale, type Locale } from "../../shared/i18n";
import en from "../../shared/i18n/en";
import fr from "../../shared/i18n/fr";
import { ja } from "../../shared/i18n/ja";
import zh from "../../shared/i18n/zh";
import { createColumn } from "../store/column";
import { Table } from "../store/table";
import { Workbook } from "../workbook";
import { FUNCTION_NAMES } from "./compile";

// ヘルプの「数式の書き方」（src/shared/formulaGuide.ts。中身は言語ごとの文言の表）が、エンジンと食い違っていないかを、4言語とも確かめる

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 9, 12, 0, 0));
});
afterAll(async () => {
  vi.useRealTimers();
  await setLocale("ja");
});

/** 例の行が1行ある表と、結果を入れる列（「結果」）。LOOKUP・EXISTS の例で引くテーブルも作る */
function sampleBook(): Workbook {
  const t = new Table("t1", "例");
  guideSampleRow().forEach((c, i) => {
    const meta: ColumnMeta = { id: `c${i + 1}`, name: c.name, type: c.type, format: { ...DEFAULT_FORMAT }, options: [], width: 120 };
    t.columns.push({ meta, data: createColumn(c.type) });
  });
  const out: ColumnMeta = { id: "out", name: "結果", type: "text", format: { ...DEFAULT_FORMAT }, options: [], width: 120 };
  t.columns.push({ meta: out, data: createColumn("text") });
  t.nextColumnId = guideSampleRow().length + 1;
  const wb = new Workbook(() => ({ currentYear: 2026 }));
  wb.addTable(t);
  wb.pasteCells("t1", 0, 0, [guideSampleRow().map((c) => c.value)]);
  const lookup = guideLookupTable();
  const t2 = new Table("t2", lookup.name);
  lookup.columns.forEach((c, i) => {
    const meta: ColumnMeta = { id: `c${i + 1}`, name: c.name, type: c.type, format: { ...DEFAULT_FORMAT }, options: [], width: 120 };
    t2.columns.push({ meta, data: createColumn(c.type) });
  });
  t2.nextColumnId = lookup.columns.length + 1;
  wb.addTable(t2);
  wb.pasteCells("t2", 0, 0, lookup.rows.map((r) => [...r]));
  return wb;
}

const TABLES = { ja, en, zh, fr } as const;

describe.each(Object.keys(TABLES) as Locale[])("数式の書き方（ヘルプ）：%s", (locale) => {
  beforeAll(() => setLocale(locale));

  it("使える関数がすべて載っていて、ない関数は載っていない", () => {
    const listed = guideFunctions().flatMap((g) => g.entries.map((e) => e.name)).sort();
    expect(listed).toEqual([...FUNCTION_NAMES].sort());
  });

  it("例の行の値が、そのとおりに入る", () => {
    const wb = sampleBook();
    const row = wb.table("t1").readRows(0, 1).map((c) => c[0]);
    const want = guideSampleRow().map((c) => (c.type === "currency" ? `¥${c.value}` : c.type === "datetime" ? c.value.slice(0, 16) : c.value));
    expect(row.slice(0, guideSampleRow().length)).toEqual(want);
  });

  // 表は読み込んでから並べる（it.each の名前に使うため、ここでは言語ごとの表を直接見る）
  const table = TABLES[locale].guide;
  const entries = [...table.operators.entries, ...table.functions.flatMap((g) => g.entries)];
  it.each(entries.map((e) => [e.name, e.example, e.result] as const))("%s：%s → %s", (_name, example, result) => {
    const wb = sampleBook();
    wb.setFormula("t1", "out", example);
    const t = wb.table("t1");
    expect(t.errorMessages(0, 1)).toBeUndefined();
    const shown = t.readRows(0, 1).at(-1)![0];
    expect(shown === "" ? msg.help.formulaEmpty : shown).toBe(result);
  });

  it("よくある別の名前の関数は、正しい名前を案内する（どの言語でも）", () => {
    const wb = sampleBook();
    expect(() => wb.setFormula("t1", "out", "AVG([%s])".replace("%s", guideSampleRow()[3]!.name))).toThrow(msg.formulaAliases.AVG);
  });
});

it("数式の誤りに添える関数の書き方は、ヘルプの書き方と同じ", async () => {
  await setLocale("en");
  const wb = sampleBook();
  expect(() => wb.setFormula("t1", "out", "ROUND(1, 2, 3)")).toThrow("Usage: ROUND(number, decimal places)");
  expect(() => wb.setFormula("t1", "out", "SUM(1, 2, 3)")).toThrow("Usage: SUM(value[, condition])");
  await setLocale("ja");
});
