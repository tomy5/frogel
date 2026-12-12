import { describe, expect, it } from "vitest";
import type { TableInfo } from "../shared/protocol";
import { DEFAULT_FORMAT } from "../shared/schema";
import { GridLayout } from "./GridLayout";
import { createPaintState, fillHandleAt, fillRange, type PaintState } from "./paintState";
import { RowCache } from "./rowCache";

const WIDTHS = [100, 150, 60, 200, 120];

function stateOf(options: { frozen?: number; readOnly?: boolean } = {}): { state: PaintState; layout: GridLayout } {
  const table: TableInfo = {
    id: "t",
    name: "表",
    rowCount: 100,
    frozenColumns: options.frozen ?? 0,
    readOnly: options.readOnly ?? false,
    rowStripes: false,
    columnStripes: false,
    summary: {},
    columns: WIDTHS.map((width, i) => ({ id: `c${i}`, name: `列${i + 1}`, type: "text", format: DEFAULT_FORMAT, options: [], width })),
    undecided: [],
    dataRows: 100,
    dataColumns: WIDTHS.length,
    revision: 1,
  };
  const layout = new GridLayout();
  layout.setTable(table);
  layout.resize(500, 400);
  const cache = new RowCache(async () => ({ columns: [] }), () => {});
  return { state: createPaintState(layout, cache), layout };
}

/** 範囲を選ぶ（終わりの行と列を含む） */
const choose = (state: PaintState, r0: number, c0: number, r1: number, c1: number) =>
  (state.sel = { anchor: { row: r0, col: c0 }, focus: { row: r1, col: c1 } });

describe("fillHandleAt（右下のつまみの場所）", () => {
  it("列を固定していても、固定した列・固定していない列のどちらの範囲でも、右下の角に出る", () => {
    const { state, layout } = stateOf({ frozen: 1 });
    for (const col of [0, 1, 3]) {
      choose(state, 0, col, 2, col);
      const rect = layout.cellRect(2, col)!;
      expect(fillHandleAt(state)).toEqual({ x: rect.x + rect.w - 1, y: rect.y + rect.h - 1, col });
    }
  });

  it("右下の角が見えていないとき・固定した列の下に隠れたときは出さない", () => {
    const { state, layout } = stateOf({ frozen: 1 });
    choose(state, 0, 1, 2, 1);
    layout.scrollTo(160, 0);
    expect(fillHandleAt(state)).toBeNull();
    layout.scrollTo(0, 1000);
    expect(fillHandleAt(state)).toBeNull();
  });

  it("最後の行まで選んだとき・読み取り専用・入れ替えた表示では出さない", () => {
    const { state, layout } = stateOf();
    choose(state, 98, 0, 99, 0);
    expect(fillRange(state)).toBeNull();
    choose(state, 0, 0, 1, 0);
    expect(fillHandleAt(state)).not.toBeNull();
    layout.setTransposed(true);
    expect(fillHandleAt(state)).toBeNull();
    const readOnly = stateOf({ readOnly: true });
    choose(readOnly.state, 0, 0, 1, 0);
    expect(fillHandleAt(readOnly.state)).toBeNull();
  });
});
