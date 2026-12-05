import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta, type ColumnType } from "../shared/schema";
import { createColumn } from "./store/column";
import { Table } from "./store/table";
import { EditError, Workbook } from "./workbook";

const ctx = () => ({ currentYear: 2026 });

function meta(id: string, name: string, type: ColumnType, extra: Partial<ColumnMeta> = {}): ColumnMeta {
  return { id, name, type, format: { ...DEFAULT_FORMAT }, options: [], width: 120, ...extra };
}

/** 商品（文字）・金額（金額）・状態（選択肢）の3列のテーブル */
function sales(id = "t1"): Table {
  const t = new Table(id, "売上");
  const options = [
    { id: 1, label: "未着手", color: "gray" as const },
    { id: 2, label: "完了", color: "green" as const },
  ];
  const specs: [ColumnMeta, (number | string | null)[]][] = [
    [meta("c1", "商品", "text"), ["りんご", "みかん", "ぶどう"]],
    [meta("c2", "金額", "currency"), [100, 200, null]],
    [meta("c3", "状態", "choice", { options }), [1, 2, 2]],
  ];
  for (const [m, values] of specs) {
    const data = createColumn(m.type);
    values.forEach((v) => data.push(v));
    t.columns.push({ meta: m, data });
  }
  t.nextColumnId = 4;
  t.resetOrder(3);
  return t;
}

const cells = (wb: Workbook) => {
  const t = wb.table("t1");
  return t.readRows(0, t.rowCount);
};

let wb: Workbook;
let changes: number;

beforeEach(() => {
  wb = new Workbook(ctx);
  changes = 0;
  wb.onChange = () => changes++;
  wb.addTable(sales());
  wb.history.clear();
});

describe("セルの入力", () => {
  it("型に合う値を入れ、元に戻せる", () => {
    wb.setCell("t1", 0, "c2", "1,500");
    expect(cells(wb)[1]![0]).toBe("¥1,500");
    expect(wb.info().undoLabel).toBe("セルの編集");
    expect(wb.undo()).toBe("セルの編集");
    expect(cells(wb)[1]![0]).toBe("¥100");
    wb.redo();
    expect(cells(wb)[1]![0]).toBe("¥1,500");
  });

  it("型に合わない値は日本語の理由つきで止める", () => {
    expect(() => wb.setCell("t1", 0, "c2", "百円")).toThrow("金額として読めません");
    expect(cells(wb)[1]![0]).toBe("¥100");
  });

  it("選択肢にない値は、許可があれば選択肢に足す", () => {
    try {
      wb.setCell("t1", 0, "c3", "保留");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(EditError);
      expect((e as EditError).notInChoices).toBe(true);
    }
    wb.setCell("t1", 0, "c3", "保留", true);
    expect(wb.tableInfo("t1").columns[2]!.options.map((o) => o.label)).toEqual(["未着手", "完了", "保留"]);
    expect(cells(wb)[2]![0]).toBe("保留");
    wb.undo();
    expect(wb.tableInfo("t1").columns[2]!.options).toHaveLength(2);
    expect(cells(wb)[2]![0]).toBe("未着手");
  });

  it("空にした値は空値になり、編集用の文字列も空", () => {
    wb.setCell("t1", 1, "c2", "");
    expect(wb.getEditText("t1", 1, "c2")).toBe("");
    expect(wb.getEditText("t1", 0, "c2")).toBe("100");
  });

  it("変更を知らせ、変わったチャンクに印を付ける", () => {
    const data = wb.table("t1").columns[1]!.data;
    data.dirtyChunks.clear();
    wb.setCell("t1", 0, "c2", "5");
    expect(changes).toBeGreaterThan(0);
    expect(data.dirtyChunks.has(0)).toBe(true);
  });
});

describe("貼り付け", () => {
  it("合わない値は入れずに数え、はみ出した行は足す", () => {
    const r = wb.pasteCells("t1", 2, 0, [
      ["メロン", "300", "完了", "余り"],
      ["いちご", "高い", "未着手"],
    ]);
    expect(r).toEqual({
      applied: 5,
      rejected: 1,
      firstError: "4行目の「金額」：金額として読めません：「高い」",
      rowsAdded: 1,
      skippedColumns: 1,
    });
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "メロン", "いちご"]);
    wb.undo();
    expect(wb.table("t1").rowCount).toBe(3);
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
  });

  it("コピーと貼り付けで往復できる", () => {
    const text = wb.copyCells("t1", { rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 3 });
    expect(text).toBe("りんご\t¥100\t未着手\nみかん\t¥200\t完了");
    wb.pasteCells("t1", 3, 0, [
      ["りんご", "¥100", "未着手"],
      ["みかん", "¥200", "完了"],
    ]);
    expect(wb.copyCells("t1", { rowStart: 3, rowEnd: 5, colStart: 0, colEnd: 3 })).toBe(text);
  });
});

describe("消去", () => {
  it("範囲のセルを空値にし、元に戻せる", () => {
    wb.clearCells("t1", { rowStart: 0, rowEnd: 2, colStart: 1, colEnd: 3 });
    expect(cells(wb)[1]).toEqual(["", "", ""]);
    expect(cells(wb)[2]).toEqual(["", "", "完了"]);
    wb.undo();
    expect(cells(wb)[1]).toEqual(["¥100", "¥200", ""]);
  });
});

