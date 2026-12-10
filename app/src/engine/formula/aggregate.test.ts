import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta, type ColumnType } from "../../shared/schema";
import { createColumn } from "../store/column";
import { Table } from "../store/table";
import { readFrogelInto, writeFrogel } from "../file/frogel";
import { matchRows, predicateForAll } from "../query/filter";
import { defaultContext } from "../types/values";
import { Workbook } from "../workbook";

// 集計の関数（SUM・AVERAGE・MEDIAN・MIN・MAX・COUNT）を計算列の中で使う

const ctx = () => ({ currentYear: 2026 });

function meta(id: string, name: string, type: ColumnType): ColumnMeta {
  return { id, name, type, format: { ...DEFAULT_FORMAT }, options: [], width: 120 };
}

/** 支店・売上（通貨）・数量・日付・済・結果（空の列）。4行目は売上が空 */
function sales(): Table {
  const t = new Table("t1", "売上");
  const specs: [ColumnMeta, (number | string | null)[]][] = [
    [meta("c1", "支店", "text"), ["東京", "大阪", "東京", "大阪"]],
    [meta("c2", "売上", "currency"), [100, 300, 200, null]],
    [meta("c3", "数量", "number"), [1, 2, 3, 4]],
    [meta("c4", "日付", "date"), [20000, 20010, 20005, null]],
    [meta("c5", "済", "boolean"), [1, 0, 1, null]],
    [meta("c6", "結果", "text"), [null, null, null, null]],
  ];
  for (const [m, values] of specs) {
    const data = createColumn(m.type);
    values.forEach((v) => data.push(v));
    t.columns.push({ meta: m, data });
  }
  t.nextColumnId = 7;
  t.resetOrder(4);
  return t;
}

let wb: Workbook;
const t = () => wb.table("t1");
const index = (name: string) => t().columns.findIndex((c) => c.meta.name === name);
const shown = (name: string) => t().readRows(0, t().rowCount)[index(name)]!;
const errorsOf = (name: string) => t().errorMessages(0, t().rowCount)?.find((e) => e.col === index(name))?.messages;
const result = (formula: string) => {
  wb.setFormula("t1", "c6", formula);
  return shown("結果");
};
const compileError = (formula: string) => wb.previewFormula("t1", "c6", formula);

beforeEach(() => {
  wb = new Workbook(ctx);
  wb.addTable(sales());
});

describe("計算列の中の集計の関数", () => {
  it("括弧の中の [列名] は列全体。外はその行の値（構成比）", () => {
    expect(result("SUM([売上])")).toEqual(["¥600", "¥600", "¥600", "¥600"]);
    expect(result("ROUND([売上] / SUM([売上]), 2)")).toEqual(["0.17", "0.50", "0.33", ""]);
    expect(errorsOf("結果")).toEqual([null, null, null, "[売上] が空のため計算できません"]);
  });

  it("条件を2つ目に書く。空の値は飛ばす", () => {
    expect(result('SUM([売上], [支店] = "東京")')).toEqual(["¥300", "¥300", "¥300", "¥300"]);
    expect(result("COUNT([売上])")).toEqual(["3", "3", "3", "3"]);
    expect(result('COUNT([支店] = "大阪")')).toEqual(["2", "2", "2", "2"]);
    expect(result("COUNT([済])")).toEqual(["2", "2", "2", "2"]);
    expect(result('COUNT([売上], [支店] = "大阪")')).toEqual(["1", "1", "1", "1"]);
    expect(result("AVERAGE([売上])")).toEqual(["¥200", "¥200", "¥200", "¥200"]);
    expect(result("MEDIAN([数量])")).toEqual(["2.5", "2.5", "2.5", "2.5"]);
    expect(result("MIN([日付])")).toEqual(Array(4).fill("2024-10-04"));
    expect(result('MAX([数量], [支店] = "東京")')).toEqual(["3", "3", "3", "3"]);
    // 行ごとに計算してから集める（SUMPRODUCT と同じ）
    expect(result("SUM([売上] * [数量])")).toEqual(["¥1,300", "¥1,300", "¥1,300", "¥1,300"]);
    // 空のために計算できない条件（日付が空の行）は、合わない行にする
    expect(result('COUNT([日付] >= "2024-10-10")')).toEqual(["1", "1", "1", "1"]);
  });

  it("MIN・MAX は値を並べると行ごとの関数のまま", () => {
    expect(result("MIN([数量], 2)")).toEqual(["1", "2", "2", "2"]);
    expect(result("SUM(MAX([数量], 2))")).toEqual(["11", "11", "11", "11"]);
  });

  it("集める値に計算できない行があれば、どの行もその理由のエラーにする", () => {
    result("SUM(10 / ([数量] - 2))");
    expect(errorsOf("結果")).toEqual(Array(4).fill("SUM の中で計算できない行があります（2行目：0 で割ることはできません）"));
  });

  it("絞り込んでも、計算列の中の集計はすべての行を集める", async () => {
    result("SUM([売上])");
    const filters = [{ columnId: "c1", condition: { kind: "equals" as const, text: "東京" } }];
    t().setFilter(filters, await matchRows(t(), predicateForAll(t(), filters, defaultContext()), { shouldStop: () => false, pause: () => Promise.resolve() }));
    wb.recalc();
    expect(t().viewCount()).toBe(2);
    expect(t().readRows(0, 2)[index("結果")]).toEqual(["¥600", "¥600"]);
  });

  it("書けないもの・ほかの表計算の名前", () => {
    const bad = (f: string) => {
      const p = compileError(f);
      return p.ok ? null : p.message;
    };
    expect(bad("SUM([支店])")).toContain("SUM には数か通貨が要ります");
    expect(bad("SUM([売上], [数量])")).toContain("2つ目には条件");
    expect(bad("SUM(SUM([売上]))")).toContain("集計の関数の中に、集計の関数（SUM）は書けません");
    expect(bad('COUNTIF([支店] = "東京")')).toContain("COUNT(条件)");
    expect(bad("SUMIF([売上], [支店])")).toContain("SUM(値, 条件)");
    expect(bad("COUNTA([売上])")).toContain("COUNT と書いて");
    expect(bad("SUM()")).toContain("SUM の引数は1〜2つです");
  });
});

