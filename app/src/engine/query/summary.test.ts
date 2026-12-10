import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, summaryKindsFor, type ColumnMeta, type ColumnType, type SummaryKind } from "../../shared/schema";
import { readFrogelInto, writeFrogel } from "../file/frogel";
import { createColumn } from "../store/column";
import { Table } from "../store/table";
import { defaultContext } from "../types/values";
import { EditError, Workbook } from "../workbook";
import { matchRows, predicateForAll } from "./filter";

const COLUMNS: [string, ColumnType][] = [
  ["商品", "text"],
  ["単価", "currency"],
  ["数量", "number"],
  ["日付", "date"],
  ["済", "boolean"],
  ["支店", "choice"],
];

const ROWS = [
  ["りんご", "¥120", "3", "2026-12-03", "TRUE", "東京"],
  ["みかん", "¥80", "", "2026-12-01", "FALSE", "大阪"],
  ["りんご", "", "4", "", "TRUE", "東京"],
  ["", "¥300", "0.5", "2026-12-09", "", ""],
];

/** 6列4行の表（支店は選択肢） */
function book(): { wb: Workbook; t: Table } {
  const wb = new Workbook(defaultContext);
  const t = new Table(wb.newTableId(), "売上");
  COLUMNS.forEach(([name, type], i) => {
    const options = type === "choice" ? [{ id: 1, label: "東京", color: "blue" as const }, { id: 2, label: "大阪", color: "green" as const }] : [];
    const meta: ColumnMeta = { id: `c${i + 1}`, name, type, format: { ...DEFAULT_FORMAT }, options, width: 120 };
    t.columns.push({ meta, data: createColumn(type) });
  });
  t.nextColumnId = COLUMNS.length + 1;
  wb.addTable(t);
  wb.pasteCells(t.id, 0, 0, ROWS);
  return { wb, t };
}

const id = (t: Table, name: string) => t.columns.find((c) => c.meta.name === name)!.meta.id;

/** 列 name の集計を kind にして、集計行の結果を返す */
function summarize(wb: Workbook, t: Table, name: string, kind: SummaryKind) {
  wb.updateColumn(t.id, id(t, name), { summary: kind });
  return wb.tableInfo(t.id).summary?.[id(t, name)];
}

