import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta, type ColumnType } from "../../shared/schema";
import { readFrogelInto, writeFrogel } from "../file/frogel";
import { createColumn } from "../store/column";
import { Table } from "../store/table";
import { EditError, formulaInCellMessage, Workbook } from "../workbook";

const ctx = () => ({ currentYear: 2026 });

function meta(id: string, name: string, type: ColumnType, extra: Partial<ColumnMeta> = {}): ColumnMeta {
  return { id, name, type, format: { ...DEFAULT_FORMAT }, options: [], width: 120, ...extra };
}

/** 商品・単価（通貨）・数量・計（空の列）の4列 */
function sales(): Table {
  const t = new Table("t1", "売上");
  const specs: [ColumnMeta, (number | string | null)[]][] = [
    [meta("c1", "商品", "text"), ["りんご", "みかん", "ぶどう"]],
    [meta("c2", "単価", "currency"), [100, 200, null]],
    [meta("c3", "数量", "number"), [3, 0, 2]],
    [meta("c4", "計", "text"), ["x", null, null]],
  ];
  for (const [m, values] of specs) {
    const data = createColumn(m.type);
    values.forEach((v) => data.push(v));
    t.columns.push({ meta: m, data });
  }
  t.nextColumnId = 5;
  t.resetOrder(3);
  return t;
}

let wb: Workbook;
const t = () => wb.table("t1");
const col = (name: string) => t().columns.find((c) => c.meta.name === name)!;
const shown = (name: string) => t().readRows(0, t().rowCount)[t().columns.indexOf(col(name))]!;
const errorsOf = (name: string) => t().errorMessages(0, t().rowCount)?.find((e) => e.col === t().columns.indexOf(col(name)))?.messages;
const editError = (f: () => void) => {
  try {
    f();
    return null;
  } catch (e) {
    if (e instanceof EditError) return e.message;
    throw e;
  }
};

beforeEach(() => {
  wb = new Workbook(ctx);
  wb.addTable(sales());
  wb.history.clear();
});

