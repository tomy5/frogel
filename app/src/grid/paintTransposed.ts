// 行と列を入れ替えた表示の絵

import { visibleRows } from "./geometry";
import { TRANSPOSED_CELL_WIDTH, TYPE_ICON, TYPE_ICON_SPACE } from "./gridTypes";
import { drawCellValue, drawErrorMark, drawTypeIcon } from "./paintParts";
import { isHovered, rowLabel, typeIconKind, type PaintState } from "./paintState";
import { rangeOf } from "./selection";
import { theme } from "./theme";

/**
 * 行と列を入れ替えた表示を描く。横に元の行（1件ずつ TRANSPOSED_CELL_WIDTH の同じ幅）、縦に元の列が並ぶ。
 * 上の帯に行番号（絞り込み中は絞り込む前の番号）、左の欄に型のアイコンと列名。
 * 「グループ化」は使わず、すべての値を出す（横に並ぶと「上と同じ」の意味がなくなるため）。値が届いていないセルの数を返す
 */
export function paintTransposed(ctx: CanvasRenderingContext2D, v: Readonly<PaintState>): number {
  const table = v.layout.table!;
  const { width } = v.layout;
  const c = theme.colors;
  const cw = TRANSPOSED_CELL_WIDTH;
  const rowH = theme.rowHeight;
  const pad = theme.cellPaddingX;
  const top = v.layout.topHeight();
  const left = v.layout.nameWidth;
  const bodyW = v.layout.bodyWidth();
  const bodyH = v.layout.bodyHeight();
  const nRows = table.rowCount;
  const nCols = table.columns.length;
  // 見えている元の行（横）と元の列（縦）
  const rows = visibleRows(v.layout.scrollX, bodyW, cw, nRows);
  const cols = visibleRows(v.layout.scrollY, bodyH, rowH, nCols);
  v.cache.prefetch(rows.first, rows.last, nRows);
  const range = rangeOf(v.sel);
  const xOf = (r: number) => v.layout.transposedX(r);
  const yOf = (col: number) => v.layout.transposedY(col);
  let missing = 0;

  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, bodyW, bodyH);
  ctx.clip();
  if (rows.last > rows.first && cols.last > cols.first) {
    const x0 = xOf(rows.first);
    const x1 = xOf(rows.last);
    const y0 = yOf(cols.first);
    const y1 = yOf(cols.last);
    // 縞模様：行の縞は元の行（縦の帯）、列の縞は元の列（横の帯）に付ける
    ctx.fillStyle = c.stripe;
    if (table.rowStripes) for (let r = rows.first + (rows.first % 2 === 0 ? 1 : 0); r < rows.last; r += 2) ctx.fillRect(xOf(r), y0, cw, y1 - y0);
    if (table.columnStripes) for (let col = cols.first + (cols.first % 2 === 0 ? 1 : 0); col < cols.last; col += 2) ctx.fillRect(x0, yOf(col), x1 - x0, rowH);
    // 検索で見つけたセル
    const found = v.found;
    if (found && found.rows.length > 0) {
      let lo = 0;
      let hi = found.rows.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (found.rows[mid]! < rows.first) lo = mid + 1;
        else hi = mid;
      }
      for (let i = lo; i < found.rows.length && found.rows[i]! < rows.last; i++) {
        const col = found.cols[i]!;
        if (col < cols.first || col >= cols.last) continue;
        ctx.fillStyle = i === found.current ? c.findCurrent : c.findMatch;
        ctx.fillRect(xOf(found.rows[i]!), yOf(col), cw, rowH);
      }
    }
    // 値（元の行ごとに縦の帯で切り、長い値が隣の件にはみ出さないようにする）
    ctx.font = theme.font;
    ctx.textBaseline = "middle";
    for (let r = rows.first; r < rows.last; r++) {
      const x = xOf(r);
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y0, cw, y1 - y0);
      ctx.clip();
      for (let col = cols.first; col < cols.last; col++) {
        const meta = table.columns[col]!;
        const mid = yOf(col) + rowH / 2;
        const value = v.cache.getCell(r, col);
        if (value === undefined) {
          missing++;
          ctx.fillStyle = c.placeholder;
          ctx.fillRect(x + pad, mid - 4, Math.min(48, cw - pad * 2), 8);
          continue;
        }
        if (meta.formula !== undefined && v.cache.getError(r, col) !== null) drawErrorMark(ctx, x, yOf(col));
        drawCellValue(ctx, v.fitter, meta, v.chipColors[col] ?? null, value, x, cw, mid);
      }
      ctx.restore();
    }
    // 罫線
    ctx.strokeStyle = c.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let col = cols.first; col <= cols.last; col++) {
      const y = Math.round(yOf(col)) + 0.5;
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y);
    }
    for (let r = rows.first; r < rows.last; r++) {
      const x = Math.round(xOf(r + 1)) - 0.5;
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y1);
    }
    ctx.stroke();
    // 選んだ範囲（元の行は横、元の列は縦）
    const r0 = Math.max(rows.first, range.rowStart);
    const r1 = Math.min(rows.last, range.rowEnd, nRows);
    const c0 = Math.max(cols.first, range.colStart);
    const c1 = Math.min(cols.last, range.colEnd, nCols);
    if (r0 < r1 && c0 < c1) {
      const sx0 = xOf(r0);
      const sx1 = xOf(r1);
      const sy0 = yOf(c0);
      const sy1 = yOf(c1);
      ctx.fillStyle = c.selection;
      ctx.fillRect(sx0, sy0, sx1 - sx0, sy1 - sy0);
      ctx.strokeStyle = c.selectionLine;
      ctx.beginPath();
      if (c0 === range.colStart) {
        ctx.moveTo(sx0, Math.round(sy0) + 0.5);
        ctx.lineTo(sx1, Math.round(sy0) + 0.5);
      }
      if (c1 === Math.min(range.colEnd, nCols)) {
        ctx.moveTo(sx0, Math.round(sy1) - 0.5);
        ctx.lineTo(sx1, Math.round(sy1) - 0.5);
      }
      if (r0 === range.rowStart) {
        ctx.moveTo(Math.round(sx0) + 0.5, sy0);
        ctx.lineTo(Math.round(sx0) + 0.5, sy1);
      }
      if (r1 === Math.min(range.rowEnd, nRows)) {
        ctx.moveTo(Math.round(sx1) - 0.5, sy0);
        ctx.lineTo(Math.round(sx1) - 0.5, sy1);
      }
      ctx.stroke();
    }
    const { row, col } = v.sel.anchor;
    if (row >= rows.first && row < rows.last && col >= cols.first && col < cols.last) {
      ctx.strokeStyle = c.selectionLine;
      ctx.lineWidth = 2;
      ctx.strokeRect(xOf(row) + 1, yOf(col) + 1, cw - 2, rowH - 2);
      ctx.lineWidth = 1;
    }
  }
  ctx.restore();

  // 上の帯：行番号
  ctx.fillStyle = c.headerBackground;
  ctx.fillRect(0, 0, width, top);
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, 0, bodyW, top);
  ctx.clip();
  const allColumns = range.colStart === 0 && range.colEnd >= nCols;
  for (let r = Math.max(rows.first, range.rowStart); r < Math.min(rows.last, range.rowEnd, nRows); r++) {
    ctx.fillStyle = allColumns ? c.headerSelected : c.selection;
    ctx.fillRect(xOf(r), 0, cw, top);
  }
  ctx.font = theme.font;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillStyle = table.filter ? c.filteredRowNumber : c.muted;
  for (let r = rows.first; r < rows.last; r++) ctx.fillText(rowLabel(v, r), xOf(r) + cw / 2, top / 2);
  ctx.strokeStyle = c.headerLine;
  ctx.beginPath();
  for (let r = rows.first; r < rows.last; r++) {
    const x = Math.round(xOf(r + 1)) - 0.5;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, top);
  }
  ctx.stroke();
  ctx.restore();

  // 左の欄：型のアイコンと列名
  ctx.fillStyle = c.headerBackground;
  ctx.fillRect(0, top, left, bodyH);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, left - 1, bodyH);
  ctx.clip();
  const allRows = range.rowStart === 0 && range.rowEnd >= nRows;
  for (let col = Math.max(cols.first, range.colStart); col < Math.min(cols.last, range.colEnd, nCols); col++) {
    ctx.fillStyle = allRows ? c.headerSelected : c.selection;
    ctx.fillRect(0, yOf(col), left, rowH);
  }
  ctx.textBaseline = "middle";
  for (let col = cols.first; col < cols.last; col++) {
    const y = yOf(col);
    const iconRect = { x: pad - 3, y: y + (rowH - TYPE_ICON) / 2, size: TYPE_ICON };
    drawTypeIcon(ctx, iconRect, isHovered(v, col, "type"), typeIconKind(v, col), table.columns[col]!.format.currency);
    ctx.font = theme.headerFont;
    ctx.fillStyle = c.text;
    ctx.textAlign = "left";
    ctx.fillText(v.fitter.fit(ctx, table.columns[col]!.name, left - pad - TYPE_ICON_SPACE - pad), pad + TYPE_ICON_SPACE, y + rowH / 2);
  }
  ctx.strokeStyle = c.headerLine;
  ctx.beginPath();
  for (let col = cols.first; col < cols.last; col++) {
    const y = Math.round(yOf(col + 1)) - 0.5;
    ctx.moveTo(0, y);
    ctx.lineTo(left, y);
  }
  ctx.stroke();
  ctx.restore();
  ctx.font = theme.font;

  // 見出しの境界線
  ctx.strokeStyle = c.headerLine;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, top - 0.5);
  ctx.lineTo(width, top - 0.5);
  ctx.moveTo(left - 0.5, 0);
  ctx.lineTo(left - 0.5, top + bodyH);
  ctx.stroke();
  return missing;
}
