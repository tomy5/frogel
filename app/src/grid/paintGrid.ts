// 表の絵の入口（paintGrid）と、表の本体（縞・値・罫線・選んだ範囲・行番号）・スクロールバー・列を移すときの影。
// 見出しと集計行は paintHeaders.ts、入れ替えた表示は paintTransposed.ts、セルの中の部品は paintParts.ts

import type { CellRange } from "../shared/protocol";
import type { ColumnMeta } from "../shared/schema";
import { moveTarget } from "./geometry";
import { FILL_HANDLE_SIZE, type Drag } from "./gridTypes";
import { paintHeaders, paintSummary, paintSummaryLabel } from "./paintHeaders";
import { drawCellValue, drawErrorMark, roundRect } from "./paintParts";
import { fillHandleAt, isRepeatHidden, stickyRepeat, type PaintState } from "./paintState";
import { paintTransposed } from "./paintTransposed";
import { rangeOf } from "./selection";
import { theme } from "./theme";

/** 表を描く。値が届いていないセルの数を返す（表がない・広さがないときは null） */
export function paintGrid(ctx: CanvasRenderingContext2D, v: Readonly<PaintState>): number | null {
  const { width, height } = v.layout;
  const c = theme.colors;
  ctx.fillStyle = c.background;
  ctx.fillRect(0, 0, width, height);
  const table = v.layout.table;
  if (!table || width === 0 || height === 0) return null;
  if (v.layout.transposed) {
    const missing = paintTransposed(ctx, v);
    paintScrollbars(ctx, v);
    return missing;
  }

  const headerH = theme.headerHeight;
  const left = v.layout.rowNumberWidth;
  const bodyW = v.layout.bodyWidth();
  const bodyH = v.layout.bodyHeight();
  const rows = v.layout.visibleRows();
  const scrollCols = v.layout.visibleScrollColumns();
  const frozenCols = { first: 0, last: v.layout.frozen };
  v.cache.prefetch(rows.first, rows.last, table.rowCount);
  const range = rangeOf(v.sel);
  const frozenRight = left + Math.min(v.layout.frozenWidth, bodyW);

  let missing = 0;
  // 横にスクロールする部分、固定した部分の順に描く
  missing += paintRegion(ctx, v, scrollCols, rows, frozenRight, left + bodyW, range);
  if (v.layout.frozen > 0) {
    ctx.fillStyle = c.background;
    ctx.fillRect(left, headerH, frozenRight - left, bodyH);
    missing += paintRegion(ctx, v, frozenCols, rows, left, frozenRight, range);
  }

  // 行番号（左に固定）
  ctx.fillStyle = c.headerBackground;
  ctx.fillRect(0, headerH, left, bodyH);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, headerH, left, bodyH);
  ctx.clip();
  const allColumns = range.colStart === 0 && range.colEnd >= table.columns.length;
  for (let r = Math.max(rows.first, range.rowStart); r < Math.min(rows.last, range.rowEnd); r++) {
    ctx.fillStyle = allColumns ? c.headerSelected : c.selection;
    ctx.fillRect(0, v.layout.rowTop(r), left, theme.rowHeight);
  }
  ctx.font = theme.font;
  ctx.textBaseline = "middle";
  // 絞り込み中は、絞り込む前の行番号（1, 4, 9… と飛ぶ）を色を変えて出し、隠れた行があると分かるようにする
  ctx.fillStyle = table.filter ? c.filteredRowNumber : c.muted;
  ctx.textAlign = "right";
  for (let r = rows.first; r < rows.last; r++) {
    // 一番下の空の行は、番号の代わりに「+」
    const number = table.filter ? v.cache.getRowNumber(r) : r + 1;
    const label = r >= table.rowCount ? "+" : number === undefined ? "" : number.toLocaleString("ja-JP");
    ctx.fillText(label, left - theme.cellPaddingX, v.layout.rowTop(r) + theme.rowHeight / 2);
  }
  ctx.restore();

  paintSummary(ctx, v, scrollCols, frozenRight, left + bodyW);
  if (v.layout.frozen > 0) paintSummary(ctx, v, frozenCols, left, frozenRight);
  paintSummaryLabel(ctx, v);

  // 見出し（上に固定）：列番号、列名と型
  ctx.fillStyle = c.headerBackground;
  ctx.fillRect(0, 0, width, headerH);
  const allRows = range.rowStart === 0 && range.rowEnd >= table.rowCount;
  paintHeaders(ctx, v, scrollCols, frozenRight, left + bodyW, range, allRows);
  if (v.layout.frozen > 0) paintHeaders(ctx, v, frozenCols, left, frozenRight, range, allRows);

  // 見出しと行番号の境界線、固定した列の境界線
  ctx.strokeStyle = c.headerLine;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, headerH - 0.5);
  ctx.lineTo(width, headerH - 0.5);
  ctx.moveTo(left - 0.5, 0);
  ctx.lineTo(left - 0.5, headerH + bodyH + v.layout.summaryHeight());
  ctx.stroke();
  if (v.layout.frozen > 0) {
    ctx.strokeStyle = c.frozenLine;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(frozenRight - 1, 0);
    ctx.lineTo(frozenRight - 1, headerH + bodyH + v.layout.summaryHeight());
    ctx.stroke();
    ctx.lineWidth = 1;
  }

  paintFillHandle(ctx, v, frozenRight);

  if (v.drag?.kind === "move" && v.drag.active) paintMoveOverlay(ctx, v, v.drag);

  paintScrollbars(ctx, v);
  return missing;
}

