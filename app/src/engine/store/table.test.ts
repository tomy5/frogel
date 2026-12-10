import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta, type ColumnType } from "../../shared/schema";
import { daysFromYmd } from "../types/values";
import { createColumn, type TextColumn } from "./column";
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
      ["2026-12-05", ""],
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
    expect(rows(t)).toEqual(["1.2222", "1.0000", "", "1200.0000", "-0.5000"]);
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
    expect(t.readRows(2499, 1)).toEqual([["1499"]]);
  });
});

describe("Table.repeatFlags（重複データ非表示）", () => {
  /** 隠す列ごとの 0・1 を、ふつうの配列にして比べる */
  const flags = (t: Table, start: number, count: number) => t.repeatFlags(start, count)?.map((a) => [...a]);

  /** 支店・担当者・金額の表。支店と担当者を隠す列にする */
  function sales(): Table {
    const t = new Table("t1", "売上");
    const specs: [ColumnMeta, (number | string | null)[]][] = [
      [meta("c1", "支店", "text", { hideRepeats: true }), ["東京", "東京", "東京", "大阪", "大阪", null, null]],
      [meta("c2", "金額", "number"), [1, 1, 2, 3, 4, 5, 6]],
      [meta("c3", "担当者", "text", { hideRepeats: true }), ["佐藤", "佐藤", "鈴木", "佐藤", "佐藤", "佐藤", "佐藤"]],
    ];
    for (const [m, values] of specs) {
      const data = createColumn(m.type);
      values.forEach((v) => data.push(v));
      t.columns.push({ meta: m, data });
    }
    t.resetOrder(7);
    return t;
  }

  it("隠す列ごとに別々に、上の行と同じなら 1 を返す（左の列で値が変わっても、右の列は右の列だけで決める）", () => {
    // 1行目は上がないので 0。6行目は支店が変わっても、担当者は上と同じ「佐藤」なので 1
    expect(flags(sales(), 0, 7)).toEqual([
      [0, 1, 1, 0, 1, 0, 1],
      [0, 1, 0, 0, 1, 1, 1],
    ]);
  });

  it("隠さない列（金額）は判定に使わない。範囲の先頭の行も、その上の行と比べる", () => {
    expect(flags(sales(), 4, 10)).toEqual([
      [1, 0, 1],
      [1, 1, 1],
    ]);
  });

  it("表示順（並べ替えたあとの順）で上の行と比べる", () => {
    const t = sales();
    // 大阪・佐藤、大阪・佐藤、東京・佐藤、東京・佐藤、東京・鈴木、空・佐藤、空・佐藤 の順
    t.order.set([3, 4, 0, 1, 2, 5, 6]);
    expect(flags(t, 0, 7)).toEqual([
      [0, 1, 0, 1, 1, 0, 1],
      [0, 1, 1, 1, 0, 0, 1],
    ]);
  });

  it("元の値で比べる（表示が同じ「1.00」でも、値が違えば隠さない）", () => {
    const t = new Table("t1", "小数");
    const data = createColumn("number");
    [1.001, 1.004, 1.004].forEach((v) => data.push(v));
    t.columns.push({ meta: meta("c1", "値", "number", { hideRepeats: true, format: { ...DEFAULT_FORMAT, decimals: 2 } }), data });
    t.resetOrder(3);
    expect(t.readRows(0, 3)[0]).toEqual(["1.00", "1.00", "1.00"]);
    expect(flags(t, 0, 3)).toEqual([[0, 0, 1]]);
  });

  it("隠す列がなければ undefined", () => {
    expect(numbered(3).repeatFlags(0, 3)).toBeUndefined();
  });
});

