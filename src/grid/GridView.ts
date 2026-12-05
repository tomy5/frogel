import type { TableInfo } from "../shared/protocol";
import {
  clamp,
  columnOffsets,
  maxScroll,
  scrollbarThumb,
  scrollFromThumb,
  visibleColumns,
  visibleRows,
  type Thumb,
} from "./geometry";
import { RowCache, type FetchRows } from "./rowCache";
import { theme, TYPE_LABELS } from "./theme";

export type FetchTableRows = (tableId: string, start: number, count: number) => Promise<string[][]>;

export type FrameInfo = {
  /** 描いた範囲のうち、まだ値が届いていないセルの数 */
  missingCells: number;
  /** 描画にかかった時間（ミリ秒） */
  drawMs: number;
};

type Drag = { axis: "x" | "y"; pointerOffset: number };

const noRows: FetchRows = async () => [];

/**
 * Canvas に表を描くグリッド。DOM のセルは作らず、見えている範囲だけを毎フレーム描く。
 * スクロールはブラウザの要素の高さの上限（Chrome で約3,300万px）を避けるため、
 * 位置の計算もスクロールバーも自前で行う。
 */
export class GridView {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cache: RowCache;
  private readonly resizeObserver: ResizeObserver;
  private table: TableInfo | null = null;
  private offsets: Float64Array = new Float64Array(1);
  private rowNumberWidth = 48;
  private width = 0;
  private height = 0;
  private scrollX = 0;
  private scrollY = 0;
  private frame = 0;
  private drag: Drag | null = null;
  private readonly frameListeners = new Set<(info: FrameInfo) => void>();

  constructor(
    private readonly container: HTMLElement,
    private readonly fetchTableRows: FetchTableRows,
  ) {
    this.canvas = document.createElement("canvas");
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute("role", "grid");
    this.canvas.setAttribute("aria-label", "表");
    this.canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;outline:none;touch-action:none";
    container.appendChild(this.canvas);
    const ctx = this.canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas を使えないため、表を表示できません");
    this.ctx = ctx;
    this.cache = new RowCache(noRows, () => this.invalidate());

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("pointercancel", this.onPointerUp);
    this.canvas.addEventListener("keydown", this.onKeyDown);
    this.resize();
  }

  setTable(table: TableInfo | null): void {
    this.table = table;
    this.scrollX = 0;
    this.scrollY = 0;
    this.cache.reset(table ? (start, count) => this.fetchTableRows(table.id, start, count) : noRows);
    this.offsets = columnOffsets(
      (table?.columns ?? []).map((c) => (c.type === "number" ? theme.numberColumnWidth : theme.textColumnWidth)),
    );
    this.ctx.font = theme.font;
    const digits = (table?.rowCount ?? 0).toLocaleString("ja-JP");
    this.rowNumberWidth = Math.max(48, Math.ceil(this.ctx.measureText(digits).width) + theme.cellPaddingX * 2);
    this.invalidate();
  }

  /** 描画のたびに呼ばれる（性能の計測とテストに使う） */
  onFrame(listener: (info: FrameInfo) => void): () => void {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  }

  scrollTo(x: number, y: number): void {
    const bodyW = this.bodyWidth();
    const bodyH = this.bodyHeight();
    const nextX = clamp(x, 0, maxScroll(this.contentWidth(), bodyW));
    const nextY = clamp(y, 0, maxScroll(this.contentHeight(), bodyH));
    if (nextX === this.scrollX && nextY === this.scrollY) return;
    this.scrollX = nextX;
    this.scrollY = nextY;
    this.invalidate();
  }

  get scrollPosition(): { x: number; y: number } {
    return { x: this.scrollX, y: this.scrollY };
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.canvas.remove();
    this.frameListeners.clear();
  }

  // ---- 寸法 ----

  private contentHeight(): number {
    return (this.table?.rowCount ?? 0) * theme.rowHeight;
  }

  private contentWidth(): number {
    return this.offsets[this.offsets.length - 1]!;
  }

  private bodyWidth(): number {
    return Math.max(0, this.width - this.rowNumberWidth - theme.scrollbarSize);
  }

  private bodyHeight(): number {
    return Math.max(0, this.height - theme.headerHeight - theme.scrollbarSize);
  }

  private verticalTrack(): { start: number; length: number } {
    return { start: theme.headerHeight, length: this.bodyHeight() };
  }

  private horizontalTrack(): { start: number; length: number } {
    return { start: this.rowNumberWidth, length: this.bodyWidth() };
  }

  private verticalThumb(): Thumb | null {
    return scrollbarThumb(this.contentHeight(), this.bodyHeight(), this.scrollY, this.verticalTrack().length, theme.minThumb);
  }

  private horizontalThumb(): Thumb | null {
    return scrollbarThumb(this.contentWidth(), this.bodyWidth(), this.scrollX, this.horizontalTrack().length, theme.minThumb);
  }

