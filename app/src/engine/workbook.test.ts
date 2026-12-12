import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta, type ColumnType } from "../shared/schema";
import { createColumn } from "./store/column";
import { Table } from "./store/table";
import { HISTORY_LIMIT } from "./history";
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

  it("変更を知らせる", () => {
    wb.setCell("t1", 0, "c2", "5");
    expect(changes).toBeGreaterThan(0);
  });
});

describe("テキストは1セル10万字まで", () => {
  const long = "あ".repeat(100_001);
  const exact = "あ".repeat(100_000);

  it("入力は確定せず、上限と今の文字数を理由にする。ちょうど10万字なら入る", () => {
    expect(() => wb.setCell("t1", 0, "c1", long)).toThrow("1セルに入るのは100,000字までです（今は100,001字）");
    expect(cells(wb)[0]![0]).toBe("りんご");
    wb.setCell("t1", 0, "c1", exact);
    expect(cells(wb)[0]![0]).toBe(exact);
  });

  it("貼り付けは、超えたセルだけ入れずに、型に合わないセルとは分けて数える", () => {
    const r = wb.pasteCells("t1", 0, 0, [
      [long, "高い"],
      ["メロン", "300"],
      [long, "400"],
    ]);
    expect(r).toMatchObject({ applied: 3, rejected: 1, tooLong: 2, firstTooLong: "1行目の「商品」：100,001字" });
    expect(cells(wb)[0]).toEqual(["りんご", "メロン", "ぶどう"]);
  });

  it("置換で10万字を超えるセルは置き換えずに数える", () => {
    wb.setCell("t1", 0, "c1", "あ".repeat(50_000));
    const r = wb.applyReplacements("t1", [{ col: 0, row: 0, text: long }, { col: 0, row: 1, text: "もも" }], "すべて置換");
    expect(r).toEqual({ applied: 1, rejected: 0, firstError: null, tooLong: 1, firstTooLong: "1行目の「商品」：100,001字" });
  });
});

describe("縞模様", () => {
  it("行・列の縞は見た目だけの設定で、元に戻す記録にも保存していない変更にもしない。テーブルのコピーは設定を引き継ぐ", () => {
    wb.markSaved();
    wb.setStripes("t1", { rows: true });
    expect(wb.tableInfo("t1")).toMatchObject({ rowStripes: true, columnStripes: false });
    wb.setStripes("t1", { columns: true });
    expect(wb.tableInfo("t1")).toMatchObject({ rowStripes: true, columnStripes: true });
    expect(wb.info().undoLabel).toBeNull();
    expect(wb.contentChanged()).toBe(false);
    const copy = wb.duplicateTable("t1");
    expect(wb.tableInfo(copy)).toMatchObject({ rowStripes: true, columnStripes: true });
    wb.setStripes("t1", { rows: false });
    expect(wb.tableInfo("t1")).toMatchObject({ rowStripes: false, columnStripes: true });
  });
});

