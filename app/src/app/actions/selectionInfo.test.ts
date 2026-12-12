import { describe, expect, it } from "vitest";
import type { TableInfo } from "../../shared/protocol";
import { selectionInfo } from "./selectionInfo";

/** 10行×3列の表。値が入っているのは6行目・2列目まで */
const table = { rowCount: 10, dataRows: 6, dataColumns: 2, columns: [{ id: "a" }, { id: "b" }, { id: "c" }] } as unknown as TableInfo;
const select = (r1: number, c1: number, r2 = r1, c2 = c1) => selectionInfo(table, { anchor: { row: r1, col: c1 }, focus: { row: r2, col: c2 } });

describe("選択範囲から決まる値（selectionInfo）", () => {
  it("下から上へ選んでも、範囲は上から下の形になる。今の列は選び始めたセルの列", () => {
    const s = select(4, 2, 1, 0);
    expect(s.range).toEqual({ rowStart: 1, rowEnd: 5, colStart: 0, colEnd: 3 });
    expect(s.activeCol).toBe(2);
    expect([s.selectedRows, s.selectedCols]).toEqual([4, 3]);
  });

  it("一番下の空の行と右端の空の列は、値の入る範囲に数えない", () => {
    const s = select(10, 3);
    expect(s.range).toEqual({ rowStart: 10, rowEnd: 11, colStart: 3, colEnd: 4 });
    expect(s.activeCol).toBe(3);
    expect([s.selectedRows, s.selectedCols]).toEqual([0, 0]);
    expect([s.canDeleteRows, s.canDeleteColumns]).toEqual([false, false]);
  });

  it("値の入っている最後の行・列より先だけを選んでいるときは、消せない", () => {
    expect([select(5, 1).canDeleteRows, select(5, 1).canDeleteColumns]).toEqual([true, true]);
    expect([select(6, 2).canDeleteRows, select(6, 2).canDeleteColumns]).toEqual([false, false]);
  });

  it("開いているテーブルがなければ、範囲は null", () => {
    const s = selectionInfo(null, { anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } });
    expect([s.range, s.dataRange, s.activeCol, s.canDeleteRows]).toEqual([null, null, 0, false]);
  });
});
