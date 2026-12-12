// 表を描くのに使う状態と、そこから決まること（どのボタンを見せるか・どの値を隠すか・つまみをどこに出すかなど）。
// 状態を変えるのは GridView だけで、描く関数（paintGrid.ts・paintHeaders.ts・paintTransposed.ts）は読むだけ

import { msg } from "../shared/i18n";
import type { CellRange } from "../shared/protocol";
import { summaryLabel, type ChoiceColor } from "../shared/schema";
import { sortKeyOf } from "../shared/sort";
import { TextFitter } from "./ellipsis";
import type { GridLayout } from "./GridLayout";
import type { Drag, FindMarks, HeaderButton } from "./gridTypes";
import type { RowCache } from "./rowCache";
import { rangeOf, single, type Selection } from "./selection";
import { theme } from "./theme";
import type { TypeIconKind } from "./typeIcons";

export type PaintState = {
  readonly layout: Readonly<GridLayout>;
  readonly cache: RowCache;
  /** 列の幅に入りきらない文字を「…」で省略する（結果を覚えておく） */
  readonly fitter: TextFitter;
  sel: Selection;
  /** マウスを乗せている見出しの列（なければ -1）と、どのボタンの上か */
  hoverCol: number;
  hoverButton: HeaderButton | null;
  /** マウスを乗せている集計行の列（なければ -1）。集計を選んでいない列なら、薄く「集計」と出す */
  summaryHoverCol: number;
  /** 選択肢の列の、選択肢の名前 → 色の名前（実際の色は描くときに今の画面の色から取る） */
  chipColors: (Map<string, ChoiceColor> | null)[];
  /** 「グループ化」列が、その設定の列の中で左から何番目か（設定していない列は -1） */
  repeatRank: number[];
  /** 検索で見つけたセル（行の順）と、今の1件の番号（なければ -1） */
  found: FindMarks | null;
  drag: Drag | null;
};

/** 集計行の1つのセルに出すもの */
export type SummaryCell = { label: string; text: string; excluded: number; error?: string };

/** 右下のつまみの中心と、その列 */
export type FillHandle = { x: number; y: number; col: number };

export function createPaintState(layout: Readonly<GridLayout>, cache: RowCache): PaintState {
  return {
    layout,
    cache,
    fitter: new TextFitter(),
    sel: single(0, 0),
    hoverCol: -1,
    hoverButton: null,
    summaryHoverCol: -1,
    chipColors: [],
    repeatRank: [],
    found: null,
    drag: null,
  };
}

/** 値を変えられないか（行と列を入れ替えた表示か、読み取り専用のテーブル） */
export function isLocked(v: Readonly<PaintState>): boolean {
  return v.layout.transposed || v.layout.table?.readOnly === true;
}

/**
 * 見出しのボタンを見せるか：マウスを乗せた列と選んでいるセルの列はどちらも。ほかに、並べ替えは最後に並べ替えた列。
 */
export function headerButtonShown(v: Readonly<PaintState>, col: number, button: HeaderButton): boolean {
  const meta = v.layout.table?.columns[col];
  if (!meta) return false;
  if (col === v.hoverCol || col === v.sel.anchor.col) return true;
  if (button === "filter") return isFiltered(v, col);
  return button === "sort" ? sortKeyOf(v.layout.table!.sorted, meta.id) !== null : !!meta.hideRepeats;
}

/** 見出しのボタンにマウスを乗せているか */
export function isHovered(v: Readonly<PaintState>, col: number, button: HeaderButton): boolean {
  return v.hoverButton === button && v.hoverCol === col;
}

/** 列に絞り込みの条件があるか */
export function isFiltered(v: Readonly<PaintState>, col: number): boolean {
  const id = v.layout.table?.columns[col]?.id;
  return !!id && !!v.layout.table!.filter?.conditions.some((f) => f.columnId === id);
}

/** 列の型のアイコンの種類（型がまだ決まっていない列は auto、計算列は formula） */
export function typeIconKind(v: Readonly<PaintState>, col: number): TypeIconKind {
  const meta = v.layout.table!.columns[col]!;
  if (meta.formula !== undefined) return "formula";
  return v.layout.table!.undecided.includes(meta.id) ? "auto" : meta.type;
}

/** 左の行番号に出す文字（絞り込み中は絞り込む前の番号）。まだ届いていなければ空 */
export function rowLabel(v: Readonly<PaintState>, row: number): string {
  const table = v.layout.table;
  if (!table || row >= table.rowCount) return "+";
  const n = table.filter ? v.cache.getRowNumber(row) : row + 1;
  return n === undefined ? "" : n.toLocaleString("ja-JP");
}