describe("計算列", () => {
  it("数式を付けると、すべての行を計算し、型は結果の型になる。元に戻すと前の値に戻る", () => {
    expect(wb.previewFormula("t1", "c4", "[単価] * [数量]")).toEqual({ ok: true, typeLabel: "通貨（¥）", replaced: 1 });
    wb.setFormula("t1", "c4", "=[単価] * [数量]");
    expect(col("計").meta).toMatchObject({ type: "currency", formula: "[単価] * [数量]" });
    expect(shown("計")).toEqual(["¥300", "¥0", ""]);
    expect(errorsOf("計")).toEqual([null, null, "[単価] が空のため計算できません"]);
    expect(wb.info().tables[0]!.formulaErrors).toEqual({ c4: 1 });
    expect(wb.info().undoLabel).toBe("計算列にする");
    wb.undo();
    expect(col("計").meta.formula).toBeUndefined();
    expect(shown("計")).toEqual(["x", "", ""]);
    expect(wb.info().tables[0]!.formulaErrors).toBeUndefined();
    wb.redo();
    expect(shown("計")).toEqual(["¥300", "¥0", ""]);
  });

  it("割り算を含む数式も、途中で丸めないので割り切れる値は整数になり、小数の桁が伸びない（20 / 60 * 3000 は 1000）", () => {
    wb.pasteCells("t1", 0, 2, [["20"], ["5"], ["35"]]);
    wb.setFormula("t1", "c4", "[数量] / 60 * 3000");
    expect(shown("計")).toEqual(["1000", "250", "1750"]);
    wb.setFormula("t1", "c4", "[数量] / 60");
    expect(shown("計")).toEqual(["0.3333333333", "0.0833333333", "0.5833333333"]);
  });

  it("使っている列の値を変えると、計算し直す。元に戻しても計算し直す", () => {
    wb.setFormula("t1", "c4", "[単価] * [数量]");
    wb.setCell("t1", 2, "c2", "50");
    expect(shown("計")).toEqual(["¥300", "¥0", "¥100"]);
    expect(errorsOf("計")).toBeUndefined();
    wb.undo();
    expect(shown("計")[2]).toBe("");
    wb.pasteCells("t1", 0, 2, [["10"], ["10"]]);
    expect(shown("計")).toEqual(["¥1,000", "¥2,000", ""]);
  });

  it("終わりの「)」が足りなければ足して付ける（確かめるときも同じ）。セルに「=」から打ったときも同じ", () => {
    expect(wb.previewFormula("t1", "c4", "ROUND([単価] * 1.1, 0")).toMatchObject({ ok: true });
    wb.setFormula("t1", "c4", "=IF([数量] > 2, ROUND([単価] * 1.1, 0), 0  ");
    expect(col("計").meta.formula).toBe("IF([数量] > 2, ROUND([単価] * 1.1, 0), 0)");
    wb.setFormula("t1", "c4", "ROUND([単価] * 1.1, 0");
    expect(col("計").meta.formula).toBe("ROUND([単価] * 1.1, 0)");
    // 「)」が多すぎるときは足さずに理由を出す
    expect(wb.previewFormula("t1", "c4", "[単価])")).toMatchObject({ ok: false });
  });

  it("正しくない数式は付けない", () => {
    expect(wb.previewFormula("t1", "c4", "[単価] + [商品]")).toMatchObject({ ok: false });
    expect(editError(() => wb.setFormula("t1", "c4", "[ない列]"))).toBe("「ない列」という列はありません");
    expect(editError(() => wb.setFormula("t1", "c4", "[計] + 1"))).toBe("数式の中で、この列自身は使えません");
    expect(col("計").meta.formula).toBeUndefined();
  });

  it("循環参照になる数式は付けない", () => {
    wb.setFormula("t1", "c4", "[数量] * 2");
    wb.setFormula("t1", "c1", "[計] & \"個\"");
    expect(shown("商品")).toEqual(["6個", "0個", "4個"]);
    expect(editError(() => wb.setFormula("t1", "c4", "LEN([商品])"))).toContain("循環参照");
  });

  it("計算列のセルは直接変えられない（入力・貼り付け・消去・今日の日付・型の変更）", () => {
    wb.setFormula("t1", "c4", "[数量] * 2");
    expect(editError(() => wb.setCell("t1", 0, "c4", "5"))).toContain("数式で計算している列");
    const pasted = wb.pasteCells("t1", 0, 2, [["1", "9"]]);
    expect(pasted).toMatchObject({ applied: 1, rejected: 1 });
    expect(shown("計")[0]).toBe("2");
    expect(editError(() => wb.clearCells("t1", { rowStart: 0, rowEnd: 1, colStart: 3, colEnd: 4 }))).toContain("数式で計算している列");
    expect(editError(() => wb.changeType("t1", "c4", "text"))).toContain("数式をやめる");
  });

  it("計算列のセルを直すときは列の数式を出し、「=」から入れると列の数式を置き換える（元に戻せる）。改行や字下げはそのまま残す", () => {
    wb.setFormula("t1", "c4", "[数量] * 2");
    expect(wb.getEditText("t1", 1, "c4")).toBe("=[数量] * 2");
    wb.setCell("t1", 1, "c4", "=IF([数量] > 0,\n    [数量] * 3,\n    0");
    expect(col("計").meta.formula).toBe("IF([数量] > 0,\n    [数量] * 3,\n    0)");
    expect(shown("計")).toEqual(["9", "0", "6"]);
    // 一番下の空の行で直しても、行は足さない
    wb.setCell("t1", 3, "c4", "＝[数量] + 1");
    expect(t().rowCount).toBe(3);
    expect(shown("計")).toEqual(["4", "1", "3"]);
    wb.undo();
    expect(shown("計")).toEqual(["9", "0", "6"]);
    expect(editError(() => wb.setCell("t1", 0, "c4", "=[ない列]"))).toContain("ない列");
    expect(col("計").meta.formula).toBe("IF([数量] > 0,\n    [数量] * 3,\n    0)");
  });

  it("型の決まった列のセルに「=」で始まる式を打つと止める。テキストの列なら文字として入る", () => {
    expect(editError(() => wb.setCell("t1", 0, "c3", "=1+2"))).toBe(formulaInCellMessage());
    wb.setCell("t1", 0, "c1", "=== 区切り ===");
    expect(shown("商品")[0]).toBe("=== 区切り ===");
    expect(col("商品").meta.formula).toBeUndefined();
  });

  it("右端の空の列のセルに「=」で式を打つと、列を足して計算列にする。1回の元に戻すで列ごと消える", () => {
    wb.setCell("t1", 1, null, "=[単価] * [数量]");
    const added = t().columns[4]!;
    expect(added.meta.formula).toBe("[単価] * [数量]");
    expect(added.meta.type).toBe("currency");
    expect(t().readRows(0, 3)[4]).toEqual(["¥300", "¥0", ""]);
    expect(wb.info().undoLabel).toBe("計算列にする");
    wb.undo();
    expect(t().columns).toHaveLength(4);
    // 一番下の空の行に打っても、行は足さない
    wb.setCell("t1", 3, null, "＝[数量] + 1");
    expect(t().rowCount).toBe(3);
    expect(t().readRows(0, 3)[4]).toEqual(["4", "1", "3"]);
  });

  it("型がまだ決まっていない空の列のセルに「=」で式を打つと、その列を計算列にする。値のある列ではしない", () => {
    col("計").meta = { ...col("計").meta, autoType: true };
    // 値のある列（「x」が入っていて、型はテキスト）では計算列にせず、文字として入る
    wb.setCell("t1", 1, "c4", "=1");
    expect(col("計").meta.formula).toBeUndefined();
    expect(shown("計")[1]).toBe("=1");
    wb.clearCells("t1", { rowStart: 0, rowEnd: 3, colStart: 3, colEnd: 4 });
    wb.setCell("t1", 2, "c4", "=[数量] * 10");
    expect(col("計").meta.formula).toBe("[数量] * 10");
    expect(shown("計")).toEqual(["30", "0", "20"]);
  });

  it("「=」で打った式が正しくなければ、理由を返して何も変えない", () => {
    expect(editError(() => wb.setCell("t1", 0, null, "=[ない列] + 1"))).toContain("ない列");
    expect(t().columns).toHaveLength(4);
    expect(wb.info().undoLabel).toBeNull();
  });

  it("数式をやめると、今の値を残してふつうの列にする", () => {
    wb.setFormula("t1", "c4", "[数量] * 2");
    wb.setFormula("t1", "c4", null);
    expect(col("計").meta.formula).toBeUndefined();
    expect(shown("計")).toEqual(["6", "0", "4"]);
    wb.setCell("t1", 0, "c4", "1");
    expect(shown("計")[0]).toBe("1");
  });

  it("列名を変えると、数式の中の名前も変わる。元に戻すと戻る", () => {
    wb.setFormula("t1", "c4", "[単価] * [数量]");
    wb.updateColumn("t1", "c3", { name: "個数" });
    expect(col("計").meta.formula).toBe("[単価] * [個数]");
    expect(shown("計")[0]).toBe("¥300");
    wb.undo();
    expect(col("計").meta.formula).toBe("[単価] * [数量]");
  });

  it("数式で使っている列は消せない。型を変えて数式が成り立たなくなるなら変えない", () => {
    wb.setFormula("t1", "c4", "[単価] * [数量]");
    expect(editError(() => wb.deleteColumns("t1", ["c3"]))).toContain("「計」の数式で使っているので削除できません");
    wb.deleteColumns("t1", ["c3", "c4"]);
    expect(t().columns.map((c) => c.meta.name)).toEqual(["商品", "単価"]);
    wb.undo();
    expect(editError(() => wb.changeType("t1", "c3", "text"))).toContain("「計」の数式で使っている");
    expect(col("数量").meta.type).toBe("number");
  });

  it("使っている列の型が変わって結果の型が変わったら、計算列の型も変わる", () => {
    wb.setFormula("t1", "c4", "[数量] * 2");
    expect(col("計").meta.type).toBe("number");
    wb.changeType("t1", "c3", "currency");
    expect(col("計").meta.type).toBe("currency");
    expect(shown("計")[0]).toBe("¥6");
    wb.undo();
    expect(col("計").meta.type).toBe("number");
  });

  it("並べ替え・行の追加と削除のあとも、行ごとに正しく計算する", () => {
    wb.setFormula("t1", "c4", "[数量] * 2");
    wb.sortRows("t1", [{ columnId: "c3", direction: "asc" }]);
    expect(shown("計")).toEqual(["0", "4", "6"]);
    wb.setCell("t1", 3, "c3", "5");
    expect(shown("計")[3]).toBe("10");
    wb.deleteRows("t1", 0, 1);
    expect(shown("計")).toEqual(["4", "6", "10"]);
  });

  it(".frogel には式だけを書き、開くと計算する", async () => {
    wb.setFormula("t1", "c4", "[単価] * [数量]");
    const file = await writeFrogel(wb);
    const next = new Workbook(ctx);
    await readFrogelInto(next, file);
    next.recalc();
    const table = next.table("t1");
    expect(table.columns[3]!.meta.formula).toBe("[単価] * [数量]");
    expect(table.readRows(0, 3)[3]).toEqual(["¥300", "¥0", ""]);
  });
});
