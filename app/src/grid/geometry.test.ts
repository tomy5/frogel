import { describe, expect, it } from "vitest";
import { columnAt, columnOffsets, maxScroll, moveTarget, scrollbarThumb, scrollFromThumb, visibleColumns, visibleRows } from "./geometry";

describe("visibleRows", () => {
  it("スクロール位置から、一部でも見える行の範囲を求める", () => {
    expect(visibleRows(0, 100, 28, 1000)).toEqual({ first: 0, last: 4 });
    expect(visibleRows(30, 100, 28, 1000)).toEqual({ first: 1, last: 5 });
  });

  it("最後の行を超えない", () => {
    expect(visibleRows(28 * 998, 100, 28, 1000)).toEqual({ first: 998, last: 1000 });
  });

  it("100万行の末尾でも正しく求める", () => {
    const rows = 1_000_000;
    const y = maxScroll(rows * 28, 700);
    const range = visibleRows(y, 700, 28, rows);
    expect(range.last).toBe(rows);
    expect(range.first).toBe(rows - 25);
  });

  it("行がなければ空の範囲を返す", () => {
    expect(visibleRows(0, 100, 28, 0)).toEqual({ first: 0, last: 0 });
  });
});

describe("visibleColumns", () => {
  const offsets = columnOffsets([100, 100, 100, 100]);

  it("列の左端の位置を積み上げる", () => {
    expect(Array.from(offsets)).toEqual([0, 100, 200, 300, 400]);
  });

  it("一部でも見える列の範囲を求める", () => {
    expect(visibleColumns(offsets, 0, 150)).toEqual({ first: 0, last: 2 });
    expect(visibleColumns(offsets, 150, 100)).toEqual({ first: 1, last: 3 });
    expect(visibleColumns(offsets, 0, 1000)).toEqual({ first: 0, last: 4 });
  });
});

describe("scrollbarThumb / scrollFromThumb", () => {
  it("中身が表示領域に収まるときは、つまみを出さない", () => {
    expect(scrollbarThumb(500, 600, 0, 600, 24)).toBeNull();
  });

  it("中身が大きくても、つまみの最小の長さを保つ", () => {
    const thumb = scrollbarThumb(28_000_000, 700, 0, 700, 24)!;
    expect(thumb.length).toBe(24);
    expect(thumb.start).toBe(0);
  });

  it("末尾までスクロールすると、つまみは下端に着く", () => {
    const thumb = scrollbarThumb(28_000_000, 700, 28_000_000, 700, 24)!;
    expect(thumb.start + thumb.length).toBeCloseTo(700);
  });

  it("つまみの位置から求めたスクロール位置は、元の位置に戻る", () => {
    const content = 28_000_000;
    const thumb = scrollbarThumb(content, 700, 12_345_678, 700, 24)!;
    expect(scrollFromThumb(thumb.start, thumb.length, 700, content, 700)).toBeCloseTo(12_345_678, 3);
  });
});

describe("columnAt", () => {
  it("位置にある列を返し、外なら -1", () => {
    const offsets = columnOffsets([100, 50, 80]);
    expect(columnAt(offsets, 0)).toBe(0);
    expect(columnAt(offsets, 99.9)).toBe(0);
    expect(columnAt(offsets, 100)).toBe(1);
    expect(columnAt(offsets, 229)).toBe(2);
    expect(columnAt(offsets, 230)).toBe(-1);
    expect(columnAt(offsets, -1)).toBe(-1);
  });
});

describe("moveTarget", () => {
  it("落とす境目から、移す列を除いて数えた移す先を求める。今と同じ位置なら null", () => {
    // 5列のうち 1〜2 列目（2列）を移す
    expect(moveTarget(1, 2, 0)).toBe(0);
    expect(moveTarget(1, 2, 1)).toBeNull();
    expect(moveTarget(1, 2, 2)).toBeNull();
    expect(moveTarget(1, 2, 3)).toBeNull();
    expect(moveTarget(1, 2, 4)).toBe(2);
    expect(moveTarget(1, 2, 5)).toBe(3);
    expect(moveTarget(1, 2, -1)).toBeNull();
  });
});