/**
 * 右下のつまみ（ダブルクリックで、最後の行まで続きを入れる）。セルの角をまたいで隣の列にはみ出すので、
 * 固定した列の最後でも欠けないように、列ごとの切り抜きの外で、固定の境目の線より後に描く。
 * 見出し・集計行・行番号にははみ出させない。スクロールする列のつまみは、固定した列にもはみ出させない
 */
function paintFillHandle(ctx: CanvasRenderingContext2D, v: Readonly<PaintState>, frozenRight: number): void {
  const handle = fillHandleAt(v);
  if (!handle) return;
  const c = theme.colors;
  const half = FILL_HANDLE_SIZE / 2;
  const left = v.layout.rowNumberWidth;
  const clipLeft = handle.col < v.layout.frozen ? left : frozenRight;
  ctx.save();
  ctx.beginPath();
  ctx.rect(clipLeft, theme.headerHeight, Math.max(0, left + v.layout.bodyWidth() - clipLeft), v.layout.bodyHeight());
  ctx.clip();
  ctx.fillStyle = c.background;
  ctx.fillRect(handle.x - half - 1, handle.y - half - 1, FILL_HANDLE_SIZE + 2, FILL_HANDLE_SIZE + 2);
  ctx.fillStyle = c.selectionLine;
  ctx.fillRect(handle.x - half, handle.y - half, FILL_HANDLE_SIZE, FILL_HANDLE_SIZE);
  ctx.restore();
}

