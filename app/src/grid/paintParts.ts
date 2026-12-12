// 表の中の部品の絵：セルの値（文字・チェック・選択肢の札・% のバー）、計算できない印、見出しのボタンと型のアイコン。
// どれも、描く先（ctx）と場所と中身を受け取って描くだけで、状態は持たない（いつ・どこに描くかは GridView が決める）

import { linkTarget } from "../shared/links";
import { isRightAligned, type ChoiceColor, type ColumnMeta } from "../shared/schema";
import { sortKeyOf, type SortKey } from "../shared/sort";
import type { TextFitter } from "./ellipsis";
import { percentRatio } from "./percentBar";
import { FONT_FAMILY, choiceColor, theme } from "./theme";
import { textIconSize, typeIconSpec, type TypeIconKind } from "./typeIcons";

/** 見出しのボタンの場所（左上と、正方形の一辺） */
export type ButtonRect = { x: number; y: number; size: number };

/** 表の中で改行の代わりに出す印 */
export const NEWLINE_MARK = "↵";
/** 1つのセルに描く文字の数の上限（一番広い列でも入りきらない数） */
const DRAWN_TEXT_MAX = 2000;

/** 表の中で見せる形：改行を「↵」の印にして1行に並べる。セルの幅より先は描かないので、長い値は先頭だけを使う */
export function oneLine(value: string): string {
  const head = value.length > DRAWN_TEXT_MAX ? value.slice(0, DRAWN_TEXT_MAX) : value;
  return head.includes("\n") || head.includes("\r") ? head.replaceAll(/\r?\n|\r/g, NEWLINE_MARK) : head;
}

/** セルの値を1つ描く（真偽値はチェックの四角、選択肢は札、ほかは文字）。x, w はセルの左端と幅、mid は縦の真ん中 */
export function drawCellValue(
  ctx: CanvasRenderingContext2D,
  fitter: TextFitter,
  meta: ColumnMeta,
  chips: Map<string, ChoiceColor> | null,
  value: string,
  x: number,
  w: number,
  mid: number,
): void {
  const pad = theme.cellPaddingX;
  if (meta.type === "boolean") {
    if (value !== "") drawCheckbox(ctx, x + pad, mid, value === "TRUE");
    return;
  }
  if (value === "") return;
  if (chips) {
    drawChip(ctx, fitter, value, x + pad, mid, w - pad * 2, chips.get(value));
    return;
  }
  if (meta.type === "number" && meta.format.percent && meta.format.bar) drawPercentBar(ctx, value, x, w, mid);
  const right = isRightAligned(meta.type);
  ctx.textAlign = right ? "right" : "left";
  // テキストの列で、値の全体がアドレスかメールアドレスなら、リンクの色と下線で描く（Ctrl+クリックで開ける）
  // 入りきらない文字は「…」で省略する（数・通貨・日付の列も同じ。値は変えない）
  const max = w - pad * 2;
  if (meta.type === "text" && linkTarget(value) !== null) {
    ctx.fillStyle = theme.colors.link;
    const text = fitter.fit(ctx, oneLine(value), max);
    ctx.fillText(text, x + pad, mid);
    // 下線は文字の幅まで。13px の文字の下端のすぐ下
    const underline = Math.min(ctx.measureText(text).width, max);
    ctx.fillRect(x + pad, Math.round(mid) + 8, Math.max(0, underline), 1);
    return;
  }
  ctx.fillStyle = theme.colors.text;
  ctx.fillText(fitter.fit(ctx, oneLine(value), max), right ? x + w - pad : x + pad, mid);
}

/** 真偽値のチェックの四角。x は左端、mid は縦の真ん中 */
function drawCheckbox(ctx: CanvasRenderingContext2D, x: number, mid: number, checked: boolean): void {
  const s = theme.checkboxSize;
  const y = mid - s / 2;
  ctx.beginPath();
  ctx.roundRect(x + 0.5, y + 0.5, s - 1, s - 1, 3);
  if (checked) {
    ctx.fillStyle = theme.colors.checkbox;
    ctx.fill();
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + 3.5, mid);
    ctx.lineTo(x + 6, mid + 3);
    ctx.lineTo(x + 10.5, mid - 3);
    ctx.stroke();
    ctx.lineWidth = 1;
  } else {
    ctx.strokeStyle = theme.colors.checkboxEmpty;
    ctx.stroke();
  }
}

/** 選択肢の札。maxW は札の幅の上限、key は色の名前（なければ灰色） */
function drawChip(
  ctx: CanvasRenderingContext2D,
  fitter: TextFitter,
  label: string,
  x: number,
  mid: number,
  maxW: number,
  key: ChoiceColor | undefined,
): void {
  const color = choiceColor(key ?? "gray");
  ctx.font = theme.chipFont;
  const h = theme.chipHeight;
  // 札に入りきらない名前は「…」で省略する（札の左右の余白 8px ずつを除いた幅に収める）
  label = fitter.fit(ctx, label, maxW - 16);
  const w = Math.min(maxW, ctx.measureText(label).width + 16);
  ctx.fillStyle = color.background;
  ctx.beginPath();
  ctx.roundRect(x, mid - h / 2, w, h, h / 2);
  ctx.fill();
  ctx.fillStyle = color.text;
  ctx.textAlign = "left";
  ctx.fillText(label, x + 8, mid);
  ctx.font = theme.font;
}

/**
 * % の列のバー：数字の後ろに、0% で長さ0・100% でセルの幅いっぱいの薄い帯を敷く（Excel のデータバーと同じ置き方）。
 * 100% を超えたら幅いっぱいで止め、右の端に濃い印を付ける。マイナスは描かない（2026-12-09 に開発者が決めた）。
 * 長さは表示の文字（12.5%）から求める（表には表示用の文字だけが届くため。桁を丸めた表示なら丸めた長さ）
 */