describe("集計行", () => {
  it.each([
    ["単価", "sum", "¥500"],
    ["単価", "average", "¥167"],
    ["単価", "min", "¥80"],
    ["単価", "max", "¥300"],
    ["単価", "count", "3"],
    ["単価", "empty", "1"],
    ["数量", "sum", "7.5"],
    ["数量", "average", "2.5"],
    ["単価", "median", "¥120"],
    ["数量", "median", "3.0"],
    ["日付", "median", "2026-12-03"],
    ["日付", "min", "2026-12-01"],
    ["日付", "max", "2026-12-09"],
    ["商品", "count", "3"],
    ["商品", "empty", "1"],
    ["商品", "distinct", "2"],
    ["支店", "distinct", "2"],
    ["済", "true", "2"],
    ["済", "false", "1"],
    ["済", "empty", "1"],
  ] as const)("%s の %s は %s", (name, kind, text) => {
    const { wb, t } = book();
    expect(summarize(wb, t, name, kind)).toEqual({ text });
  });

  it("平均は、小数の桁が「自動」の数値の列なら2桁まで（列の値の桁がそれより長ければ合わせる）。桁を決めた列はその桁", () => {
    const { wb, t } = book();
    wb.pasteCells(t.id, 3, 2, [["1"]]);
    // 3, 4, 1 → 2.666…
    expect(summarize(wb, t, "数量", "average")).toEqual({ text: "2.67" });
    wb.pasteCells(t.id, 3, 2, [["0.125"]]);
    expect(summarize(wb, t, "数量", "average")).toEqual({ text: "2.375" });
    wb.updateColumn(t.id, id(t, "数量"), { format: { ...DEFAULT_FORMAT, decimals: 1 } });
    expect(wb.tableInfo(t.id).summary?.[id(t, "数量")]).toEqual({ text: "2.4" });
  });

  it("中央値は、偶数個なら真ん中の2つの平均（数値の列は平均と同じ桁）。日付は2つの日付のあいだの前の日", () => {
    const { wb, t } = book();
    wb.pasteCells(t.id, 1, 2, [["1"]]);
    // 3, 1, 4, 0.5 → (1 + 3) / 2（列の値に合わせて小数1桁）
    expect(summarize(wb, t, "数量", "median")).toEqual({ text: "2.0" });
    wb.pasteCells(t.id, 1, 2, [["2"]]);
    // 3, 2, 4, 0.5 → 2.5
    expect(summarize(wb, t, "数量", "median")).toEqual({ text: "2.5" });
    wb.pasteCells(t.id, 2, 3, [["2026-12-04"]]);
    // 12-01, 12-03, 12-04, 12-09 → 12-03 と 12-04 のあいだ → 12-03
    expect(summarize(wb, t, "日付", "median")).toEqual({ text: "2026-12-03" });
  });

  it("集計の一覧に並べる値：選べる集計すべての結果を1回で返す（集計を選んでいなくても）", () => {
    const { wb, t } = book();
    expect(wb.summaryPreview(t.id, id(t, "単価"))).toEqual({
      sum: { text: "¥500" },
      average: { text: "¥167" },
      median: { text: "¥120" },
      min: { text: "¥80" },
      max: { text: "¥300" },
      count: { text: "3" },
      empty: { text: "1" },
    });
    expect(wb.summaryPreview(t.id, id(t, "商品"))).toEqual({ count: { text: "3" }, empty: { text: "1" }, distinct: { text: "2" } });
    expect(wb.summaryPreview(t.id, id(t, "済"))).toEqual({ true: { text: "2" }, false: { text: "1" }, empty: { text: "1" } });
    // 集計を選んだときと同じ値
    for (const kind of summaryKindsFor("date")) {
      expect(wb.summaryPreview(t.id, id(t, "日付"))[kind]).toEqual(summarize(wb, t, "日付", kind));
    }
  });

  it("中央値は、テキスト・真偽値・選択肢の列では選べない", () => {
    expect(summaryKindsFor("number")).toContain("median");
    expect(summaryKindsFor("datetime")).toContain("median");
    expect(summaryKindsFor("text")).not.toContain("median");
    expect(summaryKindsFor("boolean")).not.toContain("median");
    expect(summaryKindsFor("choice")).not.toContain("median");
  });

  it("表の下の空の行は数えない。集計を選んでいない列には結果がない", () => {
    const { wb, t } = book();
    expect(wb.tableInfo(t.id).summary).toEqual({});
    wb.addRows(t.id, 4, 3);
    expect(summarize(wb, t, "単価", "empty")).toEqual({ text: "1" });
    expect(Object.keys(wb.tableInfo(t.id).summary)).toEqual([id(t, "単価")]);
  });

  it("絞り込み中は、見えている行だけを集計する", async () => {
    const { wb, t } = book();
    summarize(wb, t, "単価", "sum");
    const filters = [{ columnId: id(t, "商品"), condition: { kind: "equals" as const, text: "りんご" } }];
    t.setFilter(filters, await matchRows(t, predicateForAll(t, filters, defaultContext()), { shouldStop: () => false, pause: () => Promise.resolve() }));
    expect(wb.tableInfo(t.id).summary?.[id(t, "単価")]).toEqual({ text: "¥120" });
  });

  it("計算列の計算できない行は除き、除いた数を返す", () => {
    const { wb, t } = book();
    const [col] = wb.addColumns(t.id, COLUMNS.length, 1);
    wb.setFormula(t.id, col!, "[単価] * [数量]");
    wb.updateColumn(t.id, col!, { summary: "sum" });
    // 360 + （空）+（空）+ 150。単価か数量が空の2行は計算できない
    expect(wb.tableInfo(t.id).summary?.[col!]).toEqual({ text: "¥510", excluded: 2 });
  });

  it("値を変えると計算し直す", () => {
    const { wb, t } = book();
    expect(summarize(wb, t, "単価", "sum")).toEqual({ text: "¥500" });
    wb.pasteCells(t.id, 0, 1, [["¥1000"]]);
    expect(wb.tableInfo(t.id).summary?.[id(t, "単価")]).toEqual({ text: "¥1,380" });
  });

  it("集計の変更は元に戻せる。型で選べない集計は理由を出して断る。集計行の表示は元に戻す記録に残さない", () => {
    const { wb, t } = book();
    summarize(wb, t, "単価", "sum");
    expect(wb.history.undoLabel).toBe("集計の変更");
    wb.undo();
    expect(t.columns[1]!.meta.summary).toBeUndefined();
    expect(() => wb.updateColumn(t.id, id(t, "商品"), { summary: "sum" })).toThrow(EditError);
    expect(() => wb.updateColumn(t.id, id(t, "商品"), { summary: "sum" })).toThrow("「商品」（テキスト）では、その集計は選べません");
    wb.updateColumn(t.id, id(t, "単価"), { summary: "max" });
    wb.updateColumn(t.id, id(t, "単価"), { summary: null });
    expect(t.columns[1]!.meta.summary).toBeUndefined();
    wb.undo();
    expect(t.columns[1]!.meta.summary).toBe("max");
  });

  it("型を変えて選べなくなった集計は出さない", () => {
    const { wb, t } = book();
    summarize(wb, t, "数量", "sum");
    wb.changeType(t.id, id(t, "数量"), "text");
    expect(wb.tableInfo(t.id).summary).toEqual({});
  });

  it("どの型にも選べる集計がある", () => {
    for (const [, type] of COLUMNS) expect(summaryKindsFor(type).length).toBeGreaterThan(0);
  });

  it(".frogel に列ごとの集計を書いて読み戻す", async () => {
    const { wb, t } = book();
    summarize(wb, t, "単価", "average");
    const back = new Workbook(defaultContext);
    await readFrogelInto(back, await writeFrogel(wb));
    expect(back.tables[0]!.columns[1]!.meta.summary).toBe("average");
    expect(back.tableInfo(back.tables[0]!.id).summary).toEqual({ [id(t, "単価")]: { text: "¥167" } });
  });
});