/** 列の範囲 cols を、画面の clipLeft から clipRight のあいだに描く。値が届いていないセルの数を返す */
function paintRegion(
  ctx: CanvasRenderingContext2D,
  v: Readonly<PaintState>,
  cols: { first: number; last: number },
  rows: { first: number; last: number },
  clipLeft: number,
  clipRight: number,
  range: CellRange,
): number {
  const table = v.layout.table!;
  const c = theme.colors;
  const rowH = theme.rowHeight;
  const headerH = theme.headerHeight;
  const bodyH = v.layout.bodyHeight();
  if (clipRight <= clipLeft || cols.last <= cols.first) return 0;
  let missing = 0;
  ctx.save();
  ctx.beginPath();
  ctx.rect(clipLeft, headerH, clipRight - clipLeft, bodyH);
  ctx.clip();

  paintStripes(ctx, v, cols, rows);
  paintFindMarks(ctx, v, cols, rows);

  // セルの値
  ctx.font = theme.font;
  ctx.textBaseline = "middle";
  // 一番下の空の行は値がない
  const dataRows = { first: rows.first, last: Math.min(rows.last, table.rowCount) };
  for (let col = cols.first; col < cols.last; col++) {
    const meta = table.columns[col];
    if (!meta) continue; // 右端の空の列
    const x = v.layout.columnX(col);
    const w = v.layout.widths[col]!;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, headerH, w, bodyH);
    ctx.clip();
    missing += paintColumnCells(ctx, v, meta, col, x, w, dataRows);
    ctx.restore();
  }

  // 罫線
  ctx.strokeStyle = c.line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  const lastX = Math.min(clipRight, v.layout.columnX(cols.last - 1) + v.layout.widths[cols.last - 1]!);
  const bottom = Math.min(headerH + bodyH, v.layout.rowTop(rows.last));
  // 「グループ化」列では、隠している行（上の行と同じ値）の上の横線を引かない（結合したセルのように見せる）
  const merged: { col: number; rank: number; x0: number; x1: number }[] = [];
  for (let col = cols.first; col < cols.last; col++) {
    const rank = v.repeatRank[col] ?? -1;
    if (rank >= 0) merged.push({ col, rank, x0: v.layout.columnX(col), x1: v.layout.columnX(col) + v.layout.widths[col]! });
  }
  for (let r = rows.first; r <= rows.last; r++) {
    const y = Math.round(v.layout.rowTop(r)) + 0.5;
    if (y < headerH || y > headerH + bodyH) continue;
    let from = clipLeft;
    if (merged.length > 0 && r > 0 && r < table.rowCount) {
      for (const m of merged) {
        if (!v.cache.isRepeat(r, m.rank)) continue;
        if (m.x0 > from) {
          ctx.moveTo(from, y);
          ctx.lineTo(Math.min(m.x0, lastX), y);
        }
        from = Math.max(from, m.x1);
      }
    }
    if (from < lastX) {
      ctx.moveTo(from, y);
      ctx.lineTo(lastX, y);
    }
  }
  for (let col = cols.first; col < cols.last; col++) {
    const x = Math.round(v.layout.columnX(col) + v.layout.widths[col]!) - 0.5;
    ctx.moveTo(x, headerH);
    ctx.lineTo(x, bottom);
  }
  ctx.stroke();

  // 選択した範囲
  const c0 = Math.max(cols.first, range.colStart);
  const c1 = Math.min(cols.last, range.colEnd);
  const r0 = Math.max(rows.first, range.rowStart);
  const r1 = Math.min(rows.last, range.rowEnd);
  if (c0 < c1 && r0 < r1) {
    const x0 = v.layout.columnX(c0);
    const x1 = v.layout.columnX(c1 - 1) + v.layout.widths[c1 - 1]!;
    const y0 = v.layout.rowTop(r0);
    const y1 = v.layout.rowTop(r1);
    ctx.fillStyle = c.selection;
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    // 範囲の外枠（見えている辺だけ）
    ctx.strokeStyle = c.selectionLine;
    ctx.beginPath();
    if (r0 === range.rowStart) {
      ctx.moveTo(x0, Math.round(y0) + 0.5);
      ctx.lineTo(x1, Math.round(y0) + 0.5);
    }
    if (r1 === range.rowEnd) {
      ctx.moveTo(x0, Math.round(y1) - 0.5);
      ctx.lineTo(x1, Math.round(y1) - 0.5);
    }
    if (c0 === range.colStart) {
      ctx.moveTo(Math.round(x0) + 0.5, y0);
      ctx.lineTo(Math.round(x0) + 0.5, y1);
    }
    if (c1 === range.colEnd) {
      ctx.moveTo(Math.round(x1) - 0.5, y0);
      ctx.lineTo(Math.round(x1) - 0.5, y1);
    }
    ctx.stroke();
  }
  // 選択中のセル
  const { row, col } = v.sel.anchor;
  if (col >= cols.first && col < cols.last && row >= rows.first && row < rows.last) {
    ctx.strokeStyle = c.selectionLine;
    ctx.lineWidth = 2;
    ctx.strokeRect(v.layout.columnX(col) + 1, v.layout.rowTop(row) + 1, v.layout.widths[col]! - 2, rowH - 2);
    ctx.lineWidth = 1;
  }
  ctx.restore();
  return missing;
}

