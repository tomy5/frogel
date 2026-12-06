import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta, type ColumnType } from "../../shared/schema";
import type { ColumnFilter, FilterCondition } from "../../shared/protocol";
import { createColumn } from "../store/column";
import { Table } from "../store/table";
import { defaultContext } from "../types/values";
import { conditionFromCell, countStale, filterValues, FilterError, matchRows, predicateForAll } from "./filter";

function meta(id: string, name: string, type: ColumnType, extra: Partial<ColumnMeta> = {}): ColumnMeta {
  return { id, name, type, format: { ...DEFAULT_FORMAT }, options: [], width: 120, ...extra };
}

/** 商品（文字）・金額（通貨）・状態（選択肢）・済（真偽値）・日付の5列、5行 */
function sales(): Table {
  const t = new Table("t1", "売上");
  const options = [
    { id: 1, label: "未着手", color: "gray" as const },
    { id: 2, label: "完了", color: "green" as const },
    { id: 3, label: "保留", color: "red" as const },
  ];
  const specs: [ColumnMeta, (number | string | null)[]][] = [
    [meta("c1", "商品", "text"), ["りんごＡ", "みかん", null, "Apple", "りんご"]],
    [meta("c2", "金額", "currency"), [1200, 300, 1200.5, null, 800]],
    [meta("c3", "状態", "choice", { options }), [1, 2, 2, null, 1]],
    [meta("c4", "済", "boolean"), [1, 0, null, 1, 0]],
    [meta("c5", "日付", "date"), [20_428, null, null, 20_429, 20_430]],
  ];
  for (const [m, values] of specs) {
    const data = createColumn(m.type);
    values.forEach((v) => data.push(v));
    t.columns.push({ meta: m, data });
  }
  t.nextColumnId = 6;
  t.resetOrder(5);
  return t;
}

const control = { shouldStop: () => false, pause: () => Promise.resolve() };

/** 条件に合う行（表示順の位置） */
async function rowsMatching(t: Table, filters: ColumnFilter[]): Promise<number[]> {
  const shown = (await matchRows(t, predicateForAll(t, filters, defaultContext()), control))!;
  return Array.from({ length: t.rowCount }, (_, r) => r).filter((r) => shown[t.order[r]!] === 1);
}

const on = (columnId: string, condition: FilterCondition): ColumnFilter => ({ columnId, condition });