describe("行", () => {
  it("途中に空の行を足し、元に戻せる", () => {
    wb.addRows("t1", 1, 2);
    expect(cells(wb)[0]).toEqual(["りんご", "", "", "みかん", "ぶどう"]);
    wb.undo();
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
    wb.redo();
    expect(wb.table("t1").rowCount).toBe(5);
  });

  it("行を消し、元に戻すと同じ場所に戻る", () => {
    wb.deleteRows("t1", 0, 2);
    expect(cells(wb)[0]).toEqual(["ぶどう"]);
    expect(wb.info().undoLabel).toBe("2行の削除");
    wb.undo();
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
  });
});

describe("列", () => {
  it("列を足すと重ならない名前が付き、固定列の数も合わせる", () => {
    wb.setFrozen("t1", 1);
    const id = wb.addColumn("t1", 0, "number");
    const info = wb.tableInfo("t1");
    expect(info.columns[0]!.id).toBe(id);
    expect(info.columns[0]!.name).toBe("列4");
    expect(info.frozenColumns).toBe(2);
    expect(cells(wb)[0]).toEqual(["", "", ""]);
    wb.undo();
    expect(wb.tableInfo("t1").columns).toHaveLength(3);
    expect(wb.tableInfo("t1").frozenColumns).toBe(1);
  });

  it("列を消すと保存先からも消す。最後の1列は消せない", () => {
    wb.deleteColumn("t1", "c2");
    expect(wb.pendingDeletes).toContain("t1/c2/");
    expect(wb.tableInfo("t1").columns.map((c) => c.name)).toEqual(["商品", "状態"]);
    wb.undo();
    expect(wb.tableInfo("t1").columns.map((c) => c.name)).toEqual(["商品", "金額", "状態"]);
    wb.deleteColumn("t1", "c2");
    wb.deleteColumn("t1", "c3");
    expect(() => wb.deleteColumn("t1", "c1")).toThrow("最後の列は削除できません");
  });

  it("列名は空や重複にできない", () => {
    expect(() => wb.updateColumn("t1", "c1", { name: " " })).toThrow("列名を入力してください");
    expect(() => wb.updateColumn("t1", "c1", { name: "金額" })).toThrow("同じ名前の列がすでにあります");
    wb.updateColumn("t1", "c1", { name: "品名" });
    expect(wb.info().undoLabel).toBe("列の設定の変更");
  });

  it("幅は範囲内に収め、元に戻す記録には残さない", () => {
    wb.updateColumn("t1", "c1", { width: 5 });
    expect(wb.tableInfo("t1").columns[0]!.width).toBe(48);
    expect(wb.info().undoLabel).toBeNull();
  });

  it("選択肢を消すと、使っていたセルは空値になり、元に戻せる", () => {
    expect(wb.countChoiceUse("t1", "c3", 2)).toBe(2);
    wb.updateColumn("t1", "c3", { options: [{ id: 1, label: "未着手", color: "gray" }] });
    expect(cells(wb)[2]).toEqual(["未着手", "", ""]);
    wb.undo();
    expect(cells(wb)[2]).toEqual(["未着手", "完了", "完了"]);
  });

  it("重複した選択肢は作れない", () => {
    expect(() =>
      wb.updateColumn("t1", "c3", {
        options: [
          { id: 1, label: "A", color: "gray" },
          { id: 2, label: "A ", color: "green" },
        ],
      }),
    ).toThrow("同じ名前の選択肢があります");
  });

  it("型を変える前に失敗の数を見て、変えると変換できない値は空値になる", () => {
    wb.setCell("t1", 2, "c1", "300");
    expect(wb.previewTypeChange("t1", "c1", "number")).toEqual({
      failures: 2,
      examples: [
        { row: 1, value: "りんご" },
        { row: 2, value: "みかん" },
      ],
    });
    wb.changeType("t1", "c1", "number");
    expect(wb.tableInfo("t1").columns[0]!.type).toBe("number");
    expect(cells(wb)[0]).toEqual(["", "", "300"]);
    wb.undo();
    expect(wb.tableInfo("t1").columns[0]!.type).toBe("text");
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "300"]);
  });
});

describe("テーブル", () => {
  it("名前の重なりを避けて追加し、名前を変え、消して戻せる", () => {
    wb.addTable(sales("t2"));
    expect(wb.info().tables.map((t) => t.name)).toEqual(["売上", "売上 (2)"]);
    wb.undo();
    expect(wb.info().tables).toHaveLength(1);

    expect(() => wb.renameTable("t1", "")).toThrow("テーブル名を入力してください");
    wb.renameTable("t1", "売上2026");
    expect(wb.info().tables[0]!.name).toBe("売上2026");

    wb.deleteTable("t1");
    expect(wb.info().tables).toHaveLength(0);
    expect(wb.pendingDeletes).toContain("t1/");
    expect(() => wb.table("t1")).toThrow("テーブルが見つかりません");
    wb.undo();
    expect(wb.info().tables[0]!.name).toBe("売上2026");
  });
});