describe("集計行の集計の式", () => {
  const summaryOf = (columnId: string) => wb.info().tables[0]!.summary[columnId];
  const editError = (f: () => void) => {
    try {
      f();
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  };

  it("式の結果を列の書式で出す。一覧の集計とはどちらか1つ", () => {
    wb.updateColumn("t1", "c2", { summary: "sum" });
    wb.setSummaryFormula("t1", "c2", '=SUM([売上], [支店] = "東京")');
    expect(t().columns[1]!.meta.summary).toBeUndefined();
    expect(t().columns[1]!.meta.summaryFormula).toBe('SUM([売上], [支店] = "東京")');
    expect(summaryOf("c2")).toEqual({ text: "¥300" });
    // 件数は数として出す。ほかの列の値も使える
    wb.setSummaryFormula("t1", "c1", 'COUNT([支店] = "大阪")');
    expect(summaryOf("c1")).toEqual({ text: "2" });
    wb.setSummaryFormula("t1", "c3", "AVERAGE([数量])");
    expect(summaryOf("c3")).toEqual({ text: "2.5" });
    // 一覧から選ぶと式はやめる
    wb.updateColumn("t1", "c2", { summary: "max" });
    expect(t().columns[1]!.meta.summaryFormula).toBeUndefined();
    // 元に戻すと式に戻る
    wb.undo();
    expect(summaryOf("c2")).toEqual({ text: "¥300" });
    wb.setSummaryFormula("t1", "c2", null);
    expect(summaryOf("c2")).toBeUndefined();
  });

  it("列は集計の関数の中にしか書けない。正しくない式は付けない", () => {
    expect(editError(() => wb.setSummaryFormula("t1", "c2", "[売上] * 2"))).toContain("集計行では、列は SUM などの集計の関数の中に書いてください");
    expect(editError(() => wb.setSummaryFormula("t1", "c2", "SUM([ない列])"))).toContain("「ない列」という列はありません");
    expect(wb.previewSummaryFormula("t1", "c2", "SUM([売上]) / COUNT([売上])")).toEqual({ ok: true, typeLabel: "通貨（¥）", replaced: 0 });
  });

  it("絞り込み中は見えている行だけを集める", async () => {
    wb.setSummaryFormula("t1", "c2", "SUM([売上])");
    const filters = [{ columnId: "c1", condition: { kind: "equals" as const, text: "大阪" } }];
    t().setFilter(filters, await matchRows(t(), predicateForAll(t(), filters, defaultContext()), { shouldStop: () => false, pause: () => Promise.resolve() }));
    expect(summaryOf("c2")).toEqual({ text: "¥300" });
  });

  it("計算できないときは理由を出す。値を変えると計算し直す", () => {
    wb.setSummaryFormula("t1", "c3", "SUM(10 / ([数量] - 2))");
    expect(summaryOf("c3")).toEqual({ text: "", error: "SUM の中で計算できない行があります（2行目：0 で割ることはできません）" });
    wb.setCell("t1", 1, "c3", "5");
    expect(summaryOf("c3")).toEqual({ text: "8.33" });
  });

  it("列の名前を変えると式も書き換わる。使っている列は消せず、式が成り立たない型にもできない", () => {
    wb.setSummaryFormula("t1", "c1", 'COUNT([支店] = "大阪")');
    wb.setSummaryFormula("t1", "c3", "SUM([売上])");
    wb.updateColumn("t1", "c1", { name: "店" });
    expect(t().columns[0]!.meta.summaryFormula).toBe('COUNT([店] = "大阪")');
    wb.updateColumn("t1", "c2", { name: "金額" });
    expect(t().columns[2]!.meta.summaryFormula).toBe("SUM([金額])");
    wb.undo();
    expect(t().columns[2]!.meta.summaryFormula).toBe("SUM([売上])");
    expect(editError(() => wb.deleteColumns("t1", ["c2"]))).toContain("「数量」の集計行の式で使っているので削除できません");
    expect(editError(() => wb.changeType("t1", "c2", "text"))).toContain("「数量」の集計行の式で使っているので");
  });

  it("定数を使える。定数の名前を変えると書き換わり、使っている定数は消せない", () => {
    const id = wb.addConstant();
    wb.updateConstant(id, { name: "目標", type: "number", value: "4" });
    wb.setSummaryFormula("t1", "c3", "COUNT([数量] >= {目標})");
    expect(summaryOf("c3")).toEqual({ text: "1" });
    wb.updateConstant(id, { value: "2" });
    expect(summaryOf("c3")).toEqual({ text: "3" });
    wb.updateConstant(id, { name: "下限" });
    expect(t().columns[2]!.meta.summaryFormula).toBe("COUNT([数量] >= {下限})");
    expect(editError(() => wb.deleteConstant(id))).toContain("「売上」の「数量」の集計行");
  });

  it("選択肢の名前を変えたら計算し直す", () => {
    wb.changeType("t1", "c1", "choice");
    expect(t().columns[0]!.meta.options.map((o) => o.label)).toEqual(["東京", "大阪"]);
    wb.setSummaryFormula("t1", "c2", 'SUM([売上], [支店] = "東京")');
    wb.setSummaryFormula("t1", "c3", 'COUNT([支店] = "東京")');
    expect(summaryOf("c2")).toEqual({ text: "¥300" });
    expect(summaryOf("c3")).toEqual({ text: "2" });
    const renamed = t().columns[0]!.meta.options.map((o) => (o.label === "東京" ? { ...o, label: "東京支店" } : o));
    wb.updateColumn("t1", "c1", { options: renamed });
    expect(summaryOf("c2")).toEqual({ text: "¥0" });
    expect(summaryOf("c3")).toEqual({ text: "0" });
  });

  it("数式のない列が1つもない表でも、すべての行を集める", () => {
    const only = new Table("t2", "計算だけ");
    const data = createColumn("number");
    for (let i = 0; i < 3; i++) data.push(null);
    only.columns.push({ meta: meta("c1", "値", "number"), data });
    only.nextColumnId = 2;
    only.resetOrder(3);
    wb.addTable(only);
    wb.setFormula("t2", "c1", "1");
    wb.setSummaryFormula("t2", "c1", "SUM([値])");
    expect(wb.info().tables[1]!.summary["c1"]).toEqual({ text: "3" });
    wb.setSummaryFormula("t2", "c1", "COUNT([値] = 1)");
    expect(wb.info().tables[1]!.summary["c1"]).toEqual({ text: "3" });
  });

  it(".frogel に保存して開き直しても同じ", async () => {
    wb.setSummaryFormula("t1", "c2", 'SUM([売上], [支店] = "東京")');
    wb.setFormula("t1", "c6", "[売上] / SUM([売上])");
    const back = new Workbook(ctx);
    await readFrogelInto(back, await writeFrogel(wb));
    back.recalc();
    expect(back.table("t1").columns[1]!.meta.summaryFormula).toBe('SUM([売上], [支店] = "東京")');
    expect(back.info().tables[0]!.summary["c2"]).toEqual({ text: "¥300" });
    expect(back.table("t1").readRows(0, 1)[5]).toEqual(["0.1666666667"]);
  });
});

describe("計算できない行だけに絞り込む", () => {
  it("計算列の赤い印のある行だけが残る。計算列でない列では理由を出す", async () => {
    wb.setFormula("t1", "c6", "[売上] * 2");
    const filters = [{ columnId: "c6", condition: { kind: "formulaErrors" as const } }];
    const hits = await matchRows(t(), predicateForAll(t(), filters, defaultContext()), { shouldStop: () => false, pause: () => Promise.resolve() });
    t().setFilter(filters, hits);
    expect(t().viewCount()).toBe(1);
    expect(t().readRows(0, 1)[0]).toEqual(["大阪"]);
    expect(() => predicateForAll(t(), [{ columnId: "c2", condition: { kind: "formulaErrors" } }], defaultContext())).toThrow("「売上」は計算列ではないので");
  });
});