describe("Table.sortedOrder（並べ替え）", () => {
  /** 1列だけのテーブル。値はスロット 0, 1, 2… の順に入る */
  function single(type: ColumnType, values: (number | string | null)[], extra: Partial<ColumnMeta> = {}): Table {
    const t = new Table("t1", "並べ替え");
    const data = createColumn(type);
    values.forEach((v) => data.push(v));
    t.columns.push({ meta: meta("c1", "値", type, extra), data });
    t.resetOrder(values.length);
    return t;
  }
  const slots = (order: Uint32Array) => Array.from(order);

  it("数値：昇順は小さい順、降順は大きい順。空のセルはどちらでも一番下", () => {
    const t = single("number", [30, null, -5, 10, null, 2.5]);
    expect(slots(t.sortedOrder([{ columnIndex: 0, direction: "asc" }]))).toEqual([2, 5, 3, 0, 1, 4]);
    expect(slots(t.sortedOrder([{ columnIndex: 0, direction: "desc" }]))).toEqual([0, 3, 5, 2, 1, 4]);
  });

  it("同じ値の行は今の順のまま（昇順でも降順でも）", () => {
    const t = single("number", [1, 2, 1, 2, 1]);
    expect(slots(t.sortedOrder([{ columnIndex: 0, direction: "asc" }]))).toEqual([0, 2, 4, 1, 3]);
    expect(slots(t.sortedOrder([{ columnIndex: 0, direction: "desc" }]))).toEqual([1, 3, 0, 2, 4]);
  });

  it("今の表示順（前に並べ替えた順）から並べ替える", () => {
    const t = single("number", [1, 1, 1, 0]);
    t.order.set([2, 1, 0, 3]);
    expect(slots(t.sortedOrder([{ columnIndex: 0, direction: "asc" }]))).toEqual([3, 2, 1, 0]);
  });

  it("文字：日本語の並びで、数字は数として比べる（「品2」は「品10」より前）", () => {
    const t = single("text", ["品10", "品2", "あい", "アア", null, "Apple", "apple"]);
    const sorted = slots(t.sortedOrder([{ columnIndex: 0, direction: "asc" }])).map((s) => t.columns[0]!.data.value(s));
    expect(sorted.slice(-1)).toEqual([null]);
    expect(sorted.indexOf("品2")).toBeLessThan(sorted.indexOf("品10"));
    expect(sorted.indexOf("アア")).toBeLessThan(sorted.indexOf("あい"));
  });

  it("日付：古い順・新しい順", () => {
    const t = single("date", [daysFromYmd(2026, 12, 6), daysFromYmd(2025, 1, 1), null, daysFromYmd(2026, 1, 31)]);
    expect(slots(t.sortedOrder([{ columnIndex: 0, direction: "asc" }]))).toEqual([1, 3, 0, 2]);
    expect(slots(t.sortedOrder([{ columnIndex: 0, direction: "desc" }]))).toEqual([0, 3, 1, 2]);
  });

  it("真偽値：昇順は FALSE → TRUE", () => {
    const t = single("boolean", [1, 0, null, 1, 0]);
    expect(slots(t.sortedOrder([{ columnIndex: 0, direction: "asc" }]))).toEqual([1, 4, 0, 3, 2]);
  });

  it("選択肢：文字の順ではなく、選択肢の並び順", () => {
    const options = [
      { id: 7, label: "未着手", color: "gray" as const },
      { id: 3, label: "作業中", color: "orange" as const },
      { id: 5, label: "完了", color: "green" as const },
    ];
    const t = single("choice", [5, 7, null, 3, 7], { options });
    expect(slots(t.sortedOrder([{ columnIndex: 0, direction: "asc" }]))).toEqual([1, 4, 3, 0, 2]);
    expect(slots(t.sortedOrder([{ columnIndex: 0, direction: "desc" }]))).toEqual([0, 3, 1, 4, 2]);
  });
});