  private resize(): void {
    const rect = this.container.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.width = Math.max(0, Math.floor(rect.width));
    this.height = Math.max(0, Math.floor(rect.height));
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // 大きくなった分だけスクロール位置を戻す
    this.scrollTo(this.scrollX, this.scrollY);
    this.invalidate(true);
  }

  // ---- 描画 ----

  private invalidate(immediate = false): void {
    if (immediate) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.draw();
      return;
    }
    if (this.frame !== 0) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private draw(): void {
    const started = performance.now();
    const { ctx, width, height } = this;
    const c = theme.colors;
    ctx.fillStyle = c.background;
    ctx.fillRect(0, 0, width, height);
    const table = this.table;
    if (!table || width === 0 || height === 0) return;

    const rowH = theme.rowHeight;
    const headerH = theme.headerHeight;
    const left = this.rowNumberWidth;
    const bodyW = this.bodyWidth();
    const bodyH = this.bodyHeight();
    const rows = visibleRows(this.scrollY, bodyH, rowH, table.rowCount);
    const cols = visibleColumns(this.offsets, this.scrollX, bodyW);
    this.cache.prefetch(rows.first, rows.last, table.rowCount);
    const rowTop = (r: number) => headerH + r * rowH - this.scrollY;
    let missing = 0;

    // 本体のセル
    ctx.font = theme.font;
    ctx.textBaseline = "middle";
    for (let col = cols.first; col < cols.last; col++) {
      const x = left + this.offsets[col]! - this.scrollX;
      const w = this.offsets[col + 1]! - this.offsets[col]!;
      const isNumber = table.columns[col]!.type === "number";
      ctx.save();
      ctx.beginPath();
      ctx.rect(Math.max(x, left), headerH, Math.min(w, left + bodyW - x), bodyH);
      ctx.clip();
      ctx.textAlign = isNumber ? "right" : "left";
      const textX = isNumber ? x + w - theme.cellPaddingX : x + theme.cellPaddingX;
      for (let r = rows.first; r < rows.last; r++) {
        const value = this.cache.getCell(r, col);
        const y = rowTop(r);
        if (value === undefined) {
          missing++;
          ctx.fillStyle = c.placeholder;
          ctx.fillRect(x + theme.cellPaddingX, y + rowH / 2 - 4, Math.min(48, w - theme.cellPaddingX * 2), 8);
          continue;
        }
        if (value === "") continue;
        ctx.fillStyle = c.text;
        ctx.fillText(value, textX, y + rowH / 2);
      }
      ctx.restore();
    }

    // 罫線
    ctx.strokeStyle = c.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const bottom = Math.min(headerH + bodyH, rowTop(rows.last));
    for (let r = rows.first; r <= rows.last; r++) {
      const y = Math.round(rowTop(r)) + 0.5;
      if (y < headerH || y > headerH + bodyH) continue;
      ctx.moveTo(0, y);
      ctx.lineTo(Math.min(left + bodyW, left + this.contentWidth() - this.scrollX), y);
    }
    for (let col = cols.first; col < cols.last; col++) {
      const x = Math.round(left + this.offsets[col + 1]! - this.scrollX) - 0.5;
      if (x < left || x > left + bodyW) continue;
      ctx.moveTo(x, headerH);
      ctx.lineTo(x, bottom);
    }
    ctx.stroke();

    // 行番号（左に固定）
    ctx.fillStyle = c.headerBackground;
    ctx.fillRect(0, headerH, left, bodyH);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, headerH, left, bodyH);
    ctx.clip();
    ctx.fillStyle = c.muted;
    ctx.textAlign = "right";
    for (let r = rows.first; r < rows.last; r++) {
      ctx.fillText((r + 1).toLocaleString("ja-JP"), left - theme.cellPaddingX, rowTop(r) + rowH / 2);
    }
    ctx.restore();

