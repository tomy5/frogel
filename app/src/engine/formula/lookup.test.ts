import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta, type ColumnType } from "../../shared/schema";
import { createColumn } from "../store/column";
import { Table } from "../store/table";
import { EditError, Workbook } from "../workbook";
import { columnRefText, parse, referencedColumns, renameColumnInFormula, renameTableInFormula, tableRefText } from "./parse";

// ほかのテーブルの値を引く LOOKUP・EXISTS と、テーブル名を付けて書く列（商品[単価]）

const ctx = () => ({ currentYear: 2026 });

function meta(id: string, name: string, type: ColumnType): ColumnMeta {
  return { id, name, type, format: { ...DEFAULT_FORMAT }, options: [], width: 120 };
}

function table(id: string, name: string, columns: [ColumnMeta, (number | string | null)[]][]): Table {
  const t = new Table(id, name);
  for (const [m, values] of columns) {
    const data = createColumn(m.type);
    values.forEach((v) => data.push(v));
    t.columns.push({ meta: m, data });
  }
  t.nextColumnId = columns.length + 1;
  t.resetOrder(columns[0]![1].length);
  return t;
}

/** 注文（商品コード・数量・計）と、商品（コード・単価・名前） */
function book(): Workbook {
  const wb = new Workbook(ctx);
  wb.addTable(
    table("t1", "注文", [
      [meta("c1", "商品コード", "text"), ["A-1", "B-2", "Z-9", null]],
      [meta("c2", "数量", "number"), [3, 1, 2, 5]],
      [meta("c3", "計", "text"), [null, null, null, null]],
    ]),
  );
  wb.addTable(
    table("t2", "商品", [
      [meta("c1", "コード", "text"), ["A-1", "B-2", "C-3"]],
      [meta("c2", "単価", "currency"), [100, 250, 400]],
      [meta("c3", "名前", "text"), ["りんご", "みかん", "ぶどう"]],
    ]),
  );
  wb.history.clear();
  return wb;
}

let wb: Workbook;
const cols = (tableId: string) => wb.table(tableId).columns;
const shown = (tableId: string, name: string) => {
  const t = wb.table(tableId);
  return t.readRows(0, t.rowCount)[t.columns.findIndex((c) => c.meta.name === name)]!;
};
const errorsOf = (tableId: string, name: string) => {
  const t = wb.table(tableId);
  const col = t.columns.findIndex((c) => c.meta.name === name);
  return t.errorMessages(0, t.rowCount)?.find((e) => e.col === col)?.messages;
};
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
  wb = book();
});

