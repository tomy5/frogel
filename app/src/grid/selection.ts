// セルの選択。最初に押したセル（anchor）と、広げた先（focus）で範囲を表す。
// 入力や貼り付けは anchor のセルを起点にする。

import type { CellRange } from "../shared/protocol";

export type Cell = { row: number; col: number };
export type Selection = { anchor: Cell; focus: Cell };

export function single(row: number, col: number): Selection {
  return { anchor: { row, col }, focus: { row, col } };
}

/** 選択の範囲（終わりは含まない） */
export function rangeOf(sel: Selection): CellRange {
  return {
    rowStart: Math.min(sel.anchor.row, sel.focus.row),
    rowEnd: Math.max(sel.anchor.row, sel.focus.row) + 1,
    colStart: Math.min(sel.anchor.col, sel.focus.col),
    colEnd: Math.max(sel.anchor.col, sel.focus.col) + 1,
  };
}

export function contains(r: CellRange, row: number, col: number): boolean {
  return row >= r.rowStart && row < r.rowEnd && col >= r.colStart && col < r.colEnd;
}

const clampCell = (c: Cell, rows: number, cols: number): Cell => ({
  row: Math.max(0, Math.min(rows - 1, c.row)),
  col: Math.max(0, Math.min(cols - 1, c.col)),
});

/** 表の大きさが変わったとき、はみ出さないように収める */
export function clampSelection(sel: Selection, rows: number, cols: number): Selection {
  if (rows === 0 || cols === 0) return single(0, 0);
  return { anchor: clampCell(sel.anchor, rows, cols), focus: clampCell(sel.focus, rows, cols) };
}

/** 矢印キーなどで動かす。extend なら範囲を広げる（anchor はそのまま） */
export function move(sel: Selection, dRow: number, dCol: number, extend: boolean, rows: number, cols: number): Selection {
  if (rows === 0 || cols === 0) return sel;
  const from = extend ? sel.focus : sel.anchor;
  const to = clampCell({ row: from.row + dRow, col: from.col + dCol }, rows, cols);
  return extend ? { anchor: sel.anchor, focus: to } : { anchor: to, focus: to };
}

export function extendTo(sel: Selection, cell: Cell): Selection {
  return { anchor: sel.anchor, focus: cell };
}
