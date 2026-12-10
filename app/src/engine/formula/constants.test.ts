import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta, type ColumnType } from "../../shared/schema";
import { readFrogelInto, writeFrogel } from "../file/frogel";
import { tableFromClipboardHtml, tableToClipboard } from "../file/tableClipboard";
import { createColumn } from "../store/column";
import { Table } from "../store/table";
import { EditError, Workbook } from "../workbook";
import { parse, referencedConstants, renameConstantInFormula } from "./parse";

// ブックの定数（{名前} で使う）
const ctx = () => ({ currentYear: 2026 });

function meta(id: string, name: string, type: ColumnType): ColumnMeta {
  return { id, name, type, format: { ...DEFAULT_FORMAT }, options: [], width: 120 };
}

function table(id: string, name: string): Table {
  const t = new Table(id, name);
  const specs: [ColumnMeta, (number | string | null)[]][] = [
    [meta("c1", "金額", "currency"), [1000, 2000, null]],
    [meta("c2", "計", "number"), [null, null, null]],
  ];
  for (const [m, values] of specs) {
    const data = createColumn(m.type);
    values.forEach((v) => data.push(v));
    t.columns.push({ meta: m, data });
  }
  t.nextColumnId = 3;
  t.resetOrder(3);
  return t;
}

let wb: Workbook;
const shown = (tableId: string, col: number) => wb.table(tableId).readRows(0, 3)[col]!;
const formulaOf = (tableId: string) => wb.table(tableId).columns[1]!.meta.formula;
const editError = (f: () => void) => {
  try {
    f();
    return null;
  } catch (e) {
    if (e instanceof EditError) return e.message;
    throw e;
  }
};
const info = (name: string) => wb.info().constants.find((c) => c.name === name)!;

/** 「税率」（数値 0.1）を作る */
function taxRate(): string {
  const id = wb.addConstant();
  wb.updateConstant(id, { name: "税率", value: "0.1" });
  return id;
}

beforeEach(() => {
  wb = new Workbook(ctx);
  wb.addTable(table("t1", "売上"));
  wb.addTable(table("t2", "仕入"));
  wb.history.clear();
});

describe("定数の書き方", () => {
  it("{名前} を読む。} は }} と書く。閉じていない・空ならわけを出す", () => {
    expect(parse("[金額] * (1 + {消費税率})")).toMatchObject({ k: "bin", b: { k: "bin", b: { k: "const", name: "消費税率" } } });
    expect(parse("{a}}b}")).toMatchObject({ k: "const", name: "a}b" });
    expect(() => parse("{税率")).toThrow("定数名の終わりの } がありません");
    expect(() => parse("{ }")).toThrow("{ } の中に定数名を書いてください");
    expect(referencedConstants("{a} + {b} * {a} + [c]")).toEqual(["a", "b"]);
  });

  it("名前を書き換える（同じ名前の列や文字の中はそのまま。} は }} にする）", () => {
    expect(renameConstantInFormula('{税率} + [税率] & "{税率}"', "税率", "消費税率")).toBe('{消費税率} + [税率] & "{税率}"');
    expect(renameConstantInFormula("{a}", "a", "x}y")).toBe("{x}}y}");
    expect(renameConstantInFormula("{b}", "a", "x")).toBe("{b}");
  });
});