describe("書き方（テーブル名を付けた列）", () => {
  it("テーブル名[列名] と、' で囲んだテーブル名を読む", () => {
    expect(parse("商品[単価]")).toMatchObject({ k: "col", table: "商品", name: "単価" });
    expect(parse("'売上 2026'[金額]")).toMatchObject({ k: "col", table: "売上 2026", name: "金額" });
    expect(parse("'it''s'[x]")).toMatchObject({ k: "col", table: "it's", name: "x" });
    expect(parse("Sales[Amount]")).toMatchObject({ k: "col", table: "Sales", name: "Amount" });
    expect(parse("[単価]")).toEqual({ k: "col", name: "単価", at: 0, end: 4 });
  });

  it("[ の続かない ' や言葉は、理由を出す", () => {
    expect(() => parse("'abc'")).toThrow("文字は ' ではなく \" で囲んでください");
    expect(() => parse("'abc")).toThrow("文字は ' ではなく \" で囲んでください");
    expect(() => parse("商品 * 2")).toThrow("「商品」が何か分かりません");
  });

  it("テーブル名は、空白や記号があるときだけ ' で囲んで書く", () => {
    expect(tableRefText("商品")).toBe("商品");
    expect(tableRefText("Sales_2026")).toBe("Sales_2026");
    expect(tableRefText("売上 2026")).toBe("'売上 2026'");
    expect(tableRefText("2026売上")).toBe("'2026売上'");
    expect(tableRefText("it's")).toBe("'it''s'");
    expect(tableRefText("売上(東)")).toBe("'売上(東)'");
    expect(columnRefText("商品", "単]価")).toBe("商品[単]]価]");
  });

  it("参照している列を、テーブル名と一緒に拾う", () => {
    expect(referencedColumns("LOOKUP([商品コード], 商品[コード], 商品[単価]) * [数量]")).toEqual([
      { table: undefined, name: "商品コード" },
      { table: "商品", name: "コード" },
      { table: "商品", name: "単価" },
      { table: undefined, name: "数量" },
    ]);
  });

  it("名前を変えると、そのテーブルの列だけを書き換える", () => {
    const f = "LOOKUP([コード], 商品[コード], 商品[単価]) + [単価]";
    // ほかのテーブルの数式：テーブル名を付けたものだけ
    expect(renameColumnInFormula(f, "コード", "品番", { name: "商品", own: false })).toBe("LOOKUP([コード], 商品[品番], 商品[単価]) + [単価]");
    // そのテーブル自身の数式：[列名] も
    expect(renameColumnInFormula(f, "単価", "価格", { name: "商品", own: true })).toBe("LOOKUP([コード], 商品[コード], 商品[価格]) + [価格]");
    expect(renameTableInFormula(f, "商品", "品目 一覧")).toBe("LOOKUP([コード], '品目 一覧'[コード], '品目 一覧'[単価]) + [単価]");
    expect(renameTableInFormula(f, "ほか", "x")).toBe(f);
  });
});

