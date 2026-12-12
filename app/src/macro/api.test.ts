import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta, type ColumnType } from "../shared/schema";
import { createColumn } from "../engine/store/column";
import { Table } from "../engine/store/table";
import { Workbook } from "../engine/workbook";
import { emptyStats, macroBook, type MacroBook, type MacroStats } from "./api";
import { MacroError } from "./values";

const ctx = () => ({ currentYear: 2026 });

function meta(id: string, name: string, type: ColumnType, extra: Partial<ColumnMeta> = {}): ColumnMeta {
  return { id, name, type, format: { ...DEFAULT_FORMAT }, options: [], width: 120, ...extra };
}

const STATES = [
  { id: 1, label: "未入金", color: "gray" as const },
  { id: 2, label: "入金済み", color: "green" as const },
];

/** 顧客（文字）・金額（通貨）・状態（選択肢）・期日（日付）・確認（真偽値）・登録（日時）の売上 */
function sales(): Table {
  const t = new Table("t1", "売上");
  const specs: [ColumnMeta, (number | string | null)[]][] = [
    [meta("c1", "顧客", "text"), ["青木", "井上", "上田"]],
    [meta("c2", "金額", "currency"), [100, 200, null]],
    [meta("c3", "状態", "choice", { options: STATES }), [1, 2, 1]],
    [meta("c4", "期日", "date"), [20_793, null, 20_794]],
    [meta("c5", "確認", "boolean"), [1, 0, null]],
    [meta("c6", "登録", "datetime"), [20_793 * 86_400_000 + 34_215_000, null, null]],
  ];
  for (const [m, values] of specs) {
    const data = createColumn(m.type);
    values.forEach((v) => data.push(v));
    t.columns.push({ meta: m, data });
  }
  t.nextColumnId = 7;
  t.resetOrder(3);
  return t;
}

/** 顧客・金額の2列で、行のない督促リスト */
function reminders(): Table {
  const t = new Table("t2", "督促リスト");
  for (const m of [meta("c1", "顧客", "text"), meta("c2", "金額", "currency")]) t.columns.push({ meta: m, data: createColumn(m.type) });
  t.nextColumnId = 3;
  t.resetOrder(0);
  return t;
}

let wb: Workbook;
let stats: MacroStats;
let book: MacroBook;

beforeEach(() => {
  wb = new Workbook(ctx);
  wb.addTable(sales());
  wb.addTable(reminders());
  wb.history.clear();
  stats = emptyStats();
  book = macroBook(wb, stats);
});

describe("読む", () => {
  it("テーブルと列の名前、行の数", () => {
    expect(book.tableNames).toEqual(["売上", "督促リスト"]);
    const t = book.table("売上");
    expect(t.name).toBe("売上");
    expect(t.rowCount).toBe(3);
    expect(t.columnNames).toEqual(["顧客", "金額", "状態", "期日", "確認", "登録"]);
  });

  it("型ごとの値（空は null、日付・日時は ISO の形、選択肢は名前）", () => {
    const t = book.table("売上");
    expect(t.column("顧客").values()).toEqual(["青木", "井上", "上田"]);
    expect(t.column("金額").values()).toEqual([100, 200, null]);
    expect(t.column("状態").values()).toEqual(["未入金", "入金済み", "未入金"]);
    expect(t.column("期日").values()).toEqual(["2026-12-06", null, "2026-12-07"]);
    expect(t.column("確認").values()).toEqual([true, false, null]);
    expect(t.column("登録").values()).toEqual(["2026-12-06 09:30:15", null, null]);
  });

  it("並べ替えたあとは、表示順の値を返す", () => {
    wb.sortRows("t1", [{ columnId: "c2", direction: "desc" }]);
    expect(book.table("売上").column("顧客").values()).toEqual(["井上", "青木", "上田"]);
  });

  it("ないテーブル・列は、あるものを並べて止める", () => {
    expect(() => book.table("売り上げ")).toThrow(new MacroError("「売り上げ」というテーブルはありません。あるのは 「売上」・「督促リスト」 です。"));
    expect(() => book.table("売上").column("値段")).toThrow(MacroError);
  });

  it("rowsWhere は条件に合う行の番号を返す（true のときだけ）", () => {
    const t = book.table("売上");
    const state = t.column("状態").values();
    expect(t.rowsWhere((i) => state[i] === "未入金")).toEqual([0, 2]);
    expect(t.rowsWhere(() => 1)).toEqual([]);
  });
});