describe("定数", () => {
  it("足すと「定数N」で値は空。値を入れて数式で使える。値を変えると計算し直す", () => {
    const id = wb.addConstant();
    expect(info("定数1")).toMatchObject({ type: "number", value: "", display: "", usedBy: [] });
    expect(wb.info().undoLabel).toBe("定数の追加");
    wb.updateConstant(id, { name: "税率" });
    wb.setFormula("t1", "c2", "[金額] * {税率}");
    // 値が空なら、使っている行は計算できない
    expect(wb.table("t1").errorMessages(0, 3)?.[0]?.messages[0]).toBe("{税率} が空のため計算できません（定数の値を入れてください）");
    wb.updateConstant(id, { value: "0.1" });
    expect(shown("t1", 1)).toEqual(["¥100", "¥200", ""]);
    expect(info("税率")).toMatchObject({ value: "0.1", usedBy: ["「売上」の「計」"] });
    wb.updateConstant(id, { value: "0.08" });
    expect(shown("t1", 1)).toEqual(["¥80", "¥160", ""]);
    wb.undo();
    expect(shown("t1", 1)).toEqual(["¥100", "¥200", ""]);
    expect(editError(() => wb.updateConstant(id, { value: "abc" }))).not.toBeNull();
  });

  it("ない定数や型の合わない使い方は、数式を付ける前に止める", () => {
    taxRate();
    expect(wb.previewFormula("t1", "c2", "{ない}")).toMatchObject({ ok: false, message: "「ない」という定数はありません" });
    expect(wb.previewFormula("t1", "c2", '{税率} & "%"')).toMatchObject({ ok: true });
    expect(wb.previewFormula("t1", "c2", "LEFT({税率})")).toMatchObject({ ok: false });
  });

  it("名前を変えると、すべてのテーブルの数式の中の名前も変わる。元に戻すと名前も数式も戻る", () => {
    const id = taxRate();
    wb.setFormula("t1", "c2", "[金額] * {税率}");
    wb.setFormula("t2", "c2", "[金額] * (1 + {税率})");
    wb.updateConstant(id, { name: "消費税率" });
    expect(formulaOf("t1")).toBe("[金額] * {消費税率}");
    expect(formulaOf("t2")).toBe("[金額] * (1 + {消費税率})");
    expect(shown("t1", 1)).toEqual(["¥100", "¥200", ""]);
    expect(shown("t2", 1)).toEqual(["¥1,100", "¥2,200", ""]);
    wb.undo();
    expect(info("税率").usedBy).toEqual(["「売上」の「計」", "「仕入」の「計」"]);
    expect(formulaOf("t1")).toBe("[金額] * {税率}");
    wb.redo();
    expect(formulaOf("t2")).toBe("[金額] * (1 + {消費税率})");
    // 同じ名前の定数は作れない。列と同じ名前はかまわない
    const other = wb.addConstant();
    expect(editError(() => wb.updateConstant(other, { name: "消費税率" }))).toBe("同じ名前の定数がすでにあります：「消費税率」");
    expect(editError(() => wb.updateConstant(other, { name: "金額" }))).toBeNull();
    expect(editError(() => wb.updateConstant(other, { name: " " }))).toBe("定数名を入力してください");
  });

  it("使っている定数は消せない。使っていなければ消せて、元に戻せる", () => {
    const id = taxRate();
    wb.setFormula("t1", "c2", "[金額] * {税率}");
    expect(editError(() => wb.deleteConstant(id))).toBe(
      "「税率」は1つの計算列（「売上」の「計」）で使っているので削除できません。数式から外してから削除してください",
    );
    wb.setFormula("t1", "c2", null);
    wb.deleteConstant(id);
    expect(wb.info().constants).toEqual([]);
    wb.undo();
    expect(info("税率").value).toBe("0.1");
  });

  it("型を変えると今の値を読み直す。読めないときや、使っている数式が成り立たなくなるときは変えない", () => {
    const id = taxRate();
    wb.updateConstant(id, { type: "text" });
    expect(info("税率")).toMatchObject({ type: "text", value: "0.1" });
    wb.updateConstant(id, { value: "標準" });
    expect(editError(() => wb.updateConstant(id, { type: "number" }))).toBe("今の値「標準」は数値にできません。値を直すか消してから型を変えてください");
    wb.updateConstant(id, { value: "0.1", type: "number" });
    wb.setFormula("t1", "c2", "[金額] * {税率}");
    expect(editError(() => wb.updateConstant(id, { type: "text" }))).toContain("「税率」は「売上」の「計」の数式で使っているので、テキストにはできません");
    expect(info("税率").type).toBe("number");
    // 通貨・日付も使える
    const due = wb.addConstant();
    wb.updateConstant(due, { name: "締め日", type: "date", value: "2026-12-25" });
    expect(info("締め日")).toMatchObject({ type: "date", display: "2026-12-25" });
    expect(editError(() => wb.updateConstant(due, { type: "choice" as never }))).toBe("定数には選べない型です");
  });

  it(".frogel に保存して開くと、定数と、それを使う数式が戻る", async () => {
    const id = taxRate();
    wb.updateConstant(id, { memo: "2026年の税率" });
    wb.setFormula("t1", "c2", "[金額] * {税率}");
    const next = new Workbook(ctx);
    await readFrogelInto(next, await writeFrogel(wb));
    next.recalc();
    expect(next.info().constants).toEqual(wb.info().constants);
    expect(next.table("t1").readRows(0, 3)[1]).toEqual(["¥100", "¥200", ""]);
    // 足した定数の id は重ならない
    expect(next.addConstant()).not.toBe(id);
  });

  it("テーブルを貼ると、使っている定数も持っていく。同じ名前があればこのブックの値を使い、違えば知らせる", async () => {
    const id = taxRate();
    wb.setFormula("t1", "c2", "[金額] * {税率}");
    const copied = (await tableFromClipboardHtml((await tableToClipboard(wb.table("t1"), wb.constants)).html))!;
    expect(copied.constants.map((c) => c.meta.name)).toEqual(["税率"]);

    const other = new Workbook(ctx);
    other.addTable(table("t1", "別の表"));
    const pasted = other.pasteTable(copied.table, null, copied.constants);
    expect(pasted.notice).toBe("数式で使っている定数（{税率}）も足しました");
    expect(other.info().constants.map((c) => [c.name, c.value])).toEqual([["税率", "0.1"]]);
    expect(other.table(pasted.tableId).readRows(0, 3)[1]).toEqual(["¥100", "¥200", ""]);
    // 1回の元に戻すで、テーブルと定数が両方消える
    other.undo();
    expect(other.info().constants).toEqual([]);

    // 同じブックに貼ると、同じ値なので何も言わない。値を変えてから貼ると知らせる
    expect(wb.pasteTable(copied.table, null, copied.constants).notice).toBeNull();
    wb.updateConstant(id, { value: "0.08" });
    expect(wb.pasteTable(copied.table, null, copied.constants).notice).toBe(
      "定数 {税率} は、コピーしたブックと値（か型）が違うので、このブックの値で計算しています",
    );
  });
});
