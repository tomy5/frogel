import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta, type ColumnType } from "../../shared/schema";
import { createColumn } from "../store/column";
import { Table } from "../store/table";
import { duplicatePositions } from "./duplicates";

function meta(id: string, name: string, type: ColumnType): ColumnMeta {
  return { id, name, type, format: { ...DEFAULT_FORMAT }, options: [], width: 120 };
}

/** 支店（文字）・金額（数値）・状態（選択肢の番号）の3列 */
function table(rows: [string | null, number | null, number | null][]): Table {
  const t = new Table("t1", "売上");
  const specs: [ColumnMeta, (string | number | null)[]][] = [
    [meta("c1", "支店", "text"), rows.map((r) => r[0])],
    [meta("c2", "金額", "number"), rows.map((r) => r[1])],
    [meta("c3", "状態", "choice"), rows.map((r) => r[2])],
  ];
  for (const [m, values] of specs) {
    const data = createColumn(m.type);
    values.forEach((v) => data.push(v));
    t.columns.push({ meta: m, data });
  }
  t.nextColumnId = 4;
  t.resetOrder(rows.length);
  return t;
}

const find = (t: Table, ids: string[]) =>
  duplicatePositions(
    t.order,
    t.rowCount,
    ids.map((id) => {
      const c = t.columns[t.columnIndex(id)]!;
      return { type: c.meta.type, data: c.data };
    }),
  );

describe("重複している行を探す", () => {
  it("値の重ならない列があれば、ほかの列が同じでも重複はない。列を渡す順によらず同じ結果になる", () => {
    const t = table([
      ["東京", 1, 1],
      ["東京", 2, 1],
      ["東京", 3, 1],
    ]);
    expect(find(t, ["c1", "c2", "c3"])).toEqual([]);
    expect(find(t, ["c3", "c1", "c2"])).toEqual([]);
    expect(find(t, ["c1", "c3"])).toEqual([1, 2]);
    expect(find(t, ["c3", "c1"])).toEqual([1, 2]);
  });

  it("比べる列の値がすべて同じ行のうち、上の行を残し、下の行を重複とする", () => {
    const t = table([
      ["東京", 100, 1],
      ["大阪", 100, 1],
      ["東京", 100, 1],
      ["東京", 200, 1],
      ["東京", 100, 1],
    ]);
    expect(find(t, ["c1", "c2", "c3"])).toEqual([2, 4]);
    // 支店だけで比べれば、2つ目からの東京がすべて重複
    expect(find(t, ["c1"])).toEqual([2, 3, 4]);
    // 金額と状態で比べる
    expect(find(t, ["c2", "c3"])).toEqual([1, 2, 4]);
  });

  it("文字は見たとおりに比べる（大文字と小文字・前後の空白を区別する）。空のセルどうしは同じ", () => {
    const t = table([
      ["Tokyo", null, null],
      ["tokyo", null, null],
      ["Tokyo ", null, null],
      ["Tokyo", null, null],
      [null, 5, null],
      [null, 5, null],
    ]);
    expect(find(t, ["c1", "c2"])).toEqual([3, 5]);
  });

  it("比べる列がすべて空の行（データのない行）は、重複に数えない", () => {
    const t = table([
      ["東京", 1, null],
      [null, null, 2],
      [null, null, 2],
      [null, null, null],
      [null, null, null],
    ]);
    expect(find(t, ["c1", "c2"])).toEqual([]);
    expect(find(t, ["c1", "c2", "c3"])).toEqual([2]);
  });

  it("今の並び（表示順）で一番上の行を残す", () => {
    const t = table([
      ["東京", 100, 1],
      ["東京", 100, 1],
      ["大阪", 300, 2],
    ]);
    // 表示順を 3行目・2行目・1行目にする：表示順の位置 0 が大阪、1 が2行目、2 が1行目
    t.setOrder(Uint32Array.from([2, 1, 0]));
    expect(find(t, ["c1", "c2", "c3"])).toEqual([2]);
  });

  it("-0 と 0 は同じ値", () => {
    const t = table([
      ["a", 0, null],
      ["a", -0, null],
    ]);
    expect(find(t, ["c1", "c2"])).toEqual([1]);
  });

  it("行がない・比べる列がないときは、重複なし", () => {
    expect(find(table([]), ["c1"])).toEqual([]);
    expect(find(table([["a", 1, 1]]), [])).toEqual([]);
  });
});