describe("絞り込みの条件", () => {
  it("テキストの含む・含まない・等しいは、大文字・小文字と全角・半角を区別しない。含まないは空のセルも見せる", async () => {
    const t = sales();
    expect(await rowsMatching(t, [on("c1", { kind: "contains", text: "りんごa" })])).toEqual([0]);
    expect(await rowsMatching(t, [on("c1", { kind: "contains", text: "りんご" })])).toEqual([0, 4]);
    expect(await rowsMatching(t, [on("c1", { kind: "notContains", text: "りんご" })])).toEqual([1, 2, 3]);
    expect(await rowsMatching(t, [on("c1", { kind: "equals", text: "APPLE" })])).toEqual([3]);
    // 正規表現の記号は、そのままの文字として探す
    expect(await rowsMatching(t, [on("c1", { kind: "contains", text: "." })])).toEqual([]);
  });

  it("範囲は元の値の大小で比べ、片方だけでもよい。空のセルは見せない。読めない値は理由を返す", async () => {
    const t = sales();
    expect(await rowsMatching(t, [on("c2", { kind: "range", min: "800", max: "1,200" })])).toEqual([0, 4]);
    expect(await rowsMatching(t, [on("c2", { kind: "range", min: "¥1,000", max: "" })])).toEqual([0, 2]);
    expect(await rowsMatching(t, [on("c5", { kind: "range", min: "", max: "2025-12-07" })])).toEqual([0, 3]);
    expect(() => predicateForAll(t, [on("c2", { kind: "range", min: "たくさん", max: "" })], defaultContext())).toThrow(FilterError);
    expect(() => predicateForAll(t, [on("c2", { kind: "range", min: "", max: "" })], defaultContext())).toThrow("「以上」か「以下」");
    expect(() => predicateForAll(t, [on("c2", { kind: "range", min: "900", max: "100" })], defaultContext())).toThrow("より大きく");
  });

  it("値の一覧は、テキスト・選択肢・真偽値で使え、空のセルも選べる", async () => {
    const t = sales();
    expect(await rowsMatching(t, [on("c3", { kind: "values", values: ["完了"], empty: true })])).toEqual([1, 2, 3]);
    expect(await rowsMatching(t, [on("c4", { kind: "values", values: ["TRUE"], empty: false })])).toEqual([0, 3]);
    // 値の一覧はそのままの値で比べる（全角の Ａ は別の値）
    expect(await rowsMatching(t, [on("c1", { kind: "values", values: ["りんごA", "みかん"], empty: false })])).toEqual([1]);
    expect(() => predicateForAll(t, [on("c3", { kind: "values", values: [], empty: false })], defaultContext())).toThrow("1つ以上");
  });

  it("空のセル・空でないセルはすべての型で使え、型に合わない条件は理由を返す", async () => {
    const t = sales();
    expect(await rowsMatching(t, [on("c5", { kind: "empty" })])).toEqual([1, 2]);
    expect(await rowsMatching(t, [on("c2", { kind: "notEmpty" })])).toEqual([0, 1, 2, 4]);
    expect(() => predicateForAll(t, [on("c2", { kind: "contains", text: "1" })], defaultContext())).toThrow("通貨の列なので");
  });

  it("複数の列の条件は、すべて満たす行だけを見せる", async () => {
    const t = sales();
    const filters = [on("c3", { kind: "values", values: ["未着手", "完了"], empty: false }), on("c2", { kind: "range", min: "1000", max: "" })];
    expect(await rowsMatching(t, filters)).toEqual([0, 2]);
  });

  it("値の一覧は多い順に数え、選択肢は選択肢の並び（使っていない選択肢も 0 行）。違う値が多すぎれば出さない", () => {
    const t = sales();
    expect(filterValues(t, t.columns[2]!)).toEqual({
      ok: true,
      values: [
        { value: "未着手", count: 2 },
        { value: "完了", count: 2 },
        { value: "保留", count: 0 },
      ],
      empty: 1,
    });
    expect(filterValues(t, t.columns[3]!)).toEqual({ ok: true, values: [{ value: "TRUE", count: 2 }, { value: "FALSE", count: 2 }], empty: 1 });
    expect(filterValues(t, t.columns[1]!)).toEqual({ ok: false });
    const many = new Table("t2", "多い");
    const data = createColumn("text");
    for (let i = 0; i < 1001; i++) data.push(`値${i}`);
    many.columns.push({ meta: meta("c1", "値", "text"), data });
    many.resetOrder(1001);
    expect(filterValues(many, many.columns[0]!)).toEqual({ ok: false });
  });

  it("セルの値と同じ行の条件：一覧で選べる型は値、数値・日付は同じ値の範囲、空のセルは「空のセル」", () => {
    const t = sales();
    expect(conditionFromCell(t, t.columns[0]!, 1)).toEqual({ kind: "values", values: ["みかん"], empty: false });
    expect(conditionFromCell(t, t.columns[1]!, 2)).toEqual({ kind: "range", min: "1200.5", max: "1200.5" });
    expect(conditionFromCell(t, t.columns[4]!, 0)).toEqual({ kind: "range", min: "2025-12-06", max: "2025-12-06" });
    expect(conditionFromCell(t, t.columns[0]!, 2)).toEqual({ kind: "empty" });
  });
});

describe("見えている行", () => {
  it("絞り込むと、見えている行の番号から表示順の位置・スロット・元の行番号を引ける。足した行は見せ、直した行は数える", async () => {
    const t = sales();
    const filters = [on("c1", { kind: "contains", text: "りんご" })];
    t.setFilter(filters, await matchRows(t, predicateForAll(t, filters, defaultContext()), control));
    expect(t.viewCount()).toBe(2);
    expect([t.viewPosition(1), t.viewSlot(1)]).toEqual([4, 4]);
    expect(t.rowNumbers(0, 5)).toEqual([1, 5]);
    expect(t.readRows(0, 5)[0]).toEqual(["りんごＡ", "りんご"]);
    // 足した行（空）は、条件に合わなくても見せる
    const slot = t.allocateSlots(1);
    t.insertRows(t.rowCount, [slot]);
    expect(t.viewCount()).toBe(3);
    expect(countStale(t, defaultContext())).toBe(1);
    // 直して条件に合えば、数えない
    t.columns[0]!.data.set(slot, "青りんご");
    expect(countStale(t, defaultContext())).toBe(0);
    t.touch(0);
    t.columns[0]!.data.set(0, "ぶどう");
    expect(countStale(t, defaultContext())).toBe(1);
    // 絞り込みをやめると、すべての行
    t.setFilter([], null);
    expect([t.filtered, t.viewCount(), t.rowNumbers(0, 5)]).toEqual([false, 6, undefined]);
  });

  it("条件の列を消すと条件を外し、絞り込み直すよう知らせる（見せる行はそのまま）", async () => {
    const t = sales();
    const filters = [on("c1", { kind: "contains", text: "りんご" })];
    t.setFilter(filters, await matchRows(t, predicateForAll(t, filters, defaultContext()), control));
    t.columns.splice(0, 1);
    const info = t.info();
    expect(info.filter).toMatchObject({ conditions: [], outdated: true, totalRows: 5 });
    expect(info.rowCount).toBe(2);
  });
});
