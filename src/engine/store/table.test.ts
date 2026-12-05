import { describe, expect, it } from "vitest";
import { NumberColumnBuilder, TextColumnBuilder } from "./column";
import { columnInfos, formatCell, readRows, type Table } from "./table";

function sampleTable(): Table {
  const amount = new NumberColumnBuilder();
  const branch = new TextColumnBuilder();
  [1234.5, null, 1000000].forEach((v) => (v === null ? amount.pushNull() : amount.push(v)));
  ["東京", "大阪", null].forEach((v) => (v === null ? branch.pushNull() : branch.push(v)));
  return {
    id: "t1",
    name: "売上",
    rowCount: 3,
    columns: [
      { id: "c1", name: "金額", data: amount.finish() },
      { id: "c2", name: "支店", data: branch.finish() },
    ],
  };
}

describe("formatCell", () => {
  it("数値は桁区切りで表示し、空値は空文字にする", () => {
    const col = sampleTable().columns[0]!.data;
    expect(formatCell(col, 0)).toBe("1,234.5");
    expect(formatCell(col, 1)).toBe("");
    expect(formatCell(col, 2)).toBe("1,000,000");
  });
});

describe("readRows", () => {
  it("指定した範囲を列ごとに返す", () => {
    expect(readRows(sampleTable(), 1, 2)).toEqual([
      ["", "1,000,000"],
      ["大阪", ""],
    ]);
  });

  it("範囲が表の外にはみ出したら、ある行だけを返す", () => {
    expect(readRows(sampleTable(), 2, 10)).toEqual([["1,000,000"], [""]]);
    expect(readRows(sampleTable(), 5, 10)).toEqual([[], []]);
  });
});

describe("columnInfos", () => {
  it("列のID・名前・型を返す", () => {
    expect(columnInfos(sampleTable())).toEqual([
      { id: "c1", name: "金額", type: "number" },
      { id: "c2", name: "支店", type: "text" },
    ]);
  });
});
