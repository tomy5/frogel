import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CHOICE_COLOR_ORDER, DEFAULT_FORMAT, type ChoiceOption, type ColumnMeta } from "../../src/shared/schema";
import { readFrogelInto, writeFrogel } from "../../src/engine/file/frogel";
import { createColumn } from "../../src/engine/store/column";
import { Table } from "../../src/engine/store/table";
import { defaultContext } from "../../src/engine/types/values";
import { Workbook } from "../../src/engine/workbook";
import { FORMULA_SAMPLE, FORMULA_SAMPLE_FILE } from "../../scripts/formulaSample";

// 計算列のサンプル（samples/frogel/15_数式.frogel）が、今の版で開けて、思ったとおりに計算されるかを確かめる
// WRITE_SAMPLES=1 のとき（npm run samples）は、scripts/formulaSample.ts から作り直して書き出す

const path = fileURLToPath(new URL(`../../../samples/frogel/${FORMULA_SAMPLE_FILE}`, import.meta.url));

function build(): Workbook {
  const wb = new Workbook(defaultContext);
  for (const spec of FORMULA_SAMPLE) {
    const t = new Table(wb.newTableId(), spec.name);
    spec.columns.forEach((c, i) => {
      // 選択肢は、出てくる順に色を付けて先に用意する
      const labels = c.type === "choice" ? [...new Set(spec.rows.map((r) => r[i]!).filter((v) => v !== ""))] : [];
      const options: ChoiceOption[] = labels.map((label, k) => ({ id: k + 1, label, color: CHOICE_COLOR_ORDER[k % CHOICE_COLOR_ORDER.length]! }));
      const meta: ColumnMeta = { id: `c${i + 1}`, name: c.name, type: c.type, format: { ...DEFAULT_FORMAT }, options, width: c.width ?? 120 };
      t.columns.push({ meta, data: createColumn(c.type) });
    });
    t.nextColumnId = spec.columns.length + 1;
    wb.addTable(t);
    wb.pasteCells(t.id, 0, 0, spec.rows);
    const ids = wb.addColumns(t.id, spec.columns.length, spec.formulas.length);
    spec.formulas.forEach((f, i) => {
      wb.updateColumn(t.id, ids[i]!, { name: f.name, width: f.width ?? 120 });
      wb.setFormula(t.id, ids[i]!, f.formula);
    });
  }
  return wb;
}

/** 表ごとに、列名・型・式と、計算できない行の数 */
const summary = (wb: Workbook) =>
  wb.tables.map((t) => ({
    name: t.name,
    rows: t.rowCount,
    columns: t.columns.map((c) => ({ name: c.meta.name, type: c.meta.type, formula: c.meta.formula, errors: c.errors?.count ?? 0 })),
  }));

describe(`計算列のサンプル（${FORMULA_SAMPLE_FILE}）`, () => {
  it.runIf(process.env.WRITE_SAMPLES)("作り直して書き出す", async () => {
    const blob = await writeFrogel(build(), { now: new Date(2026, 11, 9, 9, 0, 0) });
    await writeFile(path, new Uint8Array(await blob.arrayBuffer()));
  });

  it("今の版で開けて、作るときの中身と同じになる", async () => {
    const opened = new Workbook(defaultContext);
    await readFrogelInto(opened, new Blob([await readFile(path)]));
    opened.recalc(); // 開いたあとに計算する（handler と同じ）
    const built = build();
    expect(summary(opened)).toEqual(summary(built));
    opened.tables.forEach((t, i) => expect(t.readRows(0, t.rowCount)).toEqual(built.tables[i]!.readRows(0, t.rowCount)));
  });

  it("計算できない行は、わざと入れた行だけ", () => {
    const wb = build();
    wb.tables.forEach((t, i) => {
      const spec = FORMULA_SAMPLE[i]!;
      expect(t.rowCount).toBe(spec.rows.length);
      // 値の列は、書いたとおりの型のまま（値から型が変わっていない）
      expect(t.columns.slice(0, spec.columns.length).map((c) => c.meta.type)).toEqual(spec.columns.map((c) => c.type));
      // 値はすべて入っている（型に合わずに空になった値がない）
      const values = t.readRows(0, t.rowCount);
      spec.columns.forEach((_c, k) => expect(values[k]!.filter((v) => v !== "").length).toBe(spec.rows.filter((r) => r[k] !== "").length));
      expect(t.columns.slice(spec.columns.length).map((c) => [c.meta.name, c.errors?.count ?? 0])).toEqual(spec.formulas.map((f) => [f.name, f.errors]));
    });
  });
});