describe("Table.sortedOrder（複数の列）", () => {
  /** 列ごとの値（スロット 0, 1, 2… の順）からテーブルを作る */
  function table(specs: [ColumnType, (number | string | null)[], Partial<ColumnMeta>?][]): Table {
    const t = new Table("t1", "並べ替え");
    specs.forEach(([type, values, extra], i) => {
      const data = createColumn(type);
      values.forEach((v) => data.push(v));
      t.columns.push({ meta: meta(`c${i + 1}`, `列${i + 1}`, type, extra), data });
    });
    t.resetOrder(specs[0]![1].length);
    return t;
  }
  const slots = (order: Uint32Array) => Array.from(order);

  it("1つ目の列で並べ、同じ値の行は2つ目、3つ目の列で並べる。すべて同じ行は今の順のまま", () => {
    const t = table([
      ["text", ["東京", "大阪", "東京", "大阪", "東京", "東京"]],
      ["number", [1, 5, 1, 3, 2, 1]],
      ["date", [10, 20, 30, 40, 50, 10]],
    ]);
    const order = t.sortedOrder([
      { columnIndex: 0, direction: "asc" },
      { columnIndex: 1, direction: "desc" },
      { columnIndex: 2, direction: "desc" },
    ]);
    // 「大阪」は「東京」より前（文字の番号の順）。大阪：5, 3。東京：2, 1（日付 30）, 1（10）, 1（10）
    expect(slots(order)).toEqual([1, 3, 4, 2, 0, 5]);
  });

  it("空のセルは、昇順でも降順でもその列の中で一番後ろ（前の列が同じ行の中で）", () => {
    const t = table([
      ["number", [1, 1, 1, 2]],
      ["number", [null, 3, 7, null]],
    ]);
    expect(slots(t.sortedOrder([{ columnIndex: 0, direction: "asc" }, { columnIndex: 1, direction: "asc" }]))).toEqual([1, 2, 0, 3]);
    expect(slots(t.sortedOrder([{ columnIndex: 0, direction: "asc" }, { columnIndex: 1, direction: "desc" }]))).toEqual([2, 1, 0, 3]);
    expect(slots(t.sortedOrder([{ columnIndex: 0, direction: "desc" }, { columnIndex: 1, direction: "desc" }]))).toEqual([3, 2, 1, 0]);
  });

  it("選択肢にない番号は、昇順でも降順でも選択肢のあと（空のセルよりは前）", () => {
    const options = [
      { id: 1, label: "A", color: "gray" as const },
      { id: 2, label: "B", color: "gray" as const },
    ];
    const t = table([["choice", [9, null, 2, 1], { options }]]);
    expect(slots(t.sortedOrder([{ columnIndex: 0, direction: "asc" }]))).toEqual([3, 2, 0, 1]);
    expect(slots(t.sortedOrder([{ columnIndex: 0, direction: "desc" }]))).toEqual([2, 3, 0, 1]);
  });

  it("値がほとんど重ならないテキストの列（辞書にしない列）も並べられる", () => {
    const n = 10_000;
    const values = Array.from({ length: n }, (_, i) => `id-${(i * 7919) % n}`);
    const t = table([["text", values]]);
    expect((t.columns[0]!.data as TextColumn).encoding).toBe("plain");
    const sorted = slots(t.sortedOrder([{ columnIndex: 0, direction: "asc" }])).map((s) => values[s]);
    expect(sorted.slice(0, 3)).toEqual(["id-0", "id-1", "id-2"]);
    expect(sorted[n - 1]).toBe(`id-${n - 1}`);
    const desc = slots(t.sortedOrder([{ columnIndex: 0, direction: "desc" }])).map((s) => values[s]);
    expect(desc[0]).toBe(`id-${n - 1}`);
  });

  it("値の種類が多い列を何列も重ねても、正しく並ぶ（順位を詰め直す場合）", () => {
    const n = 3000;
    const a = Array.from({ length: n }, (_, i) => (i * 37) % 1000 + 0.5);
    const b = Array.from({ length: n }, (_, i) => (i * 101) % 997);
    const c = Array.from({ length: n }, (_, i) => -((i * 13) % 991));
    const d = Array.from({ length: n }, (_, i) => i % 7);
    const t = table([
      ["number", a],
      ["number", b],
      ["number", c],
      ["number", d],
    ]);
    const keys = [
      { columnIndex: 0, direction: "asc" as const },
      { columnIndex: 1, direction: "desc" as const },
      { columnIndex: 2, direction: "asc" as const },
      { columnIndex: 3, direction: "desc" as const },
    ];
    const expected = Array.from({ length: n }, (_, i) => i).sort(
      (x, y) => a[x]! - a[y]! || b[y]! - b[x]! || c[x]! - c[y]! || d[y]! - d[x]! || x - y,
    );
    expect(slots(t.sortedOrder(keys))).toEqual(expected);
  });

  it("0 と -0 は同じ値（今の順のまま）", () => {
    const t = table([["number", [0, -0, 0]]]);
    expect(slots(t.sortedOrder([{ columnIndex: 0, direction: "asc" }]))).toEqual([0, 1, 2]);
  });
});