describe("書く", () => {
  it("列の値をまとめて入れる。変わったセルだけを数える", () => {
    const t = book.table("売上");
    t.column("金額").setValues([100, 250, 300]);
    expect(t.column("金額").values()).toEqual([100, 250, 300]);
    expect(stats.cellsChanged).toBe(2);
    expect(wb.info().undoLabel).toBe("マクロ");
    wb.undo();
    expect(t.column("金額").values()).toEqual([100, 200, null]);
  });

  it("型ごとの値を入れられる（空の文字は空にする）", () => {
    const t = book.table("売上");
    t.column("顧客").setValues(["A", "", null]);
    t.column("状態").setValues(["入金済み", null, "入金済み"]);
    t.column("期日").setValues(["2026-01-31", "2024-02-29", null]);
    t.column("確認").setValues([false, true, true]);
    t.column("登録").setValues(["2026-12-06 09:30", "2026-12-06 09:30:15.25", null]);
    expect(t.column("顧客").values()).toEqual(["A", null, null]);
    expect(t.column("状態").values()).toEqual(["入金済み", null, "入金済み"]);
    expect(t.column("期日").values()).toEqual(["2026-01-31", "2024-02-29", null]);
    expect(t.column("確認").values()).toEqual([false, true, true]);
    expect(t.column("登録").values()).toEqual(["2026-12-06 09:30:00", "2026-12-06 09:30:15.250", null]);
  });

  it("型に合わない値は、列と行と直し方を出して止め、何も変えない", () => {
    const t = book.table("売上");
    expect(() => t.column("金額").setValues([1, "100", 3])).toThrow(
      new MacroError("「金額」の 2行目：数値の列です。\"100\" は数ではないので入れられません。Number(…) で数にしてから入れてください。"),
    );
    expect(t.column("金額").values()).toEqual([100, 200, null]);
    expect(() => t.column("金額").setValues([1, Number.NaN, 3])).toThrow(MacroError);
    expect(() => t.column("顧客").setValues([1, "b", "c"])).toThrow(MacroError);
    expect(() => t.column("確認").setValues([1, true, true])).toThrow(MacroError);
    expect(() => t.column("期日").setValues(["2026/12/06", null, null])).toThrow(MacroError);
    expect(() => t.column("期日").setValues(["2026-02-30", null, null])).toThrow(MacroError);
    expect(() => t.column("登録").setValues(["2026-12-06 25:00", null, null])).toThrow(MacroError);
    expect(() => t.column("状態").setValues(["保留", null, null])).toThrow(/選択肢にありません。選べるのは 未入金・入金済み です/);
    expect(() => t.column("顧客").setValues([undefined, null, null])).toThrow(MacroError);
    expect(stats.cellsChanged).toBe(0);
  });

  it("値の数が行の数と違えば止める", () => {
    expect(() => book.table("売上").column("金額").setValues([1, 2])).toThrow(/2個の値を入れようとしましたが、表は 3行です/);
  });

  it("計算列には書けない（読むことはできる）", () => {
    wb.setFormula("t1", "c2", "1 + 1");
    const column = book.table("売上").column("金額");
    expect(column.computed).toBe(true);
    expect(column.values()).toEqual([2, 2, 2]);
    expect(() => column.setValues([1, 2, 3])).toThrow(/計算列なので、値を書き換えられません/);
  });

  it("読み取り専用の表には書けない", () => {
    wb.setReadOnly("t1", true);
    expect(() => book.table("売上").column("金額").setValues([1, 2, 3])).toThrow(MacroError);
  });
});