describe("貼り付け", () => {
  it("合わない値は入れずに数え、はみ出した行と列は足す", () => {
    const r = wb.pasteCells("t1", 2, 0, [
      ["メロン", "300", "完了", "12"],
      ["いちご", "高い", "未着手"],
    ]);
    expect(r).toEqual({
      applied: 7,
      rejected: 1,
      firstError: "4行目の「金額」：金額として読めません：「高い」",
      tooLong: 0,
      firstTooLong: null,
      rowsAdded: 1,
      columnsAdded: 1,
      typeNotice: "「列4」を数値の列にしました（型は「列の設定」で変えられます）",
    });
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "メロン", "いちご"]);
    expect(wb.tableInfo("t1").columns[3]).toMatchObject({ name: "列4", type: "number", autoType: true });
    wb.undo();
    expect(wb.table("t1").rowCount).toBe(3);
    expect(wb.tableInfo("t1").columns).toHaveLength(3);
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
  });

  it("型が決まっていない列は、貼り付けた値から型を決める", () => {
    const [id] = wb.addColumns("t1", 3, 1);
    const r = wb.pasteCells("t1", 0, 3, [["2026/12/01"], ["2026/12/02"], [""]]);
    expect(r.typeNotice).toBe("「列4」を日付の列にしました（型は「列の設定」で変えられます）");
    expect(cells(wb)[3]).toEqual(["2026-12-01", "2026-12-02", ""]);
    expect(wb.tableInfo("t1").undecided).toEqual([]);
    wb.undo();
    expect(wb.tableInfo("t1").columns[3]!.type).toBe("text");
    expect(wb.tableInfo("t1").undecided).toEqual([id]);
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

describe("並べ替え", () => {
  it("1列の値でテーブル全体の行を並べ替え、元に戻すと前の順に戻る", () => {
    wb.sortRows("t1", [{ columnId: "c2", direction: "desc" }]);
    // 金額：200, 100, 空。ほかの列も行ごと動く
    expect(cells(wb)[0]).toEqual(["みかん", "りんご", "ぶどう"]);
    expect(cells(wb)[2]).toEqual(["完了", "未着手", "完了"]);
    expect(wb.info().undoLabel).toBe("「金額」で降順に並べ替え");
    wb.undo();
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
    wb.redo();
    expect(cells(wb)[0]).toEqual(["みかん", "りんご", "ぶどう"]);
  });

  it("並べ替えはその時の1回だけ。あとから値を変えた行は動かない", () => {
    wb.sortRows("t1", [{ columnId: "c2", direction: "asc" }]);
    wb.setCell("t1", 0, "c2", "999");
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
  });

  it("最後に並べ替えた列と向きを返す。値・行が変わったら消え、元に戻すと前の印に戻る", () => {
    const sorted = () => wb.tableInfo("t1").sorted;
    expect(sorted()).toBeUndefined();
    wb.sortRows("t1", [{ columnId: "c2", direction: "asc" }]);
    expect(sorted()).toEqual([{ columnId: "c2", direction: "asc" }]);
    wb.sortRows("t1", [{ columnId: "c2", direction: "desc" }]);
    expect(sorted()).toEqual([{ columnId: "c2", direction: "desc" }]);
    wb.undo();
    expect(sorted()).toEqual([{ columnId: "c2", direction: "asc" }]);
    wb.undo();
    expect(sorted()).toBeUndefined();
    wb.redo();
    expect(sorted()).toEqual([{ columnId: "c2", direction: "asc" }]);

    // 並べ替えたあと、ほかの列でも値を直したら、並んでいるとは言えないので消す
    wb.setCell("t1", 0, "c1", "かき");
    expect(sorted()).toBeUndefined();
    wb.sortRows("t1", [{ columnId: "c1", direction: "asc" }]);
    wb.addRows("t1", 0, 1);
    expect(sorted()).toBeUndefined();
    wb.sortRows("t1", [{ columnId: "c1", direction: "asc" }]);
    wb.deleteRows("t1", 0, 1);
    expect(sorted()).toBeUndefined();
    // 列の幅など見た目の設定では消えない
    wb.sortRows("t1", [{ columnId: "c1", direction: "asc" }]);
    wb.updateColumn("t1", "c1", { width: 200 });
    expect(sorted()).toEqual([{ columnId: "c1", direction: "asc" }]);
  });

  it("複数の列で並べ替える：1つ目の列が同じ行は、2つ目の列で並べる", () => {
    // 状態：未着手 → 完了（選択肢の順）。完了の2行（みかん・ぶどう）は名前の順
    wb.sortRows("t1", [
      { columnId: "c3", direction: "asc" },
      { columnId: "c1", direction: "asc" },
    ]);
    expect(cells(wb)[0]).toEqual(["りんご", "ぶどう", "みかん"]);
    expect(wb.info().undoLabel).toBe("「状態」（昇順）→「商品」（昇順）で並べ替え");
    expect(wb.tableInfo("t1").sorted).toEqual([
      { columnId: "c3", direction: "asc" },
      { columnId: "c1", direction: "asc" },
    ]);
    wb.sortRows("t1", [
      { columnId: "c3", direction: "desc" },
      { columnId: "c1", direction: "desc" },
    ]);
    expect(cells(wb)[0]).toEqual(["みかん", "ぶどう", "りんご"]);
    wb.undo();
    expect(cells(wb)[0]).toEqual(["りんご", "ぶどう", "みかん"]);
  });

  it("同じ列を2回選ぶ・列がない・向きが正しくないときはエラーにし、並びを変えない", () => {
    expect(() =>
      wb.sortRows("t1", [
        { columnId: "c1", direction: "asc" },
        { columnId: "c1", direction: "desc" },
      ]),
    ).toThrow("「商品」が2回あります");
    expect(() => wb.sortRows("t1", [])).toThrow("並べ替える列を選んでください");
    expect(() => wb.sortRows("t1", [{ columnId: "c1", direction: "up" as "asc" }])).toThrow("向き");
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
    expect(wb.info().undoLabel).toBeNull();
  });

  it("並べ替えると変更ありになる。ない列ではエラー", () => {
    const before = changes;
    wb.sortRows("t1", [{ columnId: "c1", direction: "asc" }]);
    expect(changes).toBe(before + 1);
    expect(() => wb.sortRows("t1", [{ columnId: "nope", direction: "asc" }])).toThrow(EditError);
  });
});

describe("列", () => {
  it("列の幅・グループ化・列の固定は見た目だけなので、保存していない変更に数えない（保存するときはいっしょに書く）", () => {
    const before = changes;
    wb.updateColumn("t1", "c1", { width: 200 });
    wb.updateColumn("t1", "c1", { hideRepeats: true });
    wb.setFrozen("t1", 1);
    wb.setColumnWidths("t1", [{ columnId: "c1", width: 90 }]);
    expect(changes).toBe(before);
    expect(wb.history.undoLabel).toBeNull();
    // 名前を変えるのはデータの変更
    wb.updateColumn("t1", "c1", { name: "品名" });
    expect(changes).toBe(before + 1);
  });

  it("列の幅をまとめて変える。決まった範囲に収め、なくなった列は飛ばす。読み取り専用のテーブルでも変えられる", () => {
    wb.setReadOnly("t1", true);
    wb.setColumnWidths("t1", [
      { columnId: "c1", width: 95.6 },
      { columnId: "なくなった列", width: 100 },
      { columnId: "c2", width: 5 },
      { columnId: "c3", width: 9999 },
    ]);
    expect(wb.tableInfo("t1").columns.map((c) => c.width)).toEqual([96, 48, 1200]);
  });

  it("列を足すと重ならない名前が付き、固定列の数も合わせる", () => {
    wb.setFrozen("t1", 1);
    const [id] = wb.addColumns("t1", 0, 1);
    const info = wb.tableInfo("t1");
    expect(info.columns[0]!.id).toBe(id);
    expect(info.columns[0]!.name).toBe("列4");
    expect(info.columns[0]!.autoType).toBe(true);
    expect(info.undecided).toEqual([id]);
    expect(info.frozenColumns).toBe(2);
    expect(cells(wb)[0]).toEqual(["", "", ""]);
    wb.undo();
    expect(wb.tableInfo("t1").columns).toHaveLength(3);
    expect(wb.tableInfo("t1").frozenColumns).toBe(1);
  });

  it("いくつかの列をまとめて足す", () => {
    const ids = wb.addColumns("t1", 1, 2);
    expect(wb.tableInfo("t1").columns.map((c) => c.name)).toEqual(["商品", "列4", "列5", "金額", "状態"]);
    expect(wb.info().undoLabel).toBe("2列の追加");
    wb.undo();
    expect(wb.tableInfo("t1").columns.map((c) => c.id)).not.toContain(ids[0]);
  });

  it("列を消せる。すべての列は消せない", () => {
    wb.deleteColumns("t1", ["c2"]);
    expect(wb.tableInfo("t1").columns.map((c) => c.name)).toEqual(["商品", "状態"]);
    wb.undo();
    expect(wb.tableInfo("t1").columns.map((c) => c.name)).toEqual(["商品", "金額", "状態"]);
    expect(() => wb.deleteColumns("t1", ["c1", "c2", "c3"])).toThrow("すべての列は削除できません");
    expect(wb.tableInfo("t1").columns).toHaveLength(3);
  });

  it("離れた列をまとめて消し、元に戻すと元の位置に戻る", () => {
    wb.setFrozen("t1", 2);
    wb.deleteColumns("t1", ["c3", "c1"]);
    expect(wb.tableInfo("t1").columns.map((c) => c.name)).toEqual(["金額"]);
    expect(wb.tableInfo("t1").frozenColumns).toBe(1);
    expect(wb.info().undoLabel).toBe("2列の削除");
    wb.undo();
    expect(wb.tableInfo("t1").columns.map((c) => c.name)).toEqual(["商品", "金額", "状態"]);
    expect(wb.tableInfo("t1").frozenColumns).toBe(2);
  });

  it("列を移すと順が変わり、元に戻すと元の順に戻る", () => {
    const names = () => wb.tableInfo("t1").columns.map((c) => c.name);
    const before = changes;
    wb.moveColumns("t1", 0, 1, 2);
    expect(names()).toEqual(["金額", "状態", "商品"]);
    expect(cells(wb).map((c) => c[0])).toEqual(["¥100", "未着手", "りんご"]);
    expect(wb.info().undoLabel).toBe("列の移動");
    expect(changes).toBe(before + 1);
    wb.undo();
    expect(names()).toEqual(["商品", "金額", "状態"]);
    wb.redo();
    expect(names()).toEqual(["金額", "状態", "商品"]);
  });

  it("続いた列をまとめて移す。位置は移す列を除いて数える", () => {
    const names = () => wb.tableInfo("t1").columns.map((c) => c.name);
    wb.moveColumns("t1", 1, 2, 0);
    expect(names()).toEqual(["金額", "状態", "商品"]);
    expect(wb.info().undoLabel).toBe("2列の移動");
    wb.undo();
    expect(names()).toEqual(["商品", "金額", "状態"]);
  });

  it("同じ位置へは移さず、記録も残さない。範囲の外は止める", () => {
    wb.moveColumns("t1", 1, 1, 1);
    expect(wb.info().undoLabel).toBeNull();
    expect(() => wb.moveColumns("t1", 2, 2, 0)).toThrow();
    expect(() => wb.moveColumns("t1", 0, 1, 3)).toThrow();
    expect(() => wb.moveColumns("t1", 0, 0, 1)).toThrow();
  });

  it("固定する列の数は変えない（固定の範囲へ入れた列は固定され、外へ出した列は外れる）", () => {
    wb.setFrozen("t1", 1);
    wb.moveColumns("t1", 2, 1, 0);
    expect(wb.tableInfo("t1").columns.map((c) => c.name)).toEqual(["状態", "商品", "金額"]);
    expect(wb.tableInfo("t1").frozenColumns).toBe(1);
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

  it("「グループ化」は見た目の設定なので、切り替えても元に戻す記録には残さない", () => {
    wb.updateColumn("t1", "c1", { hideRepeats: true });
    expect(wb.tableInfo("t1").columns[0]!.hideRepeats).toBe(true);
    wb.updateColumn("t1", "c1", { hideRepeats: false });
    expect(wb.tableInfo("t1").columns[0]).not.toHaveProperty("hideRepeats");
    expect(wb.info().undoLabel).toBeNull();
  });

  it("選択肢を消すと、使っていたセルは空値になり、元に戻せる", () => {
    expect(wb.countChoiceUse("t1", "c3", 2)).toBe(2);
    wb.updateColumn("t1", "c3", { options: [{ id: 1, label: "未着手", color: "gray" }] });
    expect(cells(wb)[2]).toEqual(["未着手", "", ""]);
    wb.undo();
    expect(cells(wb)[2]).toEqual(["未着手", "完了", "完了"]);
  });

  it("テキストを数値にするとき、小数の桁が多い値は空にせず小数10桁に丸める。丸める数を先に知らせる", () => {
    wb.setCell("t1", 0, "c1", "0.30000000000000004");
    wb.setCell("t1", 1, "c1", "1.5");
    wb.setCell("t1", 2, "c1", "2");
    expect(wb.previewTypeChange("t1", "c1", "number")).toEqual({ failures: 0, examples: [], timesDropped: 0, rounded: 1 });
    wb.changeType("t1", "c1", "number");
    expect(wb.getEditText("t1", 0, "c1")).toBe("0.3");
    expect(wb.getEditText("t1", 1, "c1")).toBe("1.5");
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
      timesDropped: 0,
      rounded: 0,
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
    expect(() => wb.table("t1")).toThrow("テーブルが見つかりません");
    wb.undo();
    expect(wb.info().tables[0]!.name).toBe("売上2026");
  });

  it("複数のテーブルをまとめて消し、元に戻すと1回で元の並びに戻る", () => {
    wb.addTable(sales("t2"));
    wb.addTable(sales("t3"));
    wb.addTable(sales("t4"));
    expect(wb.info().tables.map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4"]);
    // 渡す順や重なりにかかわらず、並びの上から消す
    wb.deleteTables(["t4", "t2", "t4"]);
    expect(wb.info().tables.map((t) => t.id)).toEqual(["t1", "t3"]);
    expect(wb.info().undoLabel).toBe("2つのテーブルの削除");
    wb.undo();
    expect(wb.info().tables.map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4"]);
    wb.redo();
    expect(wb.info().tables.map((t) => t.id)).toEqual(["t1", "t3"]);
  });
});

describe("空のテーブルと、一番下・右端の空の行・列", () => {
  it("空のテーブルは1行1列で、型は決まっていない", () => {
    const id = wb.createTable();
    const info = wb.tableInfo(id);
    expect(info.name).toBe("テーブル1");
    expect(info.rowCount).toBe(1);
    expect(info.columns.map((c) => c.name)).toEqual(["列1"]);
    expect(info.undecided).toEqual([info.columns[0]!.id]);
    expect(wb.tableInfo(wb.createTable()).name).toBe("テーブル2");
    expect(wb.info().undoLabel).toBe("テーブルの作成");
  });

  it("最初に入力した値で型を決め、元に戻すと型も戻る", () => {
    const id = wb.createTable();
    const col = wb.tableInfo(id).columns[0]!.id;
    const r = wb.setCell(id, 0, col, "1,200");
    expect(r).toEqual({ col: 0, typeNotice: "「列1」を数値の列にしました（型は「列の設定」で変えられます）" });
    expect(wb.tableInfo(id).columns[0]!.type).toBe("number");
    expect(wb.tableInfo(id).undecided).toEqual([]);
    // 決まったあとは、型に合わない値を入れられない
    expect(() => wb.setCell(id, 0, col, "千二百")).toThrow("数値として読めません");
    wb.undo();
    expect(wb.tableInfo(id).columns[0]!.type).toBe("text");
    expect(wb.tableInfo(id).undecided).toEqual([col]);
  });

  it("列の値をすべて消すと、次の入力で型を決め直す", () => {
    const id = wb.createTable();
    const col = wb.tableInfo(id).columns[0]!.id;
    wb.setCell(id, 0, col, "メモ");
    expect(wb.tableInfo(id).columns[0]!.type).toBe("text");
    wb.clearCells(id, { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 });
    wb.setCell(id, 0, col, "2026/12/06");
    expect(wb.tableInfo(id).columns[0]!.type).toBe("date");
  });

  it("型を選んだ列は、値から決め直さない", () => {
    const id = wb.createTable();
    const col = wb.tableInfo(id).columns[0]!.id;
    wb.changeType(id, col, "text");
    expect(wb.tableInfo(id).columns[0]!.autoType).toBe(false);
    wb.setCell(id, 0, col, "100");
    expect(wb.tableInfo(id).columns[0]!.type).toBe("text");
  });

  it("一番下の空の行・右端の空の列に入力すると、行や列が増える", () => {
    const id = wb.createTable();
    expect(wb.setCell(id, 1, null, "TRUE")).toEqual({
      col: 1,
      typeNotice: "「列2」を真偽値の列にしました（型は「列の設定」で変えられます）",
    });
    const info = wb.tableInfo(id);
    expect(info.rowCount).toBe(2);
    expect(info.columns.map((c) => `${c.name}:${c.type}`)).toEqual(["列1:text", "列2:boolean"]);
    expect(wb.table(id).readRows(0, 2)).toEqual([["", ""], ["", "TRUE"]]);
    // 1回の「元に戻す」で、行も列も戻る
    wb.undo();
    expect(wb.tableInfo(id).rowCount).toBe(1);
    expect(wb.tableInfo(id).columns).toHaveLength(1);
    wb.redo();
    expect(wb.table(id).readRows(1, 1)).toEqual([[""], ["TRUE"]]);
  });

  it("空の行・列に何も入れなければ、何も変えない", () => {
    const id = wb.createTable();
    const undo = wb.info().undoLabel;
    expect(wb.setCell(id, 1, null, "  ")).toEqual({ col: -1, typeNotice: null });
    expect(wb.tableInfo(id).rowCount).toBe(1);
    expect(wb.info().undoLabel).toBe(undo);
  });

  it("入力が型に合わなければ、足した行も残さない", () => {
    expect(() => wb.setCell("t1", 3, "c2", "高い")).toThrow("金額として読めません");
    expect(wb.tableInfo("t1").rowCount).toBe(3);
    expect(wb.info().undoLabel).toBeNull();
  });
});

describe("テーブルの移動", () => {
  it("並びを変え、元に戻す・やり直すができる。保存していない変更に数える", () => {
    const a = wb.createTable();
    const b = wb.createTable();
    wb.setCell(b, 0, null, "x");
    wb.markSaved();
    const ids = () => wb.info().tables.map((t) => t.id);
    expect(ids()).toEqual(["t1", a, b]);
    // 一番下のテーブルを一番上へ（to は移すテーブルを除いた位置）
    wb.moveTable(b, 0);
    expect(ids()).toEqual([b, "t1", a]);
    expect(wb.info().undoLabel).toBe("テーブルの移動");
    expect(wb.contentChanged()).toBe(true);
    // 一番上を一番下へ
    wb.moveTable(b, 2);
    expect(ids()).toEqual(["t1", a, b]);
    wb.undo();
    expect(ids()).toEqual([b, "t1", a]);
    wb.undo();
    expect(ids()).toEqual(["t1", a, b]);
    wb.redo();
    expect(ids()).toEqual([b, "t1", a]);
  });

  it("同じ位置なら何もしない。範囲の外は断る", () => {
    const a = wb.createTable();
    wb.moveTable("t1", 0);
    expect(wb.info().tables.map((t) => t.id)).toEqual(["t1", a]);
    expect(() => wb.moveTable("t1", 2)).toThrow("移す先の位置が正しくありません");
    expect(() => wb.moveTable("t1", -1)).toThrow();
  });
});

describe("テーブルのコピー", () => {
  it("値・型・選択肢・固定列を写し、元のすぐ下に置く。元に戻すと消える", () => {
    const other = wb.createTable();
    wb.setFrozen("t1", 1);
    wb.deleteRows("t1", 0, 1);
    const id = wb.duplicateTable("t1");
    expect(wb.info().tables.map((t) => t.name)).toEqual(["売上", "売上のコピー", "テーブル1"]);
    const copy = wb.tableInfo(id);
    expect(copy.columns).toEqual(wb.tableInfo("t1").columns);
    expect(copy.frozenColumns).toBe(1);
    // 消した行は写さない
    expect(wb.table(id).readRows(0, 10)).toEqual(wb.table("t1").readRows(0, 10));
    expect(wb.table(id).slotCount).toBe(2);
    expect(wb.info().undoLabel).toBe("テーブルのコピー");

    // コピーを書き換えても元は変わらない
    wb.setCell(id, 0, "c1", "メロン");
    expect(cells(wb)[0]).toEqual(["みかん", "ぶどう"]);
    expect(wb.tableInfo(wb.duplicateTable("t1")).name).toBe("売上のコピー (2)");

    wb.undo();
    wb.undo();
    wb.undo();
    expect(wb.info().tables.map((t) => t.id)).toEqual(["t1", other]);
  });
});

describe("今日の日付・今の日時を入れる", () => {
  const now = { date: "2026-12-06", datetime: "2026-12-06 14:30:05", datetimeMs: "2026-12-06 14:30:05.250" };

  it("型の決まっていない列は、入れた値で日付・日時の列になる。範囲のセルすべてに入れ、まとめて元に戻せる", () => {
    const wb = new Workbook(ctx);
    const tableId = wb.createTable();
    const rowsBefore = wb.table(tableId).rowCount;
    const r = wb.insertNow(tableId, { rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 2 }, "datetime", now);
    const t = wb.table(tableId);
    expect(t.columns.map((c) => c.meta.type)).toEqual(["datetime", "datetime"]);
    expect(t.readRows(0, t.rowCount)).toEqual([
      ["2026-12-06 14:30", "2026-12-06 14:30"],
      ["2026-12-06 14:30", "2026-12-06 14:30"],
    ]);
    expect(r.typeNotice).toContain("列1：日時、列2：日時");
    expect(wb.info().undoLabel).toBe("今の日時の入力");
    wb.undo();
    expect(wb.table(tableId).columns.length).toBe(1);
    expect(wb.table(tableId).rowCount).toBe(rowsBefore);
  });

  it("日付の列には日付だけ、日時の列には今日の日付なら 0:00 を入れる", () => {
    const wb = new Workbook(ctx);
    const tableId = wb.createTable();
    const id = wb.table(tableId).columns[0]!.meta.id;
    wb.setCell(tableId, 0, id, "2026-01-01");
    wb.insertNow(tableId, { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 }, "datetime", now);
    expect(wb.table(tableId).readRows(0, 1)).toEqual([["2026-12-06"]]);
    wb.setCell(tableId, 0, null, "2026-01-01 09:00");
    wb.insertNow(tableId, { rowStart: 0, rowEnd: 1, colStart: 1, colEnd: 2 }, "date", now);
    expect(wb.table(tableId).readRows(0, 1)).toEqual([["2026-12-06"], ["2026-12-06 00:00"]]);
  });

  it("ミリ秒まで見せる日時の列にはミリ秒まで、秒までの列には秒まで入れる", () => {
    const wb = new Workbook(ctx);
    const tableId = wb.createTable();
    const id = () => wb.table(tableId).columns[0]!.meta.id;
    wb.setCell(tableId, 0, id(), "2026-01-01 09:00:00.100");
    const format = { ...wb.table(tableId).columns[0]!.meta.format, datetimePattern: "yyyy-MM-dd HH:mm:ss.SSS" as const };
    wb.updateColumn(tableId, id(), { format });
    wb.insertNow(tableId, { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 }, "datetime", now);
    expect(wb.table(tableId).readRows(0, 1)).toEqual([["2026-12-06 14:30:05.250"]]);
    wb.updateColumn(tableId, id(), { format: { ...format, datetimePattern: "yyyy-MM-dd HH:mm:ss" } });
    wb.insertNow(tableId, { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 }, "datetime", now);
    wb.updateColumn(tableId, id(), { format });
    expect(wb.table(tableId).readRows(0, 1)).toEqual([["2026-12-06 14:30:05.000"]]);
  });

  it("ほかの型の列が範囲にあれば、何も入れずに理由を返す", () => {
    // 商品（テキスト）・金額（通貨）
    expect(() => wb.insertNow("t1", { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 }, "date", now)).toThrow(
      "「商品」はテキストの列なので、日付を入れられません。「列の設定」で型を日付にしてください",
    );
    expect(() => wb.insertNow("t1", { rowStart: 0, rowEnd: 1, colStart: 1, colEnd: 2 }, "datetime", now)).toThrow("「金額」は通貨の列なので、日時を入れられません");
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
    expect(wb.info().undoLabel).toBeNull();
  });

  it("一番下の空の行に入れると、行が増える", () => {
    const wb = new Workbook(ctx);
    const tableId = wb.createTable();
    const rows = wb.table(tableId).rowCount;
    wb.insertNow(tableId, { rowStart: rows, rowEnd: rows + 1, colStart: 0, colEnd: 1 }, "date", now);
    expect(wb.table(tableId).rowCount).toBe(rows + 1);
    expect(wb.table(tableId).columns[0]!.meta.type).toBe("date");
  });
});

describe("日時の列", () => {
  it("年だけ・時刻だけの表示でも、コピーと入力の始めは全部の値を ISO の形で出す", () => {
    const wb = new Workbook(ctx);
    const tableId = wb.createTable();
    const id = () => wb.table(tableId).columns[0]!.meta.id;
    wb.setCell(tableId, 0, id(), "2026-12-05 09:30:15");
    const format = wb.table(tableId).columns[0]!.meta.format;
    wb.updateColumn(tableId, id(), { format: { ...format, datetimePattern: "yyyy" } });
    expect(wb.table(tableId).readRows(0, 1)).toEqual([["2026"]]);
    expect(wb.copyCells(tableId, { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 })).toBe("2026-12-05 09:30:15");
    expect(wb.getEditText(tableId, 0, id())).toBe("2026-12-05 09:30:15");
    wb.updateColumn(tableId, id(), { format: { ...format, datetimePattern: "HH:mm" } });
    expect(wb.table(tableId).readRows(0, 1)).toEqual([["09:30"]]);
    expect(wb.copyCells(tableId, { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 })).toBe("2026-12-05 09:30:15");
  });

  it("新しい列に時刻付きの値を入れると日時の列になり、日付と日時は値のまま変換できる（日時→日付は時刻が消える数を先に知らせる）", () => {
    const wb = new Workbook(ctx);
    const tableId = wb.createTable();
    const col = () => wb.table(tableId).columns[0]!;
    wb.setCell(tableId, 0, col().meta.id, "2026/12/5 14:30");
    wb.setCell(tableId, 1, col().meta.id, "2026/12/6");
    expect(col().meta.type).toBe("datetime");
    expect(wb.table(tableId).readRows(0, 2)).toEqual([["2026-12-05 14:30", "2026-12-06 00:00"]]);

    expect(wb.previewTypeChange(tableId, col().meta.id, "date")).toEqual({ failures: 0, examples: [], timesDropped: 1, rounded: 0 });
    wb.changeType(tableId, col().meta.id, "date");
    expect(wb.table(tableId).readRows(0, 2)).toEqual([["2026-12-05", "2026-12-06"]]);
    wb.changeType(tableId, col().meta.id, "datetime");
    expect(wb.table(tableId).readRows(0, 2)).toEqual([["2026-12-05 00:00", "2026-12-06 00:00"]]);
    // 元に戻すと時刻も戻る
    wb.undo();
    wb.undo();
    expect(wb.table(tableId).readRows(0, 2)).toEqual([["2026-12-05 14:30", "2026-12-06 00:00"]]);

    // テキストにすると表示の文字列に、テキストから日時へは読み直す
    wb.changeType(tableId, col().meta.id, "text");
    expect(wb.table(tableId).readRows(0, 1)).toEqual([["2026-12-05 14:30"]]);
    wb.changeType(tableId, col().meta.id, "datetime");
    expect(wb.table(tableId).readRows(0, 1)).toEqual([["2026-12-05 14:30"]]);
  });

  it("並べ替えは日時の順", () => {
    const wb = new Workbook(ctx);
    const tableId = wb.createTable();
    const id = wb.table(tableId).columns[0]!.meta.id;
    ["2026/12/5 14:30", "2026/12/5 9:00", "2026/12/4 23:59"].forEach((v, r) => wb.setCell(tableId, r, id, v));
    const t = wb.table(tableId);
    const values = [0, 1, 2].map((r) => t.columns[0]!.data.get(t.slot(r)) as number);
    expect([...values].sort((a, b) => a - b)).toEqual([values[2], values[1], values[0]]);
  });
});

describe("保存していない変更と、空のテーブル・行・列", () => {
  /** 空のテーブル（1行1列）を足して、その id を返す */
  const blankTable = () => wb.createTable();

  it("空の行・列・テーブルを足すだけなら、中身は変わっていない。値を入れると変わり、元に戻すと変わっていないに戻る", () => {
    wb.markSaved();
    changes = 0;
    wb.addRows("t1", 1, 2);
    wb.addColumns("t1", 1, 1);
    const id = blankTable();
    expect(wb.contentChanged()).toBe(false);
    // 変更の知らせは出す（自動保存の予約などに使う）
    expect(changes).toBe(3);
    wb.setCell(id, 0, wb.table(id).columns[0]!.meta.id, "1");
    expect(wb.contentChanged()).toBe(true);
    wb.undo();
    expect(wb.contentChanged()).toBe(false);
    wb.redo();
    expect(wb.contentChanged()).toBe(true);
    wb.markSaved();
    expect(wb.contentChanged()).toBe(false);
  });

  it.each([HISTORY_LIMIT - 1, HISTORY_LIMIT, HISTORY_LIMIT + 1])("値を入れてから空の行を%i回足しても、変わったまま。保存したあとなら、変わっていないまま", (times) => {
    const addBlankRows = () => {
      for (let i = 0; i < times; i++) wb.addRows("t1", wb.table("t1").rowCount, 1);
    };
    wb.markSaved();
    wb.setCell("t1", 0, "c2", "42");
    addBlankRows();
    expect(cells(wb)[1]![0]).toBe("¥42");
    expect(wb.contentChanged()).toBe(true);
    wb.markSaved();
    addBlankRows();
    expect(wb.contentChanged()).toBe(false);
    wb.setCell("t1", 0, "c2", "43");
    expect(wb.contentChanged()).toBe(true);
    wb.undo();
    expect(wb.contentChanged()).toBe(false);
  });

  it.each([HISTORY_LIMIT - 1, HISTORY_LIMIT, HISTORY_LIMIT + 1])("%i回編集してから戻せるだけ戻すと、最初の値に戻れたときだけ変わっていないになる", (times) => {
    wb.markSaved();
    for (let i = 1; i <= times; i++) wb.setCell("t1", 0, "c2", String(1000 + i));
    while (wb.undo());
    const back = times <= HISTORY_LIMIT;
    expect(cells(wb)[1]![0]).toBe(back ? "¥100" : "¥1,001");
    expect(wb.contentChanged()).toBe(!back);
    // やり直して、戻して、別の値を入れても、変わったまま
    wb.redo();
    expect(wb.contentChanged()).toBe(true);
    wb.undo();
    wb.setCell("t1", 0, "c2", "7");
    expect(wb.contentChanged()).toBe(true);
  });

  it("空の行・列・テーブルを消すのは中身を変えない。値のある行・列・テーブルを消すと変わる", () => {
    wb.addRows("t1", 0, 1);
    wb.addColumns("t1", 0, 1);
    const id = blankTable();
    wb.markSaved();
    wb.deleteRows("t1", 0, 1);
    wb.deleteColumns("t1", [wb.table("t1").columns[0]!.meta.id]);
    wb.deleteTable(id);
    expect(wb.contentChanged()).toBe(false);
    wb.deleteRows("t1", 0, 1);
    expect(wb.contentChanged()).toBe(true);
    wb.undo();
    expect(wb.contentChanged()).toBe(false);
    wb.deleteColumns("t1", ["c1"]);
    expect(wb.contentChanged()).toBe(true);
    wb.undo();
    wb.deleteTable("t1");
    expect(wb.contentChanged()).toBe(true);
  });

  it("空の列：値がなく、名前・型が作ったときのまま。名前を変えた・型を選んだ・選択肢を作った列は空ではない", () => {
    const table = wb.table("t1");
    const [a, b, c, d] = wb.addColumns("t1", 3, 4);
    wb.updateColumn("t1", b!, { name: "備考" });
    wb.changeType("t1", c!, "number");
    wb.updateColumn("t1", d!, { options: [{ id: 1, label: "済", color: "green" }] });
    const blank = (id: string) => wb.isBlankColumn(table, table.columns[table.columnIndex(id)]!);
    expect([a, b, c, d].map((id) => blank(id!))).toEqual([true, false, false, false]);
    // 値を入れて消すと、型は値で決まったままだが、利用者が選んでいないので空に戻る
    wb.setCell("t1", 0, a!, "100");
    expect(blank(a!)).toBe(false);
    wb.clearCells("t1", { rowStart: 0, rowEnd: 1, colStart: 3, colEnd: 4 });
    expect(blank(a!)).toBe(true);
  });

  it("値の入っている最後の行・列までを info で返す。それより下・右の空の行・列は消せないものとして画面が使う", () => {
    const info = () => wb.tableInfo("t1");
    expect([info().dataRows, info().dataColumns]).toEqual([3, 3]);
    // 下に空の行、右に空の列を足しても、値の入っている最後は変わらない
    wb.addRows("t1", 3, 2);
    const [blank] = wb.addColumns("t1", 3, 1);
    expect([info().rowCount, info().dataRows, info().columns.length, info().dataColumns]).toEqual([5, 3, 4, 3]);
    // あいだの空の行・列は数に入る（消すと詰まって見た目が変わるので、消せる）
    wb.addRows("t1", 1, 1);
    wb.addColumns("t1", 0, 1);
    expect([info().dataRows, info().dataColumns]).toEqual([4, 4]);
    // 一番下の空の行に値を入れると、そこまでになる。右の空の列は名前を変えるだけで空でなくなる
    wb.setCell("t1", 5, "c1", "もも");
    wb.updateColumn("t1", blank!, { name: "備考" });
    expect([info().dataRows, info().dataColumns]).toEqual([6, 5]);
    // 作ったばかりのテーブル（空の1行1列）には、消せる行も列もない
    const id = wb.createTable();
    expect([wb.tableInfo(id).rowCount, wb.tableInfo(id).dataRows, wb.tableInfo(id).dataColumns]).toEqual([1, 0, 0]);
  });

  it("空のテーブル：名前が作ったときのままで、列がすべて空。ブックのすべてが空かを info で返す", () => {
    const fresh = new Workbook(ctx);
    const id = fresh.createTable(false);
    expect(fresh.isBlank()).toBe(true);
    expect(fresh.info().blank).toBe(true);
    fresh.renameTable(id, "顧客");
    expect(fresh.isBlank()).toBe(false);
    expect(fresh.info().blank).toBe(false);
    // 空のブックからは何も消さない（保存しないので）
    fresh.undo();
    expect(fresh.findBlanks()).toEqual({ tables: [], inTables: [] });
    expect(wb.info().blank).toBe(false);
  });

  it("空のテーブルのコピーも空。コピーするだけなら中身は変わらない。値のあるテーブルのコピーは空ではない", () => {
    const id = blankTable();
    wb.markSaved();
    const copy = wb.duplicateTable(id);
    const copy2 = wb.duplicateTable(id);
    const copyOfCopy = wb.duplicateTable(copy);
    expect([copy, copy2, copyOfCopy].map((t) => wb.table(t).name)).toEqual(["テーブル1のコピー", "テーブル1のコピー (2)", "テーブル1のコピーのコピー"]);
    expect([copy, copy2, copyOfCopy].map((t) => wb.isBlankTable(wb.table(t)))).toEqual([true, true, true]);
    expect(wb.contentChanged()).toBe(false);
    expect(wb.findBlanks().tables.map((t) => t.id).sort()).toEqual([id, copy, copy2, copyOfCopy].sort());
    const salesCopy = wb.duplicateTable("t1");
    expect(wb.isBlankTable(wb.table(salesCopy))).toBe(false);
    expect(wb.contentChanged()).toBe(true);
  });

  it("残すテーブルの列がすべて空なら、左端の1列は残す。行はすべて消してよい", () => {
    const id = blankTable();
    wb.renameTable(id, "顧客");
    wb.addColumns(id, 1, 2);
    const blanks = wb.findBlanks();
    expect(blanks.tables).toEqual([]);
    expect(blanks.inTables.map((b) => [b.table.id, b.rows, b.columns.map((c) => c.meta.name)])).toEqual([[id, [0], ["列2", "列3"]]]);
    const kept = wb.tablesWithoutBlanks().find((t) => t.id === id)!;
    expect(kept.columns.map((c) => c.meta.name)).toEqual(["列1"]);
    expect(kept.rowCount).toBe(0);
  });

  it("書き出し用に、空のテーブル・行・列を除いたテーブルを作る。ブックは変えない", () => {
    blankTable();
    wb.addRows("t1", 1, 1);
    wb.addColumns("t1", 1, 1);
    wb.setFrozen("t1", 3);
    const [table] = wb.tablesWithoutBlanks();
    expect(wb.tablesWithoutBlanks()).toHaveLength(1);
    expect(table!.columns.map((c) => c.meta.name)).toEqual(["商品", "金額", "状態"]);
    expect(table!.frozenColumns).toBe(2);
    expect(table!.readRows(0, table!.rowCount)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
    expect(wb.tables).toHaveLength(2);
    expect(wb.table("t1").rowCount).toBe(4);
    expect(wb.table("t1").columns).toHaveLength(4);
  });
});

describe("最後の行まで続きを入れる", () => {
  /** 金額（通貨）の列に 1〜6 行目を用意する（1行目 100、2行目 200、ほかは空） */
  const sixRows = () => {
    wb.addRows("t1", 3, 3);
    wb.history.clear();
  };
  const amounts = () => wb.table("t1").readRows(0, wb.table("t1").rowCount)[1];

  it("選んだ値の続きを最後の行まで入れ、1回の「元に戻す」で戻る", () => {
    sixRows();
    expect(wb.fillDown("t1", { rowStart: 0, rowEnd: 2, colStart: 1, colEnd: 2 }, false)).toEqual({ filled: 4, overwrite: 0 });
    expect(amounts()).toEqual(["¥100", "¥200", "¥300", "¥400", "¥500", "¥600"]);
    expect(wb.info().undoLabel).toBe("続きを入れる");
    wb.undo();
    expect(amounts()).toEqual(["¥100", "¥200", "", "", "", ""]);
  });

  it("下に値のあるセルがあれば、何も変えずにその数を返す。overwrite なら上書きする", () => {
    sixRows();
    wb.setCell("t1", 4, "c2", "999");
    wb.history.clear();
    expect(wb.fillDown("t1", { rowStart: 0, rowEnd: 1, colStart: 1, colEnd: 2 }, false)).toEqual({ filled: 0, overwrite: 2 });
    expect(amounts()).toEqual(["¥100", "¥200", "", "", "¥999", ""]);
    expect(wb.info().undoLabel).toBeNull();
    wb.fillDown("t1", { rowStart: 0, rowEnd: 1, colStart: 1, colEnd: 2 }, true);
    expect(amounts()).toEqual(["¥100", "¥100", "¥100", "¥100", "¥100", "¥100"]);
  });

  it("いくつかの列を選べば、列ごとに続きを入れる（選択肢はくり返す）", () => {
    sixRows();
    wb.fillDown("t1", { rowStart: 0, rowEnd: 2, colStart: 1, colEnd: 3 }, true);
    const rows = wb.table("t1").readRows(0, 6);
    expect(rows[1]).toEqual(["¥100", "¥200", "¥300", "¥400", "¥500", "¥600"]);
    expect(rows[2]).toEqual(["未着手", "完了", "未着手", "完了", "未着手", "完了"]);
  });

  it("下に行がない・値がない・計算列・範囲を超えるときは、理由を出して何も変えない", () => {
    expect(() => wb.fillDown("t1", { rowStart: 2, rowEnd: 3, colStart: 0, colEnd: 1 }, false)).toThrow("下に行がない");
    expect(() => wb.fillDown("t1", { rowStart: 2, rowEnd: 3, colStart: 1, colEnd: 2 }, false)).toThrow(EditError);
    sixRows();
    expect(() => wb.fillDown("t1", { rowStart: 3, rowEnd: 4, colStart: 1, colEnd: 2 }, false)).toThrow("値がない");
    wb.setCell("t1", 0, "c1", "品2");
    wb.setCell("t1", 1, "c1", "品1");
    wb.history.clear();
    expect(() => wb.fillDown("t1", { rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 1 }, true)).toThrow("0より小さく");
    expect(wb.table("t1").readRows(0, 6)[0]).toEqual(["品2", "品1", "ぶどう", "", "", ""]);
    expect(wb.info().undoLabel).toBeNull();
    wb.setFormula("t1", "c1", '"x"');
    expect(() => wb.fillDown("t1", { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 }, true)).toThrow("数式で計算している列");
  });

  it("絞り込み中は、見えている行だけに入れる", () => {
    sixRows();
    const t = wb.table("t1");
    // 1・3・5 行目だけを見せる
    t.setFilter([{ columnId: "c1", condition: { kind: "notEmpty" } }], new Uint8Array([1, 0, 1, 0, 1, 0]));
    wb.setCell("t1", 0, "c3", "完了");
    wb.fillDown("t1", { rowStart: 0, rowEnd: 1, colStart: 2, colEnd: 3 }, true);
    t.setFilter([], null);
    expect(t.readRows(0, 6)[2]).toEqual(["完了", "完了", "完了", "", "完了", ""]);
  });
});

describe("読み取り専用のテーブル", () => {
  it("値・行・列を変える操作を止め、理由と解除の仕方を返す", () => {
    wb.setReadOnly("t1", true);
    expect(wb.info().tables[0]!.readOnly).toBe(true);
    const message = "「売上」は読み取り専用なので変更できません。サイドバーでテーブルを右クリックし、「読み取り専用を解除」を押すと解除できます";
    expect(() => wb.setCell("t1", 0, "c2", "1")).toThrow(message);
    expect(() => wb.pasteCells("t1", 0, 0, [["x"]])).toThrow(message);
    expect(() => wb.clearCells("t1", { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 })).toThrow(message);
    expect(() => wb.fillDown("t1", { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 }, true)).toThrow(message);
    expect(() => wb.addRows("t1", 0, 1)).toThrow(message);
    expect(() => wb.deleteRows("t1", 0, 1)).toThrow(message);
    expect(() => wb.sortRows("t1", [{ columnId: "c2", direction: "asc" }])).toThrow(message);
    expect(() => wb.addColumns("t1", 0, 1)).toThrow(message);
    expect(() => wb.deleteColumns("t1", ["c1"])).toThrow(message);
    expect(() => wb.moveColumns("t1", 0, 1, 2)).toThrow(message);
    expect(() => wb.updateColumn("t1", "c1", { name: "品名" })).toThrow(message);
    expect(() => wb.changeType("t1", "c2", "number")).toThrow(message);
    expect(() => wb.setFormula("t1", "c2", "1")).toThrow(message);
    expect(() => wb.applyReplacements("t1", [{ col: 0, row: 0, text: "x" }], "置換")).toThrow(message);
    expect(() => wb.renameTable("t1", "売上2")).toThrow(message);
    expect(wb.table("t1").name).toBe("売上");
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
    expect(wb.info().undoLabel).toBeNull();
  });

  it("見た目の設定（幅・グループ化・集計・縞）とテーブルの移動・削除はできる", () => {
    wb.setReadOnly("t1", true);
    wb.updateColumn("t1", "c1", { width: 200, hideRepeats: true });
    wb.updateColumn("t1", "c2", { summary: "sum" });
    wb.setStripes("t1", { rows: true });
    expect(wb.info().undoLabel).toBe("集計の変更");
    wb.undo();
    wb.deleteTable("t1");
    expect(wb.tables).toHaveLength(0);
    wb.undo();
    expect(wb.table("t1").readOnly).toBe(true);
  });

  it("読み取り専用にする前のテーブルの名前の変更も、元に戻すことを止める", () => {
    wb.renameTable("t1", "売上2");
    wb.setReadOnly("t1", true);
    expect(() => wb.undo()).toThrow("「売上2」は読み取り専用なので、「テーブル名の変更」を元に戻せません。サイドバーでテーブルを右クリックし、「読み取り専用を解除」を押すと解除できます");
    expect(wb.table("t1").name).toBe("売上2");
    wb.setReadOnly("t1", false);
    wb.undo();
    expect(wb.table("t1").name).toBe("売上");
  });

  it("読み取り専用にする前の変更は、元に戻す・やり直すことも止める。解除すれば戻せる", () => {
    wb.setCell("t1", 0, "c2", "1");
    wb.setReadOnly("t1", true);
    expect(() => wb.undo()).toThrow("「売上」は読み取り専用なので、「セルの編集」を元に戻せません。サイドバーでテーブルを右クリックし、「読み取り専用を解除」を押すと解除できます");
    expect(cells(wb)[1]![0]).toBe("¥1");
    wb.setReadOnly("t1", false);
    wb.undo();
    wb.setReadOnly("t1", true);
    expect(() => wb.redo()).toThrow("やり直せません");
    expect(cells(wb)[1]![0]).toBe("¥100");
  });

  it("切り替えは元に戻す記録に残さず、保存していない変更にする（戻せば保存済み）", () => {
    wb.markSaved();
    wb.setReadOnly("t1", true);
    expect(wb.contentChanged()).toBe(true);
    expect(wb.info().undoLabel).toBeNull();
    wb.setReadOnly("t1", false);
    expect(wb.contentChanged()).toBe(false);
  });

  it("テーブルのコピーは読み取り専用にしない", () => {
    wb.setReadOnly("t1", true);
    const id = wb.duplicateTable("t1");
    expect(wb.table(id).readOnly).toBe(false);
  });
});

describe("URL のデコード", () => {
  const texts = () => wb.table("t1").readRows(0, wb.table("t1").rowCount)[0];

  it("範囲の中の Web のアドレスだけを戻し、1回の「元に戻す」で戻る。読めないものは数える", () => {
    wb.setCell("t1", 0, "c1", "https://ja.wikipedia.org/wiki/%E6%9D%B1");
    wb.setCell("t1", 1, "c1", "https://example.com/%82%A0");
    wb.setCell("t1", 2, "c1", "%E6%9D%B1");
    wb.history.clear();
    const all = { rowStart: 0, rowEnd: 3, colStart: 0, colEnd: 3 };
    expect(wb.decodeUrls("t1", all)).toEqual({ decoded: 1, failed: 1, firstFailed: "2行目の「商品」" });
    expect(texts()).toEqual(["https://ja.wikipedia.org/wiki/東", "https://example.com/%82%A0", "%E6%9D%B1"]);
    expect(wb.info().undoLabel).toBe("デコード");
    wb.undo();
    expect(texts()![0]).toBe("https://ja.wikipedia.org/wiki/%E6%9D%B1");
  });

  it("戻すものがなければ、元に戻す記録に残さない。読み取り専用なら止める", () => {
    expect(wb.decodeUrls("t1", { rowStart: 0, rowEnd: 3, colStart: 0, colEnd: 3 })).toEqual({ decoded: 0, failed: 0, firstFailed: null });
    expect(wb.info().undoLabel).toBeNull();
    wb.setReadOnly("t1", true);
    expect(() => wb.decodeUrls("t1", { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 })).toThrow("読み取り専用");
  });
});

describe("重複を削除", () => {
  /** 支店（文字）・金額（数値）の2列。2行目と4行目は1行目と同じ */
  function branches(): Table {
    const t = new Table("d1", "支店");
    const specs: [ColumnMeta, (number | string | null)[]][] = [
      [meta("c1", "支店", "text"), ["東京", "東京", "大阪", "東京", "大阪"]],
      [meta("c2", "金額", "number"), [100, 100, 300, 100, 400]],
    ];
    for (const [m, values] of specs) {
      const data = createColumn(m.type);
      values.forEach((v) => data.push(v));
      t.columns.push({ meta: m, data });
    }
    t.nextColumnId = 3;
    t.resetOrder(5);
    return t;
  }
  const rows = () => {
    const t = wb.table("d1");
    return t.readRows(0, t.rowCount)[0]!.map((_, r) => t.readRows(0, t.rowCount).map((c) => c[r]));
  };

  beforeEach(() => {
    wb.addTable(branches());
    wb.history.clear();
  });

  it("消す前に数え、上の行を残して消す。元に戻すと元の位置に戻る", () => {
    expect(wb.countDuplicates("d1", ["c1", "c2"])).toEqual({ duplicates: 2, remaining: 3 });
    expect(wb.countDuplicates("d1", ["c1"])).toEqual({ duplicates: 3, remaining: 2 });
    expect(wb.removeDuplicates("d1", ["c1", "c2"])).toBe(2);
    expect(rows()).toEqual([["東京", "100"], ["大阪", "300"], ["大阪", "400"]]);
    expect(wb.info().undoLabel).toBe("重複した2行の削除");
    wb.undo();
    expect(rows()).toEqual([["東京", "100"], ["東京", "100"], ["大阪", "300"], ["東京", "100"], ["大阪", "400"]]);
    wb.redo();
    expect(wb.table("d1").rowCount).toBe(3);
    // 重複がなければ何もしない（元に戻すにも積まない）
    expect(wb.removeDuplicates("d1", ["c1", "c2"])).toBe(0);
    expect(wb.info().undoLabel).toBe("重複した2行の削除");
  });

  it("比べる列がなければ理由を返す。計算列は比べられない。読み取り専用なら止める", () => {
    expect(() => wb.countDuplicates("d1", [])).toThrow("比べる列を選んでください");
    wb.setFormula("d1", "c2", "1");
    expect(() => wb.removeDuplicates("d1", ["c1", "c2"])).toThrow("「金額」は計算列なので比べられません");
    wb.setReadOnly("d1", true);
    expect(() => wb.removeDuplicates("d1", ["c1"])).toThrow(EditError);
  });
});