describe("LOOKUP", () => {
  it("ほかのテーブルから値を引く。型は返す列の型", () => {
    wb.setFormula("t1", "c3", "LOOKUP([商品コード], 商品[コード], 商品[単価])");
    expect(cols("t1")[2]!.meta.type).toBe("currency");
    expect(shown("t1", "計")).toEqual(["¥100", "¥250", "", ""]);
    expect(errorsOf("t1", "計")).toEqual([null, null, "「商品」の「コード」に「Z-9」がありません", "[商品コード] が空のため計算できません"]);
  });

  it("4つ目の値は、見つからないときに使う", () => {
    wb.setFormula("t1", "c3", "LOOKUP([商品コード], 商品[コード], 商品[単価], 0) * [数量]");
    expect(shown("t1", "計")).toEqual(["¥300", "¥250", "¥0", ""]);
  });

  it("探す列に同じ値が2行以上あれば、1行に決まらないので計算できない（見つからないときの値も使わない）", () => {
    wb.pasteCells("t2", 2, 0, [["A-1"]]);
    wb.setFormula("t1", "c3", "LOOKUP([商品コード], 商品[コード], 商品[名前], \"なし\")");
    expect(shown("t1", "計")).toEqual(["", "みかん", "なし", ""]);
    expect(errorsOf("t1", "計")?.[0]).toBe("「商品」の「コード」に「A-1」が2行あるため、1行に決まりません");
  });

  it("引いた先のテーブルを変えると、計算し直す", () => {
    wb.setFormula("t1", "c3", "LOOKUP([商品コード], 商品[コード], 商品[単価])");
    wb.pasteCells("t2", 0, 1, [["120"]]);
    expect(shown("t1", "計")[0]).toBe("¥120");
    wb.undo();
    expect(shown("t1", "計")[0]).toBe("¥100");
  });

  it("値から行への表を取っておいても、引いた先の行を消す・足す・並べ替える・元に戻すと計算し直す", () => {
    wb.setFormula("t1", "c3", "LOOKUP([商品コード], 商品[コード], 商品[名前], \"なし\")");
    expect(shown("t1", "計").slice(0, 3)).toEqual(["りんご", "みかん", "なし"]);
    // 関わりのない列を変えても、結果は同じ（取っておいた表を使う）
    wb.pasteCells("t2", 0, 1, [["120"]]);
    expect(shown("t1", "計").slice(0, 3)).toEqual(["りんご", "みかん", "なし"]);
    wb.deleteRows("t2", 0, 1);
    expect(shown("t1", "計").slice(0, 3)).toEqual(["なし", "みかん", "なし"]);
    wb.undo();
    expect(shown("t1", "計").slice(0, 3)).toEqual(["りんご", "みかん", "なし"]);
    wb.sortRows("t2", [{ columnId: "c1", direction: "desc" }]);
    expect(shown("t1", "計").slice(0, 3)).toEqual(["りんご", "みかん", "なし"]);
    wb.pasteCells("t2", 3, 0, [["Z-9", "1", "すいか"]]);
    expect(shown("t1", "計").slice(0, 3)).toEqual(["りんご", "みかん", "すいか"]);
    // 同じ値の行ができたら、1行に決まらない
    wb.pasteCells("t2", 4, 0, [["A-1", "1", "もも"]]);
    expect(errorsOf("t1", "計")?.[0]).toContain("2");
    wb.undo();
    wb.undo();
    expect(shown("t1", "計").slice(0, 3)).toEqual(["りんご", "みかん", "なし"]);
  });

  it("選択肢の列から引くとき、選択肢の名前を変えると計算し直す", () => {
    wb.changeType("t2", "c1", "choice");
    wb.setFormula("t1", "c3", "LOOKUP([商品コード], 商品[コード], 商品[名前], \"なし\")");
    expect(shown("t1", "計")[0]).toBe("りんご");
    const options = cols("t2")[0]!.meta.options.map((o) => (o.label === "A-1" ? { ...o, label: "A-100" } : o));
    wb.updateColumn("t2", "c1", { options });
    expect(shown("t1", "計")[0]).toBe("なし");
    wb.undo();
    expect(shown("t1", "計")[0]).toBe("りんご");
  });

  it("引いた先の計算列を、先に計算する（テーブルの並びにかかわらず）", () => {
    wb.addColumns("t2", 3, 1);
    wb.setFormula("t2", cols("t2")[3]!.meta.id, "[単価] * 2");
    wb.setFormula("t1", "c3", "LOOKUP([商品コード], 商品[コード], 商品[" + cols("t2")[3]!.meta.name + "])");
    expect(shown("t1", "計").slice(0, 2)).toEqual(["¥200", "¥500"]);
    wb.pasteCells("t2", 0, 1, [["1000"]]);
    expect(shown("t1", "計")[0]).toBe("¥2,000");
  });

  it("絞り込みにかかわらず、すべての行から探す", () => {
    wb.table("t2").setFilter([{ columnId: "c1", condition: { kind: "notEmpty" } }], new Uint8Array([0, 1, 1]));
    wb.setFormula("t1", "c3", "LOOKUP([商品コード], 商品[コード], 商品[名前])");
    expect(shown("t1", "計").slice(0, 2)).toEqual(["りんご", "みかん"]);
  });

  it("型が違う値では探せない（テキストの \"001\" と数の 1 は別）", () => {
    expect(editError(() => wb.setFormula("t1", "c3", "LOOKUP([数量], 商品[コード], 商品[単価])"))).toBe(
      "「商品」の「コード」はテキスト、探す値は数値なので、比べられません（\"001\" と 1 のように、型が違う値は等しくなりません）",
    );
  });

  it("書き方の誤りは理由を出す", () => {
    expect(editError(() => wb.setFormula("t1", "c3", "LOOKUP([商品コード], [商品コード], 商品[単価])"))).toContain("LOOKUP の2つ目には、テーブル名[列名] の形で列を書いてください");
    expect(editError(() => wb.setFormula("t1", "c3", "LOOKUP([商品コード], 品目[コード], 品目[単価])"))).toBe("「品目」というテーブルはありません");
    expect(editError(() => wb.setFormula("t1", "c3", "LOOKUP([商品コード], 商品[品番], 商品[単価])"))).toBe("「商品」に「品番」という列はありません");
    expect(editError(() => wb.setFormula("t1", "c3", "LOOKUP([商品コード], 商品[コード])"))).toContain("LOOKUP の引数は3〜4つです");
    expect(editError(() => wb.setFormula("t1", "c3", "LOOKUP([商品コード], 商品[コード], 注文[数量])"))).toContain("同じテーブルの列にしてください");
    expect(editError(() => wb.setFormula("t1", "c3", "LOOKUP([商品コード], 商品[コード], 商品[単価], \"なし\")"))).toBe(
      "LOOKUP の返す列（通貨（¥））と、見つからないときの値（テキスト）の型がそろっていません",
    );
    expect(editError(() => wb.setFormula("t1", "c3", "商品[単価] * 2"))).toContain("ほかのテーブルの列（商品[単価]）は、LOOKUP・EXISTS の中でだけ使えます");
  });

  it("VLOOKUP などを書いたら、LOOKUP を案内する", () => {
    expect(editError(() => wb.setFormula("t1", "c3", "VLOOKUP([商品コード], 1, 2)"))).toContain("VLOOKUP ではなく LOOKUP(探す値, テーブル[探す列], テーブル[返す列])");
    expect(editError(() => wb.setFormula("t1", "c3", "XLOOKUP([商品コード], 1, 2)"))).toContain("XLOOKUP ではなく LOOKUP");
  });

  it("テーブル名に空白があれば ' で囲んで書く", () => {
    wb.renameTable("t2", "商品 一覧");
    wb.setFormula("t1", "c3", "LOOKUP([商品コード], '商品 一覧'[コード], '商品 一覧'[名前])");
    expect(shown("t1", "計").slice(0, 2)).toEqual(["りんご", "みかん"]);
  });

  it("集計の中でも使える", () => {
    wb.setSummaryFormula("t1", "c2", "SUM(LOOKUP([商品コード], 商品[コード], 商品[単価], 0) * [数量])");
    expect(wb.info().tables[0]!.summary["c2"]).toEqual({ text: "¥550" });
    // 引いた先の値を変えると、集計も変わる
    wb.pasteCells("t2", 0, 1, [["200"]]);
    expect(wb.info().tables[0]!.summary["c2"]).toEqual({ text: "¥850" });
  });
});