/**
 * 行の縞（見えている並びで2行目・4行目…）と列の縞（2列目・4列目…）を塗る。両方オンなら重なったところが少し濃くなる。
 * 表の下の空の行と右端の空の列には付けない。「グループ化」列には行の縞を付けない（結合したような見た目を保つ）。
 * 検索で見つけたセル・選んだ範囲・選択肢の札は、この上に描く
 */
function paintStripes(
  ctx: CanvasRenderingContext2D,
  v: Readonly<PaintState>,
  cols: { first: number; last: number },
  rows: { first: number; last: number },
): void {
  const table = v.layout.table!;
  if (!table.rowStripes && !table.columnStripes) return;
  const rowH = theme.rowHeight;
  const lastCol = Math.min(cols.last, table.columns.length);
  const lastRow = Math.min(rows.last, table.rowCount);
  if (lastCol <= cols.first || lastRow <= rows.first) return;
  ctx.fillStyle = theme.colors.stripe;
  if (table.columnStripes) {
    const top = v.layout.rowTop(rows.first);
    const bottom = v.layout.rowTop(lastRow);
    for (let col = cols.first; col < lastCol; col++) {
      if (col % 2 === 1) ctx.fillRect(v.layout.columnX(col), top, v.layout.widths[col]!, bottom - top);
    }
  }
  if (table.rowStripes) {
    // 隠す列を飛ばした、続いた列の範囲ごとに1つの四角で塗る
    const spans: [number, number][] = [];
    for (let col = cols.first; col < lastCol; col++) {
      if ((v.repeatRank[col] ?? -1) >= 0) continue;
      const x0 = v.layout.columnX(col);
      const x1 = x0 + v.layout.widths[col]!;
      const last = spans.at(-1);
      if (last && Math.abs(last[1] - x0) < 0.5) last[1] = x1;
      else spans.push([x0, x1]);
    }
    for (let r = rows.first + (rows.first % 2 === 0 ? 1 : 0); r < lastRow; r += 2) {
      const y = v.layout.rowTop(r);
      for (const [x0, x1] of spans) ctx.fillRect(x0, y, x1 - x0, rowH);
    }
  }
}

/** 検索で見つけたセルの背景を塗る（見えている行だけ。行の順に並んでいるので、始まりは二分探索で探す） */
function paintFindMarks(
  ctx: CanvasRenderingContext2D,
  v: Readonly<PaintState>,
  cols: { first: number; last: number },
  rows: { first: number; last: number },
): void {
  const found = v.found;
  if (!found || found.rows.length === 0) return;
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
    ctx.fillStyle = i === found.current ? theme.colors.findCurrent : theme.colors.findMatch;
    ctx.fillRect(v.layout.columnX(col), v.layout.rowTop(found.rows[i]!), v.layout.widths[col]!, theme.rowHeight);
  }
}

