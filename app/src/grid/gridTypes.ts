// 表（GridView）の型と寸法の定数。表を描くファイル・位置を計算するファイル・画面（React）の側が、どれもここから使う

import type { ConstantHint, TableHint } from "../shared/formulaComplete";
import type { CellRange, TableInfo } from "../shared/protocol";
import { DEFAULT_FORMAT, type ColumnMeta } from "../shared/schema";
import type { RowBlock } from "./rowCache";
import type { Selection } from "./selection";

export type FrameInfo = {
  /** 描いた範囲のうち、まだ値が届いていないセルの数 */
  missingCells: number;
  /** 描画にかかった時間（ミリ秒） */
  drawMs: number;
};

/** 選んだ範囲の右下のつまみの大きさ（px）と、押せる広さ（中心からの距離） */
export const FILL_HANDLE_SIZE = 7;
export const FILL_HANDLE_HIT = 6;

/** 右端のいつも空いている列の幅 */
export const GHOST_WIDTH = 120;
/** 右端の空の列に入力するときの列の定義（型は入力した値で決まる） */
export const GHOST_META: ColumnMeta = {
  id: "",
  name: "",
  type: "text",
  format: DEFAULT_FORMAT,
  options: [],
  width: GHOST_WIDTH,
  autoType: true,
};

/** 見出しをつかんでこれだけ動かしたら、列を移すドラッグにする（px） */
export const MOVE_THRESHOLD = 4;

/** 表示倍率の範囲 */
export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 2;

export function clampZoom(zoom: number): number {
  return Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom)) * 100) / 100;
}

/** 検索で見つけたセル。rows・cols は行の順（同じ行では列の順）。current は今の1件の番号（なければ -1） */
export type FindMarks = { rows: Uint32Array; cols: Uint32Array; current: number };

/** 右クリックで出すメニューの種類（どこを押したか） */
export type ContextMenuKind = "cell" | "row" | "column";

/** グリッドから画面（App）へ頼む操作 */
export interface GridActions {
  fetchRows(tableId: string, start: number, count: number): Promise<RowBlock>;
  getEditText(tableId: string, row: number, columnId: string): Promise<string>;
  /**
   * 入力を確定する。成功したら表示用の文字列と、入力のあとの表の情報を返す。
   * row が行数と同じなら一番下の空の行、columnId が null なら右端の空の列への入力
   */
  setCell(
    tableId: string,
    row: number,
    columnId: string | null,
    input: string,
    addChoice: boolean,
  ): Promise<{ ok: true; display: string; table: TableInfo | null } | { ok: false; message: string; notInChoices?: boolean }>;
  clearCells(tableId: string, range: CellRange): void;
  /** 選んだ範囲の値の続きを、その下から最後の行まで入れる（右下のつまみのダブルクリック） */
  fillDown?(tableId: string, range: CellRange): void;
  /** 最後の行（か一番下の「＋」の行）で Enter を押した：行番号 at（表の終わり）に空の行を1行足す（選ぶのは GridView が先にする） */
  appendRow?(tableId: string, at: number): void;
  /** transposed なら、行と列を入れ替えた並び（見えているとおり）でクリップボードへ入れる */
  copyCells(tableId: string, range: CellRange, cut: boolean, transposed?: boolean): void;
  pasteCells(tableId: string, row: number, col: number, values: string[][]): void;
  resizeColumn(tableId: string, columnId: string, width: number): void;
  undo(): void;
  redo(): void;
  selectionChanged?(selection: Selection): void;
  headerClicked?(col: number): void;
  /** 列の見出しのダブルクリック（列名をその場で変える） */
  headerDoubleClicked?(col: number): void;
  /** 見出しの並べ替えのボタン */
  sortClicked?(col: number): void;
  /** 見出しの絞り込みのボタン */
  filterClicked?(col: number): void;
  /**
   * 右のパネルで全文を読み書きする（改行を含むセルを編集しようとしたときと、入力中の Alt+Enter）。
   * draft はパネルで続ける文字（入力中の文字に改行を足したもの）、caret はそのカーソルの位置。null ならセルの今の値を出す
   */
  editInTextPanel?(draft: { text: string; caret: number } | null): void;
  /** 見出しの型のアイコン（型を選ぶメニューを出す） */
  typeIconClicked?(col: number): void;
  /** 見出しのドラッグで列を移す（start 列目から count 列を、ほかの列のあいだの to 番目へ。to は移す列を除いて数える） */
  moveColumns?(tableId: string, start: number, count: number, to: number): void;
  /** 右クリック（またはメニューキー）。x, y は画面（ビューポート）上の位置 */
  contextMenu?(kind: ContextMenuKind, x: number, y: number): void;
  /** 表示倍率が変わった（Ctrl+ホイール、トラックパッドのピンチ） */
  zoomChanged?(zoom: number): void;
  /** 固定する設定だが、表に入りきらないので固定していない列の数が変わった */
  unfitFrozenChanged?(count: number): void;
  /** 行と列を入れ替えた表示（読み取りのみ）で、値を変える操作をしようとした */
  readOnlyBlocked?(): void;
  /** 計算列のセルに入力しようとした（理由を出す） */
  formulaBlocked?(columnName: string): void;
  /** 集計行のセル（集計を選ぶメニューを出す） */
  summaryClicked?(col: number): void;
  /** 数式の候補に出す定数（ブックの定数） */
  formulaConstants?(): ConstantHint[];
  /** 数式の候補に出すテーブル（ブックのテーブルと列名） */
  formulaTables?(): TableHint[];
}