function drawPercentBar(ctx: CanvasRenderingContext2D, value: string, x: number, w: number, mid: number): void {
  const ratio = percentRatio(value);
  if (ratio === null || ratio <= 0) return;
  const c = theme.colors;
  const inset = 3;
  const top = mid - theme.rowHeight / 2 + inset;
  const height = theme.rowHeight - inset * 2;
  const full = Math.max(0, w - inset * 2);
  ctx.fillStyle = c.percentBar;
  ctx.fillRect(x + inset, top, full * Math.min(ratio, 1), height);
  if (ratio > 1) {
    ctx.fillStyle = c.percentBarOver;
    ctx.fillRect(x + inset + full - 3, top, 3, height);
  }
}

/** 計算列で計算できなかったセルの印：左上の赤い三角（理由はマウスを乗せると出す）。x, y はセルの左上 */
export function drawErrorMark(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  const size = 7;
  ctx.fillStyle = theme.colors.formulaError;
  ctx.beginPath();
  ctx.moveTo(x + 1, y + 1);
  ctx.lineTo(x + 1 + size, y + 1);
  ctx.lineTo(x + 1, y + 1 + size);
  ctx.closePath();
  ctx.fill();
}

/** 並べ替えのボタン：上下の三角。並べ替えた列は、その向きの三角だけを濃く描く。複数の列なら右に順番（1・2・3…）を小さく添える */
export function drawSortButton(
  ctx: CanvasRenderingContext2D,
  rect: ButtonRect,
  hover: boolean,
  sorted: readonly SortKey[] | undefined,
  columnId: string,
): void {
  const c = theme.colors;
  if (hover) {
    ctx.fillStyle = c.sortButtonHover;
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.size, rect.size, 4);
    ctx.fill();
  }
  const key = sortKeyOf(sorted, columnId);
  const direction = key?.direction ?? null;
  const numbered = key !== null && sorted!.length > 1;
  const cx = rect.x + rect.size / 2 - (numbered ? 3 : 0);
  const cy = rect.y + rect.size / 2;
  // 三角は 16px の枠に合わせた大きさ（列番号の帯に置くので、前の 20px より少し小さい）
  const triangle = (up: boolean, color: string) => {
    const tip = up ? cy - 5.5 : cy + 5.5;
    const base = up ? cy - 1.2 : cy + 1.2;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(cx - 3.5, base);
    ctx.lineTo(cx + 3.5, base);
    ctx.lineTo(cx, tip);
    ctx.closePath();
    ctx.fill();
  };
  triangle(true, direction === "asc" ? c.selectionLine : direction ? c.sortInactive : c.muted);
  triangle(false, direction === "desc" ? c.selectionLine : direction ? c.sortInactive : c.muted);
  if (numbered) {
    ctx.save();
    ctx.fillStyle = c.selectionLine;
    ctx.font = theme.sortNumberFont;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(key.position), cx + 6.5, cy + 1);
    ctx.restore();
  }
}

/** 型のアイコン（形は typeIcons.ts）。マウスを乗せると背景を付け、押せることを見せる */
export function drawTypeIcon(
  ctx: CanvasRenderingContext2D,
  rect: ButtonRect,
  hover: boolean,
  kind: TypeIconKind,
  currency: ColumnMeta["format"]["currency"],
): void {
  const c = theme.colors;
  if (hover) {
    ctx.fillStyle = c.sortButtonHover;
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.size, rect.size, 4);
    ctx.fill();
  }
  const spec = typeIconSpec(kind, currency);
  // 24×24 の枠で決めた形を、16px にして真ん中に置く
  const inner = 16;
  const scale = inner / 24;
  ctx.save();
  ctx.translate(rect.x + (rect.size - inner) / 2, rect.y + (rect.size - inner) / 2);
  ctx.scale(scale, scale);
  ctx.strokeStyle = c.muted;
  ctx.fillStyle = c.muted;
  if (spec.kind === "path") {
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const d of spec.paths) ctx.stroke(new Path2D(d));
  } else {
    const size = textIconSize(spec.lines);
    ctx.font = `700 ${size}px ${FONT_FAMILY}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const gap = size * 1.05;
    spec.lines.forEach((line, i) => ctx.fillText(line, 12, 12 + (i - (spec.lines.length - 1) / 2) * gap));
  }
  ctx.restore();
}

/** 絞り込みのボタン：じょうご。条件のある列は押した見た目（青い背景と青い線） */
export function drawFilterButton(ctx: CanvasRenderingContext2D, rect: ButtonRect, hover: boolean, on: boolean): void {
  const c = theme.colors;
  if (on || hover) {
    ctx.fillStyle = on ? c.toggleOnBackground : c.sortButtonHover;
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.size, rect.size, 3);
    ctx.fill();
  }
  const left = rect.x + 3.5;
  const right = rect.x + rect.size - 3.5;
  const cx = rect.x + rect.size / 2;
  const top = rect.y + 4;
  ctx.fillStyle = on ? c.selectionLine : c.muted;
  ctx.beginPath();
  ctx.moveTo(left, top);
  ctx.lineTo(right, top);
  ctx.lineTo(cx + 1.25, top + 4.5);
  ctx.lineTo(cx + 1.25, top + 8.5);
  ctx.lineTo(cx - 1.25, top + 7.5);
  ctx.lineTo(cx - 1.25, top + 4.5);
  ctx.closePath();
  ctx.fill();
}

/** 両端が丸い四角を塗る（スクロールバーのつまみ） */
export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  if (w <= 0 || h <= 0) return;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(w, h) / 2);
  ctx.fill();
}