/** 1つの列の値を描く。値が届いていないセルの数を返す */
function paintColumnCells(
  ctx: CanvasRenderingContext2D,
  v: Readonly<PaintState>,
  meta: ColumnMeta,
  col: number,
  x: number,
  w: number,
  rows: { first: number; last: number },
): number {
  const c = theme.colors;
  const rowH = theme.rowHeight;
  const pad = theme.cellPaddingX;
  let missing = 0;
  const chips = v.chipColors[col] ?? null;
  const sticky = stickyRepeat(v, col);
  const draw = (value: string, mid: number) => drawCellValue(ctx, v.fitter, meta, chips, value, x, w, mid);
  for (let r = rows.first; r < rows.last; r++) {
    const value = v.cache.getCell(r, col);
    const y = v.layout.rowTop(r);
    const mid = y + rowH / 2;
    if (value === undefined) {
      missing++;
      ctx.fillStyle = c.placeholder;
      ctx.fillRect(x + pad, mid - 4, Math.min(48, w - pad * 2), 8);
      continue;
    }
    if (meta.formula !== undefined && v.cache.getError(r, col) !== null) drawErrorMark(ctx, x, y);
    // 一番上にかかっている行の値は、あとで貼り付けた位置に描く
    if (sticky && (r === sticky.row || isRepeatHidden(v, r, col))) continue;
    draw(value, mid);
  }
  if (sticky) {
    const value = v.cache.getCell(sticky.row, col);
    if (value !== undefined) draw(value, sticky.y + rowH / 2);
  }
  return missing;
}

function paintScrollbars(ctx: CanvasRenderingContext2D, v: Readonly<PaintState>): void {
  const c = theme.colors;
  const size = theme.scrollbarSize;
  const vTrack = v.layout.verticalTrack();
  const hTrack = v.layout.horizontalTrack();
  const vx = v.layout.width - size;
  const hy = v.layout.height - size;
  ctx.fillStyle = c.scrollTrack;
  ctx.fillRect(vx, vTrack.start, size, vTrack.length);
  ctx.fillRect(0, hy, v.layout.width, size);

  const vt = v.layout.verticalThumb();
  const dragAxis = v.drag?.kind === "scroll" ? v.drag.axis : null;
  if (vt) {
    ctx.fillStyle = dragAxis === "y" ? c.scrollThumbActive : c.scrollThumb;
    roundRect(ctx, vx + 3, vTrack.start + vt.start + 2, size - 6, vt.length - 4);
  }
  const ht = v.layout.horizontalThumb();
  if (ht) {
    ctx.fillStyle = dragAxis === "x" ? c.scrollThumbActive : c.scrollThumb;
    roundRect(ctx, hTrack.start + ht.start + 2, hy + 3, ht.length - 4, size - 6);
  }
}

/** 列を移すドラッグ中の、つかんだ列の影と、落とす先の線 */
function paintMoveOverlay(ctx: CanvasRenderingContext2D, v: Readonly<PaintState>, drag: Extract<Drag, { kind: "move" }>): void {
  const table = v.layout.table!;
  const c = theme.colors;
  const headerH = theme.headerHeight;
  const bottom = headerH + v.layout.bodyHeight();
  // 落とす先（今と同じ位置なら出さない）
  if (moveTarget(drag.start, drag.count, drag.gap) !== null) {
    ctx.fillStyle = c.selectionLine;
    ctx.fillRect(Math.round(v.layout.gapX(drag.gap)) - 1, 0, 3, bottom);
  }
  // つかんだ列の影（見出しと、下へ薄く）
  let w = 0;
  for (let i = drag.start; i < drag.start + drag.count; i++) w += v.layout.widths[i]!;
  const x = drag.x - drag.grabOffset;
  ctx.save();
  ctx.fillStyle = c.headerSelected;
  ctx.fillRect(x, 0, w, headerH);
  ctx.fillStyle = c.selection;
  ctx.fillRect(x, headerH, w, bottom - headerH);
  ctx.strokeStyle = c.selectionLine;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, 0.5, w - 1, bottom - 1);
  ctx.beginPath();
  ctx.rect(x, 0, w, headerH);
  ctx.clip();
  ctx.font = theme.headerFont;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillStyle = c.text;
  const names = table.columns.slice(drag.start, drag.start + drag.count).map((m) => m.name);
  ctx.fillText(names.join("、"), x + theme.cellPaddingX, theme.columnNumberHeight + (headerH - theme.columnNumberHeight) / 2);
  ctx.restore();
}
