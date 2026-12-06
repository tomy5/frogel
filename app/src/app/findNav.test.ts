import { describe, expect, it } from "vitest";
import { indexOfCell, stepFrom } from "./findNav";

// (0,1) (2,0) (2,3) (5,2)
const found = { rows: Uint32Array.from([0, 2, 2, 5]), cols: Uint32Array.from([1, 0, 3, 2]) };

describe("indexOfCell", () => {
  it("同じ位置の見つけたセルの番号。なければ -1", () => {
    expect(indexOfCell(found, { row: 2, col: 3 })).toBe(2);
    expect(indexOfCell(found, { row: 2, col: 1 })).toBe(-1);
    expect(indexOfCell({ rows: new Uint32Array(), cols: new Uint32Array() }, { row: 0, col: 0 })).toBe(-1);
  });
});

describe("stepFrom", () => {
  it("次へ：今の位置より後ろの、いちばん近いセル。端まで行ったら先頭へ回る", () => {
    expect(stepFrom(found, { row: 2, col: 0 }, 1)).toBe(2);
    expect(stepFrom(found, { row: 1, col: 9 }, 1)).toBe(1);
    expect(stepFrom(found, { row: 5, col: 2 }, 1)).toBe(0);
    expect(stepFrom(found, { row: 9, col: 0 }, 1)).toBe(0);
  });

  it("前へ：今の位置より前の、いちばん近いセル。先頭より前なら最後へ回る", () => {
    expect(stepFrom(found, { row: 2, col: 3 }, -1)).toBe(1);
    expect(stepFrom(found, { row: 3, col: 0 }, -1)).toBe(2);
    expect(stepFrom(found, { row: 0, col: 1 }, -1)).toBe(3);
    expect(stepFrom(found, { row: 0, col: 0 }, -1)).toBe(3);
  });

  it("inclusive なら、今の位置のセルが当たっていればそこに留まる", () => {
    expect(stepFrom(found, { row: 2, col: 0 }, 1, true)).toBe(1);
    expect(stepFrom(found, { row: 2, col: 0 }, -1, true)).toBe(1);
    expect(stepFrom(found, { row: 2, col: 1 }, 1, true)).toBe(2);
  });

  it("見つけたセルがなければ -1", () => {
    expect(stepFrom({ rows: new Uint32Array(), cols: new Uint32Array() }, { row: 0, col: 0 }, 1)).toBe(-1);
  });
});
