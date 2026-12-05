import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta, type ColumnType } from "../../shared/schema";
import { daysFromYmd } from "../types/values";
import { createColumn } from "./column";
import { Table } from "./table";

function meta(id: string, name: string, type: ColumnType, extra: Partial<ColumnMeta> = {}): ColumnMeta {
  return { id, name, type, format: { ...DEFAULT_FORMAT }, options: [], width: 120, ...extra };
}

/** 番号の列（スロット番号そのもの）を持つ n 行のテーブル */
function numbered(n: number): Table {
  const t = new Table("t1", "テスト");
  const col = createColumn("number");
  for (let i = 0; i < n; i++) col.push(i);
  t.columns.push({ meta: meta("c1", "番号", "number"), data: col });
  t.resetOrder(n);
  return t;
}

const rows = (t: Table) => t.readRows(0, t.rowCount)[0];

describe("Table.readRows", () => {
  it("型ごとの表示用の文字列を返し、空値は空文字にする", () => {
    const t = new Table("t1", "売上");
    const options = [{ id: 1, label: "完了", color: "green" as const }];
    const specs: [ColumnMeta, (number | string | null)[]][] = [
      [meta("c1", "金額", "currency"), [1200, null]],
      [meta("c2", "日付", "date"), [daysFromYmd(2026, 12, 5), null]],
      [meta("c3", "済", "boolean"), [1, 0]],
      [meta("c4", "状態", "choice", { options }), [1, null]],
      [meta("c5", "メモ", "text"), ["急ぎ", ""]],
    ];
    for (const [m, values] of specs) {
      const data = createColumn(m.type);
      values.forEach((v) => data.push(v));
      t.columns.push({ meta: m, data });
    }
    t.resetOrder(2);
    expect(t.readRows(0, 2)).toEqual([
      ["¥1,200", ""],
      ["2026/12/05", ""],
      ["TRUE", "FALSE"],
      ["完了", ""],
      ["急ぎ", ""],
    ]);
  });

  it("範囲が表の外にはみ出したら、ある行だけを返す", () => {
    const t = numbered(3);
    expect(t.readRows(2, 10)).toEqual([["2"]]);
    expect(t.readRows(5, 10)).toEqual([[]]);
  });
});

describe("Table.autoDecimals（小数の桁をそろえる）", () => {
  function numbers(values: (number | null)[], extra: Partial<ColumnMeta> = {}): Table {
    const t = new Table("t1", "テスト");
    const data = createColumn("number");
    values.forEach((v) => data.push(v));
    t.columns.push({ meta: meta("c1", "値", "number", extra), data });
    t.resetOrder(values.length);
    return t;
  }

  it("小数の桁数が「自動」の数値の列は、列でいちばん長い小数の桁にそろえて出す", () => {
    const t = numbers([1.2222, 1, null, 1200, -0.5]);
    expect(t.autoDecimals(t.columns[0]!)).toBe(4);
    expect(rows(t)).toEqual(["1.2222", "1.0000", "", "1,200.0000", "-0.5000"]);
  });

  it("整数だけの列はそのまま。桁数を決めた列と、数値以外の列はそろえない", () => {
    expect(rows(numbers([1, 20, 300]))).toEqual(["1", "20", "300"]);
    const fixed = numbers([1.2222, 1], { format: { ...DEFAULT_FORMAT, decimals: 1 } });
    expect(fixed.autoDecimals(fixed.columns[0]!)).toBeUndefined();
    expect(rows(fixed)).toEqual(["1.2", "1.0"]);
  });

  it("値を変えたり行を消したりすると、桁数を数え直す。消した行の値は数えない", () => {
    const t = numbers([1.25, 1, 2]);
    expect(rows(t)).toEqual(["1.25", "1.00", "2.00"]);
    t.columns[0]!.data.set(t.slot(1), 1.125);
    expect(rows(t)).toEqual(["1.250", "1.125", "2.000"]);
    const removed = t.removeRows([0, 1]);
    expect(rows(t)).toEqual(["2"]);
    t.restoreRows([0, 1], removed);
    expect(rows(t)).toEqual(["1.250", "1.125", "2.000"]);
  });

  it("100万行でも、値が変わらなければ数え直さない", () => {
    const n = 1_000_000;
    const t = new Table("t1", "テスト");
    const data = createColumn("number");
    for (let i = 0; i < n; i++) data.push(i / 100);
    t.columns.push({ meta: meta("c1", "値", "number"), data });
    t.resetOrder(n);
    expect(t.autoDecimals(t.columns[0]!)).toBe(2);
    const started = performance.now();
    for (let i = 0; i < 100; i++) t.readRows(i * 50, 50);
    expect(performance.now() - started).toBeLessThan(50);
  });
});

describe("Table の行の追加・削除", () => {
  it("新しいスロットを作って表示順の途中に差し込む", () => {
    const t = numbered(3);
    const slot = t.allocateSlots(2);
    t.columns[0]!.data.set(slot, 100);
    t.columns[0]!.data.set(slot + 1, 101);
    t.insertRows(1, [slot, slot + 1]);
    expect(rows(t)).toEqual(["0", "100", "101", "1", "2"]);
    expect(t.slotCount).toBe(5);
  });

  it("行を取り除き、同じ位置に戻せる", () => {
    const t = numbered(6);
    const removedRows = [0, 2, 3, 5];
    const slots = t.removeRows(removedRows);
    expect(rows(t)).toEqual(["1", "4"]);
    expect(Array.from(slots)).toEqual([0, 2, 3, 5]);
    t.restoreRows(removedRows, slots);
    expect(rows(t)).toEqual(["0", "1", "2", "3", "4", "5"]);
  });

  it("表示順の容量を超えて差し込んでも値が失われない", () => {
    const t = numbered(1500);
    const first = t.allocateSlots(1000);
    t.insertRows(0, Array.from({ length: 1000 }, (_, i) => first + i));
    expect(t.rowCount).toBe(2500);
    expect(t.readRows(1000, 1)).toEqual([["0"]]);
    expect(t.readRows(2499, 1)).toEqual([["1,499"]]);
  });
});