describe("行", () => {
  it("最後に空の行を足す", () => {
    const t = book.table("売上");
    t.addRows(2);
    expect(t.rowCount).toBe(5);
    expect(t.column("顧客").values()).toEqual(["青木", "井上", "上田", null, null]);
    expect(stats.rowsAdded).toBe(2);
    expect(() => t.addRows(-1)).toThrow(MacroError);
    expect(() => t.addRows(1.5)).toThrow(MacroError);
  });

  it("番号の行を消す（重なりと順はまとめる）", () => {
    const t = book.table("売上");
    t.deleteRows([2, 0, 2]);
    expect(t.column("顧客").values()).toEqual(["井上"]);
    expect(stats.rowsDeleted).toBe(2);
    expect(() => t.deleteRows([5])).toThrow(/行の番号 5 は表の外です/);
  });

  it("列の値で並べ替える", () => {
    const t = book.table("売上");
    // 選択肢は選択肢の順、空のセルは向きによらず後ろ
    t.sort([{ column: "状態" }, { column: "金額", direction: "desc" }]);
    expect(t.column("顧客").values()).toEqual(["青木", "上田", "井上"]);
    expect(stats.sorted).toBe(1);
    expect(() => t.sort([])).toThrow(MacroError);
  });

  it("ほかの表の行で置き換える（ほかの列は空になる）", () => {
    const source = book.table("売上");
    const state = source.column("状態").values();
    const list = book.table("督促リスト");
    list.replaceRows(source, source.rowsWhere((i) => state[i] === "未入金"), ["顧客", "金額"]);
    expect(list.column("顧客").values()).toEqual(["青木", "上田"]);
    expect(list.column("金額").values()).toEqual([100, null]);
    // もう一度置き換えると、前の行は消える
    list.replaceRows(source, [1], ["顧客"]);
    expect(list.column("顧客").values()).toEqual(["井上"]);
    expect(list.column("金額").values()).toEqual([null]);
  });

  it("置き換える列の型が合わなければ、何も変えずに止める", () => {
    const source = book.table("売上");
    const list = book.table("督促リスト");
    list.replaceRows(source, [0], ["顧客"]);
    wb.addTableWithColumns("別", [{ name: "顧客", type: "number" }]);
    expect(() => book.table("別").replaceRows(source, [0], ["顧客"])).toThrow(MacroError);
    expect(book.table("別").rowCount).toBe(0);
    expect(() => list.replaceRows({} as never, [0], ["顧客"])).toThrow(MacroError);
  });
});

describe("テーブルを足す", () => {
  it("列の名前と型を決めた、行のないテーブル", () => {
    const t = book.addTable("集計", [
      { name: "支店", type: "choice", choices: ["東京", "大阪"] },
      { name: "売上", type: "currency", currency: "USD" },
    ]);
    expect(book.tableNames).toEqual(["売上", "督促リスト", "集計"]);
    expect(t.rowCount).toBe(0);
    t.addRows(2);
    t.column("支店").setValues(["東京", "大阪"]);
    t.column("売上").setValues([1.5, 2]);
    expect(t.column("支店").values()).toEqual(["東京", "大阪"]);
    const added = wb.tables[2]!;
    expect(added.columns[1]!.meta.format.currency).toBe("USD");
    expect(stats.tablesAdded).toBe(1);
  });

  it("名前の重なり・列のない表・知らない型は止める", () => {
    expect(() => book.addTable("売上", [{ name: "a", type: "text" }])).toThrow(MacroError);
    expect(() => book.addTable("空", [])).toThrow(MacroError);
    expect(() => book.addTable("x", [{ name: "a", type: "money" as never }])).toThrow(/型 money はありません/);
    expect(() => book.addTable("y", [{ name: "a", type: "text" }, { name: "a", type: "text" }])).toThrow(MacroError);
    expect(book.tableNames).toEqual(["売上", "督促リスト"]);
  });
});

describe("1手ずつ書き戻すときの知らせ（onChange）", () => {
  it("ブックを変える操作を1回し終えるたびに1回呼ぶ。読むだけの操作や、何も変えなかった操作では呼ばない", () => {
    let calls = 0;
    const b = macroBook(wb, emptyStats(), () => calls++);
    const t = b.table("売上");
    t.column("金額").values();
    t.rowsWhere(() => true);
    void t.rowCount;
    expect(calls).toBe(0);
    t.column("金額").setValues([100, 200, null]); // 同じ値なので変わらない
    t.addRows(0);
    t.deleteRows([]);
    expect(calls).toBe(0);
    t.column("金額").setValues([1, 2, 3]);
    expect(calls).toBe(1);
    t.addRows(2);
    expect(calls).toBe(2);
    t.deleteRows([3, 4]);
    expect(calls).toBe(3);
    t.sort([{ column: "金額", direction: "desc" }]);
    expect(calls).toBe(4);
    b.table("督促リスト").replaceRows(t, [0, 1], ["顧客", "金額"]);
    expect(calls).toBe(5);
    b.addTable("メモ", [{ name: "本文", type: "text" }]);
    expect(calls).toBe(6);
  });

  it("止まった操作では呼ばない", () => {
    let calls = 0;
    const b = macroBook(wb, emptyStats(), () => calls++);
    expect(() => b.table("売上").column("金額").setValues(["100", 1, 2])).toThrow(MacroError);
    expect(calls).toBe(0);
  });
});