    // 見出し（上に固定）：列名と型
    ctx.fillStyle = c.headerBackground;
    ctx.fillRect(0, 0, width, headerH);
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, 0, bodyW, headerH);
    ctx.clip();
    for (let col = cols.first; col < cols.last; col++) {
      const info = table.columns[col]!;
      const x = left + this.offsets[col]! - this.scrollX;
      const w = this.offsets[col + 1]! - this.offsets[col]!;
      const isNumber = info.type === "number";
      ctx.textAlign = isNumber ? "right" : "left";
      const textX = isNumber ? x + w - theme.cellPaddingX : x + theme.cellPaddingX;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, 0, w - 1, headerH);
      ctx.clip();
      ctx.font = theme.headerFont;
      ctx.fillStyle = c.text;
      ctx.fillText(info.name, textX, 16);
      ctx.font = theme.typeFont;
      ctx.fillStyle = c.muted;
      ctx.fillText(TYPE_LABELS[info.type], textX, 32);
      ctx.restore();
    }
    ctx.restore();
    ctx.font = theme.font;

    // 見出しと行番号の境界線
    ctx.strokeStyle = c.headerLine;
    ctx.beginPath();
    ctx.moveTo(0, headerH - 0.5);
    ctx.lineTo(width, headerH - 0.5);
    ctx.moveTo(left - 0.5, 0);
    ctx.lineTo(left - 0.5, headerH + bodyH);
    for (let col = cols.first; col < cols.last; col++) {
      const x = Math.round(left + this.offsets[col + 1]! - this.scrollX) - 0.5;
      if (x < left || x > left + bodyW) continue;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, headerH);
    }
    ctx.stroke();

    this.drawScrollbars();

    const info: FrameInfo = { missingCells: missing, drawMs: performance.now() - started };
    for (const listener of this.frameListeners) listener(info);
  }

  private drawScrollbars(): void {
    const { ctx } = this;
    const c = theme.colors;
    const size = theme.scrollbarSize;
    const v = this.verticalTrack();
    const h = this.horizontalTrack();
    const vx = this.width - size;
    const hy = this.height - size;
    ctx.fillStyle = c.scrollTrack;
    ctx.fillRect(vx, v.start, size, v.length);
    ctx.fillRect(h.start, hy, h.length, size);
    ctx.fillRect(vx, hy, size, size);
    ctx.fillRect(0, hy, h.start, size);

    const vt = this.verticalThumb();
    if (vt) {
      ctx.fillStyle = this.drag?.axis === "y" ? c.scrollThumbActive : c.scrollThumb;
      roundRect(ctx, vx + 3, v.start + vt.start + 2, size - 6, vt.length - 4);
    }
    const ht = this.horizontalThumb();
    if (ht) {
      ctx.fillStyle = this.drag?.axis === "x" ? c.scrollThumbActive : c.scrollThumb;
      roundRect(ctx, h.start + ht.start + 2, hy + 3, ht.length - 4, size - 6);
    }
  }

  // ---- 入力 ----

  private readonly onWheel = (event: WheelEvent): void => {
    if (!this.table) return;
    event.preventDefault();
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? theme.rowHeight
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? this.bodyHeight()
          : 1;
    let dx = event.deltaX * unit;
    let dy = event.deltaY * unit;
    if (event.shiftKey && dx === 0) {
      dx = dy;
      dy = 0;
    }
    this.scrollTo(this.scrollX + dx, this.scrollY + dy);
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    const { x, y } = this.localPoint(event);
    const size = theme.scrollbarSize;
    if (x >= this.width - size && y >= theme.headerHeight && y < this.height - size) {
      this.startDrag(event, "y", y - theme.headerHeight, this.verticalThumb());
    } else if (y >= this.height - size && x >= this.rowNumberWidth && x < this.width - size) {
      this.startDrag(event, "x", x - this.rowNumberWidth, this.horizontalThumb());
    }
  };

  private startDrag(event: PointerEvent, axis: "x" | "y", position: number, thumb: Thumb | null): void {
    if (!thumb) return;
    event.preventDefault();
    this.canvas.setPointerCapture(event.pointerId);
    // つまみの外を押したら、そこへつまみの中心を動かす
    const onThumb = position >= thumb.start && position <= thumb.start + thumb.length;
    const pointerOffset = onThumb ? position - thumb.start : thumb.length / 2;
    this.drag = { axis, pointerOffset };
    this.dragTo(position);
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.drag) return;
    const { x, y } = this.localPoint(event);
    this.dragTo(this.drag.axis === "y" ? y - theme.headerHeight : x - this.rowNumberWidth);
  };

  private dragTo(position: number): void {
    if (!this.drag) return;
    if (this.drag.axis === "y") {
      const thumb = this.verticalThumb();
      if (!thumb) return;
      const y = scrollFromThumb(position - this.drag.pointerOffset, thumb.length, this.verticalTrack().length, this.contentHeight(), this.bodyHeight());
      this.scrollTo(this.scrollX, y);
    } else {
      const thumb = this.horizontalThumb();
      if (!thumb) return;
      const x = scrollFromThumb(position - this.drag.pointerOffset, thumb.length, this.horizontalTrack().length, this.contentWidth(), this.bodyWidth());
      this.scrollTo(x, this.scrollY);
    }
    this.invalidate();
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!this.drag) return;
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
    this.drag = null;
    this.invalidate();
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.table) return;
    const page = Math.max(theme.rowHeight, this.bodyHeight() - theme.rowHeight);
    const moves: Record<string, [number, number]> = {
      ArrowDown: [0, theme.rowHeight],
      ArrowUp: [0, -theme.rowHeight],
      ArrowRight: [theme.textColumnWidth / 2, 0],
      ArrowLeft: [-theme.textColumnWidth / 2, 0],
      PageDown: [0, page],
      PageUp: [0, -page],
    };
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      this.scrollTo(this.scrollX, event.key === "Home" ? 0 : this.contentHeight());
      return;
    }
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    this.scrollTo(this.scrollX + move[0], this.scrollY + move[1]);
  };

  private localPoint(event: PointerEvent | MouseEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  if (w <= 0 || h <= 0) return;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(w, h) / 2);
  ctx.fill();
}
