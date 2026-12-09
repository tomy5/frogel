import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta } from "../../shared/schema";
import { GUIDE_FUNCTIONS, GUIDE_OPERATORS, GUIDE_SAMPLE_ROW } from "../../shared/formulaGuide";
import { createColumn } from "../store/column";
import { Table } from "../store/table";
import { Workbook } from "../workbook";
import { FUNCTION_NAMES } from "./compile";

// ヘルプの「数式の書き方」（src/shared/formulaGuide.ts）が、エンジンと食い違っていないかを確かめる

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 9, 12, 0, 0));
});
afterAll(() => vi.useRealTimers());

/** 例の行が1行ある表と、結果を入れる列（「結果」） */
function sampleBook(): Workbook {
  const t = new Table("t1", "例");
  GUIDE_SAMPLE_ROW.forEach((c, i) => {
    const meta: ColumnMeta = { id: `c${i + 1}`, name: c.name, type: c.type, format: { ...DEFAULT_FORMAT }, options: [], width: 120 };
    t.columns.push({ meta, data: createColumn(c.type) });
  });
  const out: ColumnMeta = { id: "out", name: "結果", type: "text", format: { ...DEFAULT_FORMAT }, options: [], width: 120 };
  t.columns.push({ meta: out, data: createColumn("text") });
  t.nextColumnId = GUIDE_SAMPLE_ROW.length + 1;
  const wb = new Workbook(() => ({ currentYear: 2026 }));
  wb.addTable(t);
  wb.pasteCells("t1", 0, 0, [GUIDE_SAMPLE_ROW.map((c) => c.value)]);
  return wb;
}

describe("数式の書き方（ヘルプ）", () => {
  it("使える関数がすべて載っていて、ない関数は載っていない", () => {
    const listed = GUIDE_FUNCTIONS.flatMap((g) => g.entries.map((e) => e.name)).sort();
    expect(listed).toEqual([...FUNCTION_NAMES].sort());
  });

  it("例の行の値が、そのとおりに入る", () => {
    const wb = sampleBook();
    const row = wb.table("t1").readRows(0, 1).map((c) => c[0]);
    expect(row.slice(0, GUIDE_SAMPLE_ROW.length)).toEqual(["りんごジュース", "ab-012", "¥980", "3", "2026-12-09", "2026-12-20", "2026-12-09 09:30", "FALSE", ""]);
  });

  const entries = [...GUIDE_OPERATORS.entries, ...GUIDE_FUNCTIONS.flatMap((g) => g.entries)];
  it.each(entries.map((e) => [e.name, e.example, e.result] as const))("%s：%s → %s", (_name, example, result) => {
    const wb = sampleBook();
    wb.setFormula("t1", "out", example);
    const t = wb.table("t1");
    expect(t.errorMessages(0, 1)).toBeUndefined();
    const shown = t.readRows(0, 1).at(-1)![0];
    expect(shown === "" ? "（空）" : shown).toBe(result);
  });
});