export type Drag =
  | { kind: "scroll"; axis: "x" | "y"; pointerOffset: number }
  | { kind: "cells" }
  | { kind: "rows" }
  | { kind: "columns" }
  | { kind: "resize"; col: number; startX: number; startWidth: number }
  /**
   * 選んだ列の見出しをつかんで移す。動かすまで（active が false のあいだ）は、見出しを押しただけと同じに扱う。
   * gap は落とす先の列の境目（0 は左端、n は右端。移す列も含めて数える）
   */
  | { kind: "move"; start: number; count: number; col: number; downX: number; grabOffset: number; x: number; gap: number; active: boolean };

export type Hit =
  | { kind: "cell"; row: number; col: number }
  | { kind: "rowHeader"; row: number }
  | { kind: "header"; col: number }
  | { kind: "sortButton"; col: number }
  | { kind: "filterButton"; col: number }
  | { kind: "typeIcon"; col: number }
  | { kind: "resize"; col: number }
  | { kind: "corner" }
  /** 表の下の集計行（col は列。左端の「集計」の欄は -1） */
  | { kind: "summary"; col: number }
  | { kind: "none" };

/** 押した場所の列（セル・見出しとそのボタン・集計行）。列でなければ null */
export function pickableColumn(hit: Hit): number | null {
  switch (hit.kind) {
    case "cell":
    case "header":
    case "sortButton":
    case "filterButton":
    case "typeIcon":
      return hit.col;
    case "summary":
      return hit.col >= 0 ? hit.col : null;
    default:
      return null;
  }
}

/** 見出しの並べ替えのボタンの大きさと、列の端からの余白 */
export const SORT_BUTTON = 16;
export const SORT_MARGIN = 4;

/** 見出しのボタンの種類（filter は列番号の帯の左端、sort は右端に置き、列名の幅を減らさない） */
export type HeaderButton = "sort" | "filter" | "type";
/** 型のアイコンの枠の大きさと、列名をアイコンの右へずらす幅 */
export const TYPE_ICON = 22;
export const TYPE_ICON_SPACE = 24;
/** 絞り込みのボタンの大きさ */
export const FILTER_BUTTON = 16;
/** これより狭い列にはボタンを置かない（列名がほとんど読めなくなるため） */
export const SORT_MIN_WIDTH = 72;
/** 列の右端のダブルクリックで中身に合わせるときの、幅の上限（長い文章の列が広がりすぎないように。入りきらない値は「…」） */
export const AUTO_FIT_MAX_WIDTH = 400;
/** 中身に合わせるときに測る、見えている行の前後の行数（読み込み済みの行だけを測る。全部の行は測らない） */
export const AUTO_FIT_ROW_MARGIN = 200;

/** 行と列を入れ替えた表示の、1件（元の1行）の横の幅。すべて同じ幅にする */
export const TRANSPOSED_CELL_WIDTH = 120;
/** 行と列を入れ替えた表示の、左の列名の欄の幅の下限と上限（いちばん長い列名に合わせる） */
export const TRANSPOSED_NAME_MIN = 96;
export const TRANSPOSED_NAME_MAX = 280;
