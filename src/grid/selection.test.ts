import { describe, expect, it } from "vitest";
import { clampSelection, contains, move, rangeOf, single } from "./selection";

describe("選択", () => {
  it("anchor と focus のどちらが前でも、同じ範囲になる", () => {
    const r = { rowStart: 1, rowEnd: 4, colStart: 0, colEnd: 3 };
    expect(rangeOf({ anchor: { row: 1, col: 0 }, focus: { row: 3, col: 2 } })).toEqual(r);
    expect(rangeOf({ anchor: { row: 3, col: 2 }, focus: { row: 1, col: 0 } })).toEqual(r);
    expect(contains(r, 3, 2)).toBe(true);
    expect(contains(r, 4, 2)).toBe(false);
  });

  it("動かすと表の端で止まり、Shift なら範囲を広げる", () => {
    expect(move(single(0, 0), -1, 0, false, 10, 3)).toEqual(single(0, 0));
    expect(move(single(5, 2), 0, 1, false, 10, 3)).toEqual(single(5, 2));
    expect(move(single(5, 1), 2, 1, true, 10, 3)).toEqual({ anchor: { row: 5, col: 1 }, focus: { row: 7, col: 2 } });
  });

  it("行や列が減ったら、はみ出さないよう収める", () => {
    expect(clampSelection({ anchor: { row: 9, col: 4 }, focus: { row: 2, col: 0 } }, 5, 3)).toEqual({
      anchor: { row: 4, col: 2 },
      focus: { row: 2, col: 0 },
    });
  });
});