describe("EXISTS", () => {
  it("探す列に値があれば TRUE。空なら FALSE", () => {
    wb.setFormula("t1", "c3", "EXISTS([商品コード], 商品[コード])");
    expect(cols("t1")[2]!.meta.type).toBe("boolean");
    expect(shown("t1", "計")).toEqual(["TRUE", "TRUE", "FALSE", "FALSE"]);
    expect(errorsOf("t1", "計")).toBeUndefined();
  });

  it("同じ値が2行あっても TRUE", () => {
    wb.pasteCells("t2", 2, 0, [["A-1"]]);
    wb.setFormula("t1", "c3", "NOT EXISTS([商品コード], 商品[コード])");
    expect(shown("t1", "計")).toEqual(["FALSE", "FALSE", "TRUE", "TRUE"]);
  });
});

describe("テーブルをまたぐ参照と、名前の変更・削除", () => {
  it("テーブルをまたいで循環するなら、数式を付けない", () => {
    wb.setFormula("t1", "c3", "LOOKUP([商品コード], 商品[コード], 商品[名前], \"\")");
    expect(editError(() => wb.setFormula("t2", "c3", "LOOKUP([コード], 注文[商品コード], 注文[計])"))).toBe(
      "注文[計] はこの列を使って計算しているので、ここでは使えません（循環参照になります）",
    );
  });

  it("テーブルの名前を変えると、使っている数式も書き換わる。元に戻すと戻る", () => {
    wb.setFormula("t1", "c3", "LOOKUP([商品コード], 商品[コード], 商品[単価])");
    wb.renameTable("t2", "品目");
    expect(cols("t1")[2]!.meta.formula).toBe("LOOKUP([商品コード], 品目[コード], 品目[単価])");
    expect(shown("t1", "計")[0]).toBe("¥100");
    wb.undo();
    expect(cols("t1")[2]!.meta.formula).toBe("LOOKUP([商品コード], 商品[コード], 商品[単価])");
    wb.redo();
    expect(cols("t1")[2]!.meta.formula).toBe("LOOKUP([商品コード], 品目[コード], 品目[単価])");
  });

  it("列の名前を変えると、ほかのテーブルの数式も書き換わる（同じ名前の列でも、別のテーブルの [列名] はそのまま）", () => {
    wb.setFormula("t1", "c3", "LOOKUP([商品コード], 商品[コード], 商品[単価])");
    wb.updateColumn("t1", "c1", { name: "コード" });
    expect(cols("t1")[2]!.meta.formula).toBe("LOOKUP([コード], 商品[コード], 商品[単価])");
    wb.updateColumn("t2", "c1", { name: "品番" });
    expect(cols("t1")[2]!.meta.formula).toBe("LOOKUP([コード], 商品[品番], 商品[単価])");
    expect(shown("t1", "計")[0]).toBe("¥100");
    wb.undo();
    expect(cols("t1")[2]!.meta.formula).toBe("LOOKUP([コード], 商品[コード], 商品[単価])");
  });

  it("数式で使っているテーブル・列は削除できない（使っている列を出す）", () => {
    wb.setFormula("t1", "c3", "LOOKUP([商品コード], 商品[コード], 商品[単価])");
    expect(editError(() => wb.deleteTable("t2"))).toBe(
      "「商品」は1つの列の数式（「注文」の「計」）で使っているので削除できません。数式から外してから削除してください",
    );
    expect(editError(() => wb.deleteColumns("t2", ["c2"]))).toBe(
      "「単価」はほかのテーブルの1つの列の数式（「注文」の「計」）で使っているので削除できません。数式から外してから削除してください",
    );
    // 使っていない列は消せる
    wb.deleteColumns("t2", ["c3"]);
    expect(cols("t2").map((c) => c.meta.name)).toEqual(["コード", "単価"]);
    // 使っているテーブルもいっしょに消すなら消せる。使っている側を残すなら、1つも消さない
    wb.addTable(new Table("t3", "メモ"));
    expect(editError(() => wb.deleteTables(["t2", "t3"]))).toContain("「商品」は1つの列の数式");
    expect(wb.tables.map((t) => t.name)).toEqual(["注文", "商品", "メモ"]);
    wb.deleteTables(["t1", "t2"]);
    expect(wb.tables.map((t) => t.name)).toEqual(["メモ"]);
    wb.undo();
    expect(wb.tables.map((t) => t.name)).toEqual(["注文", "商品", "メモ"]);
    // 数式をやめれば消せる
    wb.setFormula("t1", "c3", null);
    wb.deleteTable("t2");
    expect(wb.tables.map((t) => t.name)).toEqual(["注文", "メモ"]);
  });

  it("使っている数式が成り立たなくなる型には変えない", () => {
    wb.setFormula("t1", "c3", "LOOKUP([商品コード], 商品[コード], 商品[単価])");
    expect(editError(() => wb.changeType("t2", "c1", "number"))).toContain("「コード」は「注文」の「計」の数式で使っているので、数値にはできません");
    expect(cols("t2")[0]!.meta.type).toBe("text");
  });

  it("同じテーブルの列も、テーブル名を付けて引ける", () => {
    wb.addColumns("t2", 3, 1);
    wb.addColumns("t2", 4, 1);
    const [up, out] = [cols("t2")[3]!.meta.id, cols("t2")[4]!.meta.id];
    wb.pasteCells("t2", 0, 3, [["B-2"], ["C-3"], ["A-1"]]);
    wb.setFormula("t2", out, "LOOKUP([" + cols("t2")[3]!.meta.name + "], 商品[コード], 商品[名前])");
    expect(shown("t2", cols("t2")[4]!.meta.name)).toEqual(["みかん", "ぶどう", "りんご"]);
    expect(editError(() => wb.setFormula("t2", out, "LOOKUP([コード], 商品[コード], 商品[" + cols("t2")[4]!.meta.name + "])"))).toBe("数式の中で、この列自身は使えません");
    void up;
  });
});