/**
 * 「グループ化」列で、このセルの値をその行に描かないか（上の行と同じ値で、選んでいるセルでもない）。
 * 画面の一番上にかかっているまとまりの値は、stickyRepeat の位置に1つだけ描く
 */
export function isRepeatHidden(v: Readonly<PaintState>, row: number, col: number): boolean {
  const rank = v.repeatRank[col] ?? -1;
  if (rank < 0 || !v.cache.isRepeat(row, rank)) return false;
  return !(row === v.sel.anchor.row && col === v.sel.anchor.col);
}

/**
 * 「グループ化」列で、画面の一番上にかかっている行（その行の値は、まとまりの値と同じ）と、
 * その値を描く位置（行の上端の y）。値はまとまりの上の端に貼り付き、まとまりの最後の行が上へ抜けるときは一緒に押し上げられる
 * （スマートフォンの連絡先の「あ」「か」の見出しと同じ動き。一番上の行が入れ替わるたびに値が飛び移らないように）。
 * 隠す列でなければ null
 */
export function stickyRepeat(v: Readonly<PaintState>, col: number): { row: number; y: number } | null {
  const rank = v.repeatRank[col] ?? -1;
  if (rank < 0 || v.layout.rows === 0) return null;
  const rowH = theme.rowHeight;
  const row = Math.min(Math.floor(v.layout.scrollY / rowH), v.layout.rows - 1);
  // まとまりの最後の行：下へ見ていき、上の行と値が変わる行の1つ手前（画面の外まで続くなら、押し上げない）
  const lastVisible = Math.min(v.layout.rows, row + Math.ceil(v.layout.bodyHeight() / rowH) + 1);
  let end = -1;
  for (let r = row + 1; r < lastVisible; r++) {
    if (!v.cache.isRepeat(r, rank)) {
      end = r - 1;
      break;
    }
  }
  const top = theme.headerHeight;
  return { row, y: end < 0 ? top : Math.min(top, v.layout.rowTop(end)) };
}

/** 集計行の列 col に出すもの（集計を選んでいなければ null） */
export function summaryCell(v: Readonly<PaintState>, col: number): SummaryCell | null {
  const table = v.layout.table;
  const meta = table?.columns[col];
  if (!table || !meta || (!meta.summary && meta.summaryFormula === undefined)) return null;
  const result = table.summary?.[meta.id];
  if (!result) return null;
  // 式で書いた集計は「式」と出す（式はマウスを乗せると出す）
  const label = meta.summaryFormula !== undefined ? msg.grid.summaryFormula : summaryLabel(meta.summary!, meta.type);
  return { label, text: result.text, excluded: result.excluded ?? 0, ...(result.error !== undefined && { error: result.error }) };
}

/**
 * 右下のつまみで続きを入れる範囲：選んだ範囲を表の中（下の空の行・右端の空の列を除く）に縮めたもの。
 * 入れ替えた表示のとき・下に行がないとき・範囲が表の外のときは null
 */
export function fillRange(v: Readonly<PaintState>): CellRange | null {
  const table = v.layout.table;
  if (!table || isLocked(v)) return null;
  const r = rangeOf(v.sel);
  const range = { rowStart: r.rowStart, rowEnd: Math.min(r.rowEnd, table.rowCount), colStart: r.colStart, colEnd: Math.min(r.colEnd, table.columns.length) };
  if (range.rowEnd <= range.rowStart || range.colEnd <= range.colStart || range.rowEnd >= table.rowCount) return null;
  return range;
}

/**
 * 右下のつまみの中心と、その列。範囲の右下の角が見えていて、下に行があるときだけ（ほかは null）。
 * 固定した列とスクロールする列のどちらの範囲でも、ここで1回で決める
 */
export function fillHandleAt(v: Readonly<PaintState>): FillHandle | null {
  const range = fillRange(v);
  const l = v.layout;
  if (!range || l.width === 0 || l.height === 0) return null;
  const rows = l.visibleRows();
  if (range.rowEnd <= rows.first || range.rowEnd > rows.last) return null;
  const col = range.colEnd - 1;
  const cols = l.visibleScrollColumns();
  if (col >= l.frozen && (col < cols.first || col >= cols.last)) return null;
  return { x: Math.round(l.columnX(col) + l.widths[col]!) - 1, y: Math.round(l.rowTop(range.rowEnd)) - 1, col };
}
