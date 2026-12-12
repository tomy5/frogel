import type { CellRange, TableInfo } from "../shared/protocol";
import type { ConstantHint, TableHint } from "../shared/formulaComplete";
import { percentRatio } from "./percentBar";
import {
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  DEFAULT_FORMAT,
  isRightAligned,
  summaryLabel,
  type ChoiceColor,
  type ColumnMeta,
} from "../shared/schema";
import { parseTsv } from "../shared/tsv";
import { nextSortDirection, sortKeyOf } from "../shared/sort";
import { CellEditor, type AfterCommit, type CommitResult, type Rect } from "./CellEditor";
import {
  clamp,
  columnAt,
  columnOffsets,
  maxScroll,
  moveTarget,
  scrollbarThumb,
  scrollFromThumb,
  visibleColumns,
  visibleRows,
  type Thumb,
} from "./geometry";
import { linkTarget } from "../shared/links";
import { RowCache, type FetchRows, type RowBlock } from "./rowCache";
import { clampSelection, contains, extendTo, move, rangeOf, single, type Cell, type Selection } from "./selection";
import { TextFitter } from "./ellipsis";
import { FONT_FAMILY, choiceColor, theme } from "./theme";
import { textIconSize, typeIconLabel, typeIconSpec, type TypeIconKind } from "./typeIcons";
import { msg } from "../shared/i18n";

export type FrameInfo = {
  /** 描いた範囲のうち、まだ値が届いていないセルの数 */
  missingCells: number;
  /** 描画にかかった時間（ミリ秒） */
  drawMs: number;
};

/** 表の中で改行の代わりに出す印 */
export const NEWLINE_MARK = "↵";
/** 1つのセルに描く文字の数の上限（一番広い列でも入りきらない数） */
const DRAWN_TEXT_MAX = 2000;

/** 選んだ範囲の右下のつまみの大きさ（px）と、押せる広さ（中心からの距離） */
const FILL_HANDLE_SIZE = 7;
const FILL_HANDLE_HIT = 6;

/** 右端のいつも空いている列の幅 */
const GHOST_WIDTH = 120;
/** 右端の空の列に入力するときの列の定義（型は入力した値で決まる） */
const GHOST_META: ColumnMeta = {
  id: "",
  name: "",
  type: "text",
  format: DEFAULT_FORMAT,
  options: [],
  width: GHOST_WIDTH,
  autoType: true,
};

/** 見出しをつかんでこれだけ動かしたら、列を移すドラッグにする（px） */
const MOVE_THRESHOLD = 4;

/** 表示倍率の範囲 */
export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 2;

export function clampZoom(zoom: number): number {
  return Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom)) * 100) / 100;
}

/** 右クリックで出すメニューの種類（どこを押したか） */
/** 検索で見つけたセル。rows・cols は行の順（同じ行では列の順）。current は今の1件の番号（なければ -1） */
export type FindMarks = { rows: Uint32Array; cols: Uint32Array; current: number };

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

type Drag =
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

type Hit =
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
function pickableColumn(hit: Hit): number | null {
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
const SORT_BUTTON = 16;
const SORT_MARGIN = 4;

/** 見出しのボタンの種類（filter は列番号の帯の左端、sort は右端に置き、列名の幅を減らさない） */
type HeaderButton = "sort" | "filter" | "type";
/** 型のアイコンの枠の大きさと、列名をアイコンの右へずらす幅 */
const TYPE_ICON = 22;
const TYPE_ICON_SPACE = 24;
/** 絞り込みのボタンの大きさ */
const FILTER_BUTTON = 16;
/** これより狭い列にはボタンを置かない（列名がほとんど読めなくなるため） */
const SORT_MIN_WIDTH = 72;
/** 列の右端のダブルクリックで中身に合わせるときの、幅の上限（長い文章の列が広がりすぎないように。入りきらない値は「…」） */
const AUTO_FIT_MAX_WIDTH = 400;
/** 中身に合わせるときに測る、見えている行の前後の行数（読み込み済みの行だけを測る。全部の行は測らない） */
const AUTO_FIT_ROW_MARGIN = 200;

const noRows: FetchRows = async () => ({ columns: [] });

/** 行と列を入れ替えた表示の、1件（元の1行）の横の幅。すべて同じ幅にする */
export const TRANSPOSED_CELL_WIDTH = 120;
/** 行と列を入れ替えた表示の、左の列名の欄の幅の下限と上限（いちばん長い列名に合わせる） */
const TRANSPOSED_NAME_MIN = 96;
const TRANSPOSED_NAME_MAX = 280;

/**
 * Canvas に表を描くグリッド。DOM のセルは作らず、見えている範囲だけを毎フレーム描く。
 * スクロールはブラウザの要素の高さの上限（Chrome で約3,300万px）を避けるため、
 * 位置の計算もスクロールバーも自前で行う。左から frozenColumns 列は横にスクロールしない。
 * 一番下に空の行、右端に空の列をいつも出し、そこへ入力すると行や列が増える
 * （行番号 rowCount・列番号 columns.length が、その空の行・列）。
 */
export class GridView {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cache: RowCache;
  private readonly editor: CellEditor;
  private readonly resizeObserver: ResizeObserver;
  /** 入力欄などを置く層。表示倍率に合わせて拡大・縮小する（中の位置は倍率 1 のときの座標で決める） */
  private readonly overlay: HTMLDivElement;
  /** 表示倍率。width・height や位置の計算はすべて倍率 1 のときの単位で行い、描くときに拡大する */
  private zoom = 1;
  private table: TableInfo | null = null;
  /** 空の行・列を含めた行数・列数 */
  private rows = 0;
  private cols = 0;
  private widths: number[] = [];
  /** マウスを乗せている見出しの列（なければ -1）と、並べ替えのボタンの上か */
  private hoverCol = -1;
  private hoverButton: HeaderButton | null = null;
  /** 列の幅に入りきらない文字を「…」で省略する（結果を覚えておく） */
  private fitter = new TextFitter();
  /** 表が広くなったときに残した、右の端より先のスクロール位置（0 ならない）。左へスクロールすると詰まる */
  private slackX = 0;
  /**
   * 右のパネルの数式の欄で打っている途中に、表の列（col）を押したときに呼ぶ。列名を入れたら（押したことを使ったら）true。
   * false なら、ふつうに押したことにする。数式の欄にカーソルがないときは null
   */
  columnPicker: ((col: number) => boolean) | null = null;
  /** マウスを乗せている集計行の列（なければ -1）。集計を選んでいない列なら、薄く「集計」と出す */
  private summaryHoverCol = -1;
  /** マウスを乗せているセルに出している説明（リンクの行き先か、計算できない理由） */
  private hoverLink: string | null = null;
  /** 選んだ範囲の右下のつまみの中心（入れ物の中の座標）。描いていなければ null */
  private fillHandle: { x: number; y: number } | null = null;
  /** Mac の Ctrl+クリックでリンクを開いたとき、続けて来る右クリックのメニューを出さない */
  private suppressMenu = false;
  private offsets: Float64Array = new Float64Array(1);
  /** 横にスクロールする列だけの位置（先頭を 0 にしたもの） */
  private scrollOffsets: Float64Array = new Float64Array(1);
  private frozen = 0;
  private frozenWidth = 0;
  /** 選択肢の列の、選択肢の名前 → 色の名前（実際の色は描くときに今の画面の色から取る） */
  private chipColors: (Map<string, ChoiceColor> | null)[] = [];
  /** 「グループ化」列が、その設定の列の中で左から何番目か（設定していない列は -1） */
  private repeatRank: number[] = [];
  private rowNumberWidth = 48;
  private width = 0;
  private height = 0;
  private scrollX = 0;
  private scrollY = 0;
  private frame = 0;
  private drag: Drag | null = null;
  private sel: Selection = single(0, 0);
  /** Tab で右へ入力していったときの、始めの列（Enter で次の行のその列へ戻る） */
  private tabRun: { originCol: number; at: Cell } | null = null;
  /**
   * 最後の行の Enter で足すのを頼んだあとの行数（足し終わった表が届くまで）。届く前に続けて Enter を押しても、
   * 足した行の続きに足していけるよう、選んだセルを先に新しい行へ動かしておく（0 なら頼んでいない）
   */
  private appendedRows = 0;
  private readonly frameListeners = new Set<(info: FrameInfo) => void>();
  /** 検索で見つけたセル（行の順）と、今の1件の番号（なければ -1） */
  private found: FindMarks | null = null;
  /**
   * 行と列を入れ替えた表示か。見せ方だけを変え、データ・選択（元の表の行と列の番号のまま）は変えない。
   * このあいだは読み取りのみ（選ぶ・コピーする・探すだけ）
   */
  private transposed = false;
  /** 行と列を入れ替えた表示の、左の列名の欄の幅 */
  private nameWidth = TRANSPOSED_NAME_MIN;

  constructor(
    private readonly container: HTMLElement,
    private readonly actions: GridActions,
  ) {
    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("role", "grid");
    this.canvas.setAttribute("aria-label", msg.grid.table);
    this.canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;outline:none;touch-action:none";
    container.appendChild(this.canvas);
    const ctx = this.canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error(msg.grid.noCanvas);
    this.ctx = ctx;
    this.cache = new RowCache(noRows, () => this.invalidate());
    this.overlay = document.createElement("div");
    this.overlay.className = "grid-overlay";
    container.appendChild(this.overlay);
    this.editor = new CellEditor(this.overlay, this.editorHost);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    document.fonts?.addEventListener("loadingdone", this.onFontsLoaded);
    this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
    // キーボードの入力先（入力欄）からフォーカスを外さない
    this.canvas.addEventListener("mousedown", (e) => e.preventDefault());
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerleave", this.onPointerLeave);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("pointercancel", this.onPointerUp);
    this.canvas.addEventListener("dblclick", this.onDoubleClick);
    this.canvas.addEventListener("contextmenu", this.onContextMenu);
    this.resize();
  }

  /**
   * 表示するテーブルを変える。同じテーブルの新しい情報（編集のあと）なら、
   * スクロール位置と選択を保ち、値を取り直す（届くまでは古い値を見せる）。
   */
  setTable(table: TableInfo | null): void {
    const prev = this.table;
    const sameTable = prev !== null && table !== null && prev.id === table.id;
    // 同じテーブルの古い情報（編集の返事より先に作られ、React の再描画であとから届いたもの）は使わない。
    // 使うと、増えた行が減ったように見え、選んだセルが上へ戻されて次の入力が上の行に入ってしまう
    if (sameTable && table.revision < prev.revision) return;
    this.table = table;
    const fetch: FetchRows = table ? (start, count) => this.actions.fetchRows(table.id, start, count) : noRows;
    if (!sameTable) {
      this.found = null;
      this.scrollX = 0;
      this.scrollY = 0;
      this.slackX = 0;
      this.sel = single(0, 0);
      this.editor.cancel();
      this.cache.reset(fetch);
    } else {
      // 列が同じか、右に足しただけなら、取り置いた値を見せたまま取り直す
      const keepsColumns =
        prev.columns.length <= table.columns.length && prev.columns.every((c, i) => c.id === table.columns[i]!.id);
      // 絞り込み直したら、行の並びがまるごと変わるので、古い行を見せずに取り直す
      const refiltered = prev.filter?.version !== table.filter?.version;
      if (keepsColumns && !refiltered) this.cache.invalidate();
      else this.cache.reset(fetch);
      // 入力中の列が消えたり入れ替わったりしたら入力をやめる
      // （右端の空の列への入力で、その位置に列ができたときは続ける）
      const active = prev.columns[this.sel.anchor.col];
      if (this.editor.isEditing && active && active.id !== table.columns[this.sel.anchor.col]?.id) this.editor.cancel();
    }
    this.rows = table ? table.rowCount + 1 : 0;
    this.cols = table ? table.columns.length + 1 : 0;
    this.layoutColumns();
    this.ctx.font = theme.font;
    // 絞り込み中は、絞り込む前の行番号を出すので、全部の行数で幅を決める
    this.measureRowNumbers();
    // 行や列が減ってはみ出したら収める（画面側にも知らせる）
    if (!sameTable || !table || table.rowCount >= this.appendedRows) this.appendedRows = 0;
    if (table) {
      const [rows, cols] = this.selectableSize();
      this.setSelection(clampSelection(this.sel, Math.max(rows, this.appendedRows), cols), sameTable);
    }
    this.scrollTo(this.scrollX, this.scrollY);
    this.invalidate();
  }

  /** 行番号の欄の幅（いちばん大きい行番号が入る幅） */
  private measureRowNumbers(): void {
    const table = this.table;
    this.ctx.font = theme.font;
    // 絞り込み中は、絞り込む前の行番号を出すので、全部の行数で幅を決める
    const digits = (table?.filter?.totalRows ?? table?.rowCount ?? 0).toLocaleString("ja-JP");
    this.rowNumberWidth = Math.max(48, Math.ceil(this.ctx.measureText(digits).width) + theme.cellPaddingX * 2);
  }

  /** アプリに入れたフォント（Noto Sans Mono）を読み込み終えたら、測り直して描き直す（読み込む前はほかのフォントで描いているため） */
  private readonly onFontsLoaded = (): void => {
    this.measureRowNumbers();
    this.invalidate();
  };

  /** 検索で見つけたセルを塗る（null なら消す）。rows は行の順に並んでいること */
  setFindMarks(marks: FindMarks | null): void {
    this.found = marks;
    this.invalidate();
  }

  /** 描画のたびに呼ばれる（性能の計測とテストに使う） */
  onFrame(listener: (info: FrameInfo) => void): () => void {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  }

  scrollTo(x: number, y: number): void {
    const nextX = clamp(x, 0, maxScroll(this.horizontalExtent(), this.scrollViewWidth()));
    // 右の空きは、左へスクロールした分だけ詰める（右へは今より先に進まない）
    if (this.slackX > 0) this.slackX = nextX + this.scrollViewWidth() > this.scrollContentWidth() ? Math.min(this.slackX, nextX) : 0;
    const nextY = clamp(y, 0, maxScroll(this.contentHeight(), this.bodyHeight()));
    if (nextX === this.scrollX && nextY === this.scrollY) return;
    this.scrollX = nextX;
    this.scrollY = nextY;
    this.invalidate();
  }

  get scrollPosition(): { x: number; y: number } {
    return { x: this.scrollX, y: this.scrollY };
  }

  get selection(): Selection {
    return this.sel;
  }

  /** 選択中の範囲（終わりは含まない） */
  get selectedRange(): CellRange {
    return rangeOf(this.sel);
  }

  select(selection: Selection): void {
    if (!this.table) return;
    this.appendedRows = 0;
    const [rows, cols] = this.selectableSize();
    this.setSelection(clampSelection(selection, rows, cols));
    this.reveal(this.sel.focus);
  }

  /**
   * colStart 列目から colEnd 列目の手前までの列全体を選ぶ（見出しを押したときと同じ選び方）。スクロールの位置は動かさない。
   * 並べ替えや「グループ化」のあとに、どの列に対して行ったかが分かるように使う
   */
  selectColumns(colStart: number, colEnd = colStart + 1): void {
    if (!this.table) return;
    const last = Math.max(colStart, colEnd - 1);
    this.setSelection(clampSelection({ anchor: { row: 0, col: colStart }, focus: { row: this.lastDataRow(), col: last } }, this.rows, this.cols));
  }

  /** 選んだ範囲をクリップボードへ（cut なら値を消す） */
  copySelection(cut: boolean): void {
    if (!this.table) return;
    if (cut && this.locked) {
      this.actions.readOnlyBlocked?.();
      return;
    }
    this.actions.copyCells(this.table.id, rangeOf(this.sel), cut, this.transposed);
  }

  /** 値を変えられないか（行と列を入れ替えた表示か、読み取り専用のテーブル） */
  private get locked(): boolean {
    return this.transposed || this.table?.readOnly === true;
  }

  /** 行と列を入れ替えた表示か */
  get isTransposed(): boolean {
    return this.transposed;
  }

  /**
   * 行と列を入れ替えた表示にする・やめる。データと選択はそのままで、見せ方だけを変える。
   * 入れ替えたあいだは読み取りのみなので、一番下の空の行・右端の空の列は出さない（選んでいれば値のあるところへ戻す）
   */
  /** 画面の言語を変えたあと：読み上げの名前を入れ直し、描き直す */
  applyLabels(): void {
    this.canvas.setAttribute("aria-label", this.transposed ? msg.grid.tableTransposed : msg.grid.table);
    this.canvas.removeAttribute("title");
    this.editor.applyLabels();
    this.invalidate();
  }

    setTransposed(on: boolean): void {
    if (on === this.transposed) return;
    this.editor.cancel();
    this.transposed = on;
    this.drag = null;
    this.hoverCol = -1;
    this.hoverButton = null;
    this.canvas.removeAttribute("title");
    this.canvas.style.cursor = "default";
    this.canvas.setAttribute("aria-label", on ? msg.grid.tableTransposed : msg.grid.table);
    this.scrollX = 0;
    this.scrollY = 0;
    if (this.table) {
      const [rows, cols] = this.selectableSize();
      this.setSelection(clampSelection(this.sel, rows, cols));
      this.reveal(this.sel.focus);
    }
    this.invalidate();
  }

  /** 選べる行と列の数（入れ替えた表示では、一番下の空の行・右端の空の列を除く） */
  private selectableSize(): [number, number] {
    const table = this.table;
    if (!table || !this.transposed) return [this.rows, this.cols];
    return [Math.max(1, table.rowCount), Math.max(1, table.columns.length)];
  }

  /** タブ区切りのテキストを、選んだセルを起点に貼り付ける */
  pasteText(text: string): void {
    this.editorHost.paste(text);
  }

  /** セルの位置（キャンバスの左上からの CSS px。入れ替えた表示でも、見えている位置）。見えていなければ null。テスト用 */
  cellBox(row: number, col: number): { x: number; y: number; width: number; height: number } | null {
    const rect = this.cellRect(row, col);
    if (!rect) return null;
    const z = this.zoom;
    return { x: rect.x * z, y: rect.y * z, width: rect.w * z, height: rect.h * z };
  }

  /** 右下のつまみの中心（キャンバスの左上からの CSS px）。出ていなければ null。テスト用 */
  get fillHandlePoint(): { x: number; y: number } | null {
    const h = this.fillHandle;
    return h && { x: h.x * this.zoom, y: h.y * this.zoom };
  }

  /** 取り置いた表示用の値（テスト用） */
  cellText(row: number, col: number): string | undefined {
    return this.cache.getCell(row, col);
  }

  /** 計算列のセルが計算できなかった理由（なければ null）。テスト用 */
  cellError(row: number, col: number): string | null {
    return this.cache.getError(row, col);
  }

  /** セルに描いている文字（改行は「↵」）。テスト用 */
  cellDrawnText(row: number, col: number): string | undefined {
    const value = this.cache.getCell(row, col);
    return value === undefined ? undefined : oneLine(value);
  }

  /** セルに見えている文字（列の幅に入りきらなければ「…」で省略したもの。真偽値・選択肢の列は除く）。テスト用 */
  cellShownText(row: number, col: number): string | undefined {
    const value = this.cache.getCell(row, col);
    const w = this.widths[col];
    if (value === undefined || w === undefined) return undefined;
    this.ctx.font = theme.font;
    return this.fitter.fit(this.ctx, oneLine(value), w - theme.cellPaddingX * 2);
  }

  /**
   * 見出しのボタンの位置（倍率 1 のときの座標）。値のある列で、幅が足りるときだけ。どちらも列番号の帯に置き、
   * 絞り込みは左端、並べ替えは右端（列番号は真ん中のまま動かさない）。見せるかどうかは headerButtonShown で決める
   */
  private headerButtonRect(col: number, button: HeaderButton): { x: number; y: number; size: number } | null {
    const table = this.table;
    const w = this.widths[col];
    if (!table || col >= table.columns.length || w === undefined) return null;
    if (button === "filter") {
      if (w < SORT_MIN_WIDTH) return null;
      return {
        x: this.columnX(col) + SORT_MARGIN,
        y: (theme.columnNumberHeight - FILTER_BUTTON) / 2,
        size: FILTER_BUTTON,
      };
    }
    if (w < SORT_MIN_WIDTH) return null;
    return {
      x: this.columnX(col) + w - (SORT_MARGIN + SORT_BUTTON),
      y: (theme.columnNumberHeight - SORT_BUTTON) / 2,
      size: SORT_BUTTON,
    };
  }

  /**
   * 見出しのボタンを見せるか：マウスを乗せた列と選んでいるセルの列はどちらも。ほかに、並べ替えは最後に並べ替えた列。
   */
  private headerButtonShown(col: number, button: HeaderButton): boolean {
    const meta = this.table?.columns[col];
    if (!meta) return false;
    if (col === this.hoverCol || col === this.sel.anchor.col) return true;
    if (button === "filter") return this.isFiltered(col);
    return button === "sort" ? sortKeyOf(this.table!.sorted, meta.id) !== null : !!meta.hideRepeats;
  }

  /** 列に絞り込みの条件があるか */
  private isFiltered(col: number): boolean {
    const id = this.table?.columns[col]?.id;
    return !!id && !!this.table!.filter?.conditions.some((f) => f.columnId === id);
  }

  /** 左の行番号に出す文字（絞り込み中は絞り込む前の番号）。まだ届いていなければ空。テスト用 */
  rowLabel(row: number): string {
    const table = this.table;
    if (!table || row >= table.rowCount) return "+";
    const n = table.filter ? this.cache.getRowNumber(row) : row + 1;
    return n === undefined ? "" : n.toLocaleString("ja-JP");
  }

  /** 絞り込みのボタンの表示：hidden（見せない）・off・on（条件がある）。テスト用 */
  filterButtonState(col: number): "hidden" | "off" | "on" {
    if (!this.headerButtonBox(col, "filter")) return "hidden";
    return this.isFiltered(col) ? "on" : "off";
  }

  /** 列の見出しの、画面（ビューポート）上の位置。絞り込みの欄を出す場所に使う。見えていなければ null */
  headerScreenRect(col: number): { left: number; top: number; right: number; bottom: number } | null {
    const w = this.widths[col];
    if (!this.table || w === undefined || this.transposed) return null;
    const box = this.canvas.getBoundingClientRect();
    const z = this.zoom;
    const x = Math.max(this.columnX(col), this.rowNumberWidth);
    const right = Math.min(this.columnX(col) + w, this.width);
    if (right <= x) return null;
    return { left: box.left + x * z, top: box.top, right: box.left + right * z, bottom: box.top + theme.headerHeight * z };
  }

  /** 見出しのボタンの位置（キャンバスの左上からの CSS px）。見えていなければ null。テスト用 */
  headerButtonBox(col: number, button: HeaderButton): { x: number; y: number; width: number; height: number } | null {
    const rect = this.headerButtonRect(col, button);
    if (!rect || !this.headerButtonShown(col, button)) return null;
    const z = this.zoom;
    return { x: rect.x * z, y: rect.y * z, width: rect.size * z, height: rect.size * z };
  }

  /** 並べ替えのボタンの位置。テスト用 */
  sortButtonBox(col: number): { x: number; y: number; width: number; height: number } | null {
    return this.headerButtonBox(col, "sort");
  }

  /** 並べ替えのボタンの表示：hidden（見せない）・idle（並べ替えていない）・asc・desc。テスト用 */
  sortButtonState(col: number): "hidden" | "idle" | "asc" | "desc" {
    if (!this.headerButtonBox(col, "sort")) return "hidden";
    return sortKeyOf(this.table!.sorted, this.table!.columns[col]!.id)?.direction ?? "idle";
  }


  /**
   * 「グループ化」列で、このセルの値をその行に描かないか（上の行と同じ値で、選んでいるセルでもない）。
   * 画面の一番上にかかっているまとまりの値は、stickyRepeat の位置に1つだけ描く
   */
  isRepeatHidden(row: number, col: number): boolean {
    const rank = this.repeatRank[col] ?? -1;
    if (rank < 0 || !this.cache.isRepeat(row, rank)) return false;
    return !(row === this.sel.anchor.row && col === this.sel.anchor.col);
  }

  /** 「グループ化」列で、この行の上の横線を引かないか（上の行と同じ値のまとまりの途中）。テスト用 */
  isRowLineMerged(row: number, col: number): boolean {
    const rank = this.repeatRank[col] ?? -1;
    return rank >= 0 && row > 0 && row < (this.table?.rowCount ?? 0) && this.cache.isRepeat(row, rank);
  }

  /**
   * 「グループ化」列で、画面の一番上にかかっている行（その行の値は、まとまりの値と同じ）と、
   * その値を描く位置（行の上端の y）。値はまとまりの上の端に貼り付き、まとまりの最後の行が上へ抜けるときは一緒に押し上げられる
   * （スマートフォンの連絡先の「あ」「か」の見出しと同じ動き。一番上の行が入れ替わるたびに値が飛び移らないように）。
   * 隠す列でなければ null
   */
  stickyRepeat(col: number): { row: number; y: number } | null {
    const rank = this.repeatRank[col] ?? -1;
    if (rank < 0 || this.rows === 0) return null;
    const rowH = theme.rowHeight;
    const row = Math.min(Math.floor(this.scrollY / rowH), this.rows - 1);
    // まとまりの最後の行：下へ見ていき、上の行と値が変わる行の1つ手前（画面の外まで続くなら、押し上げない）
    const lastVisible = Math.min(this.rows, row + Math.ceil(this.bodyHeight() / rowH) + 1);
    let end = -1;
    for (let r = row + 1; r < lastVisible; r++) {
      if (!this.cache.isRepeat(r, rank)) {
        end = r - 1;
        break;
      }
    }
    const top = theme.headerHeight;
    return { row, y: end < 0 ? top : Math.min(top, this.rowTop(end)) };
  }

  get zoomLevel(): number {
    return this.zoom;
  }

  /** 表示倍率を変える（ZOOM_MIN〜ZOOM_MAX）。スクロール位置（左上の行・列）は保つ */
  setZoom(zoom: number): void {
    const next = clampZoom(zoom);
    if (next === this.zoom) return;
    this.zoom = next;
    this.overlay.style.transform = next === 1 ? "" : `scale(${next})`;
    this.overlay.style.width = `${100 / next}%`;
    this.overlay.style.height = `${100 / next}%`;
    this.resize();
    this.actions.zoomChanged?.(next);
  }

  /** 入力中のセルがあれば確定する。型に合わず確定できなければ false（入力欄に理由が出る） */
  /**
   * 列名を描いている場所の、画面（ビューポート）上の位置。列名をその場で変える入力欄を重ねるのに使う。
   * 列が見えていなければ（横にスクロールして外れた、固定した列の下に隠れたなど）null
   */
  columnNameRect(col: number): { left: number; top: number; width: number; height: number; zoom: number } | null {
    // col が列の数と同じなら、右端の空の列（見出しの Tab で移ってきて、名前を入れたら列を足す）
    if (!this.table || col > this.table.columns.length || this.transposed) return null;
    const x = this.columnX(col);
    const w = this.widths[col]!;
    const left = this.rowNumberWidth + (col < this.frozen ? 0 : this.frozenWidth);
    const right = this.rowNumberWidth + this.bodyWidth();
    if (x < left - 1 || x + w > right + 1) return null;
    const box = this.canvas.getBoundingClientRect();
    const z = this.zoom;
    // 列名は列番号の帯の下の段の真ん中に、型のアイコンの右から描いている。入力欄もアイコンの右に重ねる
    const top = theme.columnNumberHeight + (theme.headerHeight - theme.columnNumberHeight - 22) / 2;
    return {
      left: box.left + (x + TYPE_ICON_SPACE) * z,
      top: box.top + top * z,
      width: (w - TYPE_ICON_SPACE) * z,
      height: 22 * z,
      zoom: z,
    };
  }

  /** 列が見えるように横にスクロールする */
  revealColumn(col: number): void {
    if (this.transposed) this.reveal({ row: Math.min(this.sel.anchor.row, Math.max(0, (this.table?.rowCount ?? 1) - 1)), col });
    else this.scrollTo(this.revealX(col), this.scrollY);
  }

  /**
   * セルに値を入れる（右のパネルから）。row が行数と同じなら一番下の空の行、columnId が null なら右端の空の列への入力。
   * 入れたセルが今の表にあれば、描き直す
   */
  async setCellText(tableId: string, row: number, columnId: string | null, text: string): Promise<CommitResult> {
    const before = this.table;
    if (!before || before.id !== tableId) return { ok: false, message: msg.grid.tableChanged };
    const col = columnId === null ? before.columns.length : before.columns.findIndex((c) => c.id === columnId);
    if (col < 0) return { ok: false, message: msg.grid.columnMissing };
    const result = await this.actions.setCell(tableId, row, columnId, text, false);
    if (!result.ok) return result;
    if (result.table && this.table?.id === result.table.id) this.setTable(result.table);
    if (this.table?.id === tableId) this.patchCell(row, col, result.display);
    return { ok: true };
  }

  commitEdit(): Promise<boolean> {
    return this.editor.commit("none");
  }

  /** セルに入力中か */
  get isEditing(): boolean {
    return this.editor.isEditing;
  }

  /** 入力中のセルの、カーソルの位置に文字を差し込む（入力中でなければ何もしない） */
  insertText(text: string): void {
    if (this.editor.isEditing) this.editor.insertText(text);
  }

  /** 画面の色（明るい・暗い）を変えたあとに、新しい色で描き直す */
  redraw(): void {
    this.invalidate();
  }

  /** キーボードの入力先にフォーカスを移す */
  focus(): void {
    this.editor.focus();
  }

  destroy(): void {
    document.fonts?.removeEventListener("loadingdone", this.onFontsLoaded);
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.editor.destroy();
    this.canvas.remove();
    this.overlay.remove();
    this.frameListeners.clear();
  }

  // ---- 寸法 ----

  private layoutColumns(): void {
    const columns = this.table?.columns ?? [];
    this.widths = columns.map((c) => c.width);
    this.chipColors = columns.map((c) =>
      c.type === "choice" ? new Map(c.options.map((o) => [o.label, o.color])) : null,
    );
    let rank = 0;
    this.repeatRank = columns.map((c) => (c.hideRepeats ? rank++ : -1));
    if (this.table) {
      this.widths.push(GHOST_WIDTH);
      this.chipColors.push(null);
      this.repeatRank.push(-1);
    }
    this.frozen = Math.min(this.table?.frozenColumns ?? 0, columns.length);
    this.updateOffsets();
    // 入れ替えた表示の、左の列名の欄の幅（型のアイコンと、いちばん長い列名が入る幅）
    this.ctx.font = theme.headerFont;
    let longest = 0;
    for (const c of columns) longest = Math.max(longest, this.ctx.measureText(c.name).width);
    this.ctx.font = theme.font;
    this.nameWidth = clamp(Math.ceil(longest) + theme.cellPaddingX * 2 + TYPE_ICON_SPACE, TRANSPOSED_NAME_MIN, TRANSPOSED_NAME_MAX);
  }

  private updateOffsets(): void {
    this.offsets = columnOffsets(this.widths);
    this.frozenWidth = this.offsets[this.frozen]!;
    this.scrollOffsets = columnOffsets(this.widths.slice(this.frozen));
  }

  // 入れ替えた表示では、横に元の行（1件ずつ同じ幅）、縦に元の列（行の高さ）が並ぶ。
  // 上の帯に行番号、左の欄に型のアイコンと列名を出す。固定した列・空の行と列はない

  /** 上の見出しの高さ（入れ替えた表示では、行番号の帯） */
  private topHeight(): number {
    return this.transposed ? theme.rowHeight : theme.headerHeight;
  }

  /** 左の欄の幅（入れ替えた表示では、列名の欄） */
  private leftWidth(): number {
    return this.transposed ? this.nameWidth : this.rowNumberWidth;
  }

  private contentHeight(): number {
    if (this.transposed) return (this.table?.columns.length ?? 0) * theme.rowHeight;
    return this.rows * theme.rowHeight;
  }

  /**
   * 横にスクロールできる幅。表が広くなって右の端より先までスクロールしていたときは、その位置までを含める
   * （右のパネルを閉じたときなどに、表が左右に動かないように。右に空いた分は空白で見せる）
   */
  private horizontalExtent(): number {
    return Math.max(this.scrollContentWidth(), this.slackX + this.scrollViewWidth());
  }

  private scrollContentWidth(): number {
    if (this.transposed) return (this.table?.rowCount ?? 0) * TRANSPOSED_CELL_WIDTH;
    return this.scrollOffsets[this.scrollOffsets.length - 1]!;
  }

  private bodyWidth(): number {
    return Math.max(0, this.width - this.leftWidth() - theme.scrollbarSize);
  }

  /** 横にスクロールする部分の幅 */
  private scrollViewWidth(): number {
    return this.transposed ? this.bodyWidth() : Math.max(0, this.bodyWidth() - this.frozenWidth);
  }

  private bodyHeight(): number {
    return Math.max(0, this.height - this.topHeight() - this.summaryHeight() - theme.scrollbarSize);
  }

  /** 表の下の集計行の高さ（いつも出す。入れ替えた表示では出さない） */
  private summaryHeight(): number {
    return !this.transposed && this.table ? theme.rowHeight : 0;
  }

  /** 集計行のマウスを乗せている列を変える（変わったら描き直す） */
  private setSummaryHover(col: number): void {
    if (col === this.summaryHoverCol) return;
    this.summaryHoverCol = col;
    this.invalidate();
  }

  private verticalTrack(): { start: number; length: number } {
    return { start: this.topHeight(), length: this.bodyHeight() };
  }

  private horizontalTrack(): { start: number; length: number } {
    const start = this.transposed ? this.nameWidth : this.rowNumberWidth + this.frozenWidth;
    return { start, length: this.scrollViewWidth() };
  }

  /** 入れ替えた表示で、元の行 row の左端・元の列 col の上端の画面上の位置 */
  private transposedX(row: number): number {
    return this.nameWidth + row * TRANSPOSED_CELL_WIDTH - this.scrollX;
  }

  private transposedY(col: number): number {
    return theme.rowHeight + col * theme.rowHeight - this.scrollY;
  }

  private verticalThumb(): Thumb | null {
    return scrollbarThumb(this.contentHeight(), this.bodyHeight(), this.scrollY, this.verticalTrack().length, theme.minThumb);
  }

  private horizontalThumb(): Thumb | null {
    return scrollbarThumb(
      this.horizontalExtent(),
      this.scrollViewWidth(),
      this.scrollX,
      this.horizontalTrack().length,
      theme.minThumb,
    );
  }

  /** 列の左端の画面上の位置 */
  private columnX(col: number): number {
    const left = this.rowNumberWidth;
    if (col < this.frozen) return left + this.offsets[col]!;
    return left + this.offsets[col]! - this.scrollX;
  }

  private rowTop(row: number): number {
    return theme.headerHeight + row * theme.rowHeight - this.scrollY;
  }

  /** セルの画面上の位置。固定していない列が固定列の下に隠れていれば null */
  private cellRect(row: number, col: number): Rect | null {
    if (this.transposed) {
      const table = this.table;
      if (!table || row >= table.rowCount || col >= table.columns.length) return null;
      const x = this.transposedX(row);
      const y = this.transposedY(col);
      const w = TRANSPOSED_CELL_WIDTH;
      const h = theme.rowHeight;
      const top = this.topHeight();
      if (x + w <= this.nameWidth || x >= this.nameWidth + this.bodyWidth() || y + h <= top || y >= top + this.bodyHeight()) return null;
      return { x, y, w, h };
    }
    if (!this.table || row >= this.rows || col >= this.cols) return null;
    const x = this.columnX(col);
    const w = this.widths[col]!;
    const y = this.rowTop(row);
    const left = this.rowNumberWidth + (col < this.frozen ? 0 : this.frozenWidth);
    const right = this.rowNumberWidth + this.bodyWidth();
    if (x + w <= left || x >= right || y + theme.rowHeight <= theme.headerHeight || y >= theme.headerHeight + this.bodyHeight()) {
      return null;
    }
    return { x, y, w, h: theme.rowHeight };
  }

  private resize(): void {
    const rect = this.container.getBoundingClientRect();
    // 狭くなる前に選んだセルが見えていたか（狭くなって右に隠れたら、見えるところまでスクロールする）
    const wasShown = !this.transposed && this.table !== null && this.anchorShownX();
    const before = this.width;
    const dpr = window.devicePixelRatio || 1;
    const cssWidth = Math.max(0, Math.floor(rect.width));
    const cssHeight = Math.max(0, Math.floor(rect.height));
    // 表示倍率の分だけ、倍率 1 の単位での広さを変える
    this.width = cssWidth / this.zoom;
    this.height = cssHeight / this.zoom;
    this.canvas.width = Math.floor(cssWidth * dpr);
    this.canvas.height = Math.floor(cssHeight * dpr);
    this.ctx.setTransform(dpr * this.zoom, 0, 0, dpr * this.zoom, 0, 0);
    // 広くなっても、横のスクロール位置は変えない（右に空いた分は空白で見せ、左へスクロールすれば詰まる。
    // 右のパネルを閉じたときに表が左右に動かないように。2026-12-09 に開発者が決めた）
    if (!this.transposed && this.width > before && this.scrollX > maxScroll(this.scrollContentWidth(), this.scrollViewWidth())) {
      this.slackX = this.scrollX;
    }
    this.scrollTo(this.scrollX, this.scrollY);
    // 狭くなって選んだセルが右に隠れたら（右のパネルを開いたときなど）、見えるところまでスクロールする
    if (wasShown && this.width < before && !this.anchorShownX()) this.reveal(this.sel.anchor);
    this.invalidate(true);
  }

  /** 選んだセル（起点）の列が、横に全部見えているか（固定した列はいつも見えている） */
  private anchorShownX(): boolean {
    const col = this.sel.anchor.col;
    if (col < this.frozen) return true;
    const w = this.widths[col];
    if (w === undefined) return true;
    const x = this.columnX(col);
    return x >= this.rowNumberWidth + this.frozenWidth && x + w <= this.width - theme.scrollbarSize;
  }

  // ---- 選択 ----

  private setSelection(selection: Selection, notify = true): void {
    const changed =
      selection.anchor.row !== this.sel.anchor.row ||
      selection.anchor.col !== this.sel.anchor.col ||
      selection.focus.row !== this.sel.focus.row ||
      selection.focus.col !== this.sel.focus.col;
    this.sel = selection;
    if (changed && notify) this.actions.selectionChanged?.(selection);
    this.invalidate();
  }

  /** セルが見えるところまでスクロールする */
  private reveal(cell: Cell): void {
    if (this.transposed) {
      // 元の行は横、元の列は縦に並ぶ
      const cw = TRANSPOSED_CELL_WIDTH;
      const rowH = theme.rowHeight;
      let x = this.scrollX;
      const left = cell.row * cw;
      if (left < x) x = left;
      else if (left + cw > x + this.bodyWidth()) x = left + cw - this.bodyWidth();
      let y = this.scrollY;
      const top = cell.col * rowH;
      if (top < y) y = top;
      else if (top + rowH > y + this.bodyHeight()) y = top + rowH - this.bodyHeight();
      this.scrollTo(x, y);
      return;
    }
    const rowH = theme.rowHeight;
    let y = this.scrollY;
    const top = cell.row * rowH;
    if (top < y) y = top;
    else if (top + rowH > y + this.bodyHeight()) y = top + rowH - this.bodyHeight();
    this.scrollTo(this.revealX(cell.col), y);
  }

  /** 列 col が見える横のスクロール位置 */
  private revealX(col: number): number {
    let x = this.scrollX;
    if (col >= this.frozen && col < this.widths.length) {
      const start = this.offsets[col]! - this.frozenWidth;
      const end = start + this.widths[col]!;
      if (start < x) x = start;
      else if (end > x + this.scrollViewWidth()) x = Math.min(start, end - this.scrollViewWidth());
    }
    return x;
  }

  /** 選択を動かす。toData なら、値の入る範囲（空の行・列の手前）までで止める（Ctrl+矢印など） */
  private moveSelection(dRow: number, dCol: number, extend: boolean, toData = false): void {
    const table = this.table;
    if (!table) return;
    // 入れ替えた表示では、空の行・列へは動かない
    if (this.transposed) toData = true;
    const rows = toData ? Math.max(1, table.rowCount) : this.rows;
    const cols = toData ? Math.max(1, table.columns.length) : this.cols;
    this.setSelection(move(this.sel, dRow, dCol, extend, rows, cols));
    this.reveal(this.sel.focus);
  }

  /** Tab で横へ動く。続けて Tab で動いているあいだは、始めの列を覚えておく */
  private tabMove(dCol: number): void {
    const { anchor } = this.sel;
    const continuing = this.tabRun !== null && this.tabRun.at.row === anchor.row && this.tabRun.at.col === anchor.col;
    const originCol = continuing ? this.tabRun!.originCol : anchor.col;
    this.moveSelection(0, dCol, false);
    this.tabRun = { originCol, at: { ...this.sel.anchor } };
  }

  /** Tab で横へ入力してきたあとの Enter なら、次の行の始めの列へ移る。移ったら true */
  private returnFromTabRun(): boolean {
    const run = this.tabRun;
    this.tabRun = null;
    const { anchor } = this.sel;
    if (!run || run.at.row !== anchor.row || run.at.col !== anchor.col) return false;
    this.setSelection(single(Math.min(anchor.row + 1, this.rows - 1), run.originCol));
    this.reveal(this.sel.anchor);
    return true;
  }

  /** 値の入る範囲の最後の行・列（空の表なら 0） */
  private lastDataRow(): number {
    return Math.max(0, (this.table?.rowCount ?? 0) - 1);
  }

  private lastDataCol(): number {
    return Math.max(0, (this.table?.columns.length ?? 0) - 1);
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
    // つまみの位置はここで1回だけ消す（固定した列とスクロールする列を分けて描くので、描くごとに消すと、先に描いた側の位置がなくなる）
    this.fillHandle = null;
    const table = this.table;
    if (!table || width === 0 || height === 0) {
      this.editor.reposition();
      return;
    }
    if (this.transposed) {
      const missing = this.drawTransposed();
      this.drawScrollbars();
      this.editor.reposition();
      const info: FrameInfo = { missingCells: missing, drawMs: performance.now() - started };
      for (const listener of this.frameListeners) listener(info);
      return;
    }

    const headerH = theme.headerHeight;
    const left = this.rowNumberWidth;
    const bodyW = this.bodyWidth();
    const bodyH = this.bodyHeight();
    const rows = visibleRows(this.scrollY, bodyH, theme.rowHeight, this.rows);
    const scrolled = visibleColumns(this.scrollOffsets, this.scrollX, this.scrollViewWidth());
    const scrollCols = { first: scrolled.first + this.frozen, last: scrolled.last + this.frozen };
    const frozenCols = { first: 0, last: this.frozen };
    this.cache.prefetch(rows.first, rows.last, table.rowCount);
    const range = rangeOf(this.sel);
    const frozenRight = left + Math.min(this.frozenWidth, bodyW);

    let missing = 0;
    // 横にスクロールする部分、固定した部分の順に描く
    missing += this.drawRegion(scrollCols, rows, frozenRight, left + bodyW, range);
    if (this.frozen > 0) {
      ctx.fillStyle = c.background;
      ctx.fillRect(left, headerH, frozenRight - left, bodyH);
      missing += this.drawRegion(frozenCols, rows, left, frozenRight, range);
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
      ctx.fillRect(0, this.rowTop(r), left, theme.rowHeight);
    }
    ctx.font = theme.font;
    ctx.textBaseline = "middle";
    // 絞り込み中は、絞り込む前の行番号（1, 4, 9… と飛ぶ）を色を変えて出し、隠れた行があると分かるようにする
    ctx.fillStyle = table.filter ? c.filteredRowNumber : c.muted;
    ctx.textAlign = "right";
    for (let r = rows.first; r < rows.last; r++) {
      // 一番下の空の行は、番号の代わりに「+」
      const number = table.filter ? this.cache.getRowNumber(r) : r + 1;
      const label = r >= table.rowCount ? "+" : number === undefined ? "" : number.toLocaleString("ja-JP");
      ctx.fillText(label, left - theme.cellPaddingX, this.rowTop(r) + theme.rowHeight / 2);
    }
    ctx.restore();

    if (!this.transposed) {
      this.drawSummary(scrollCols, frozenRight, left + bodyW);
      if (this.frozen > 0) this.drawSummary(frozenCols, left, frozenRight);
      this.drawSummaryLabel();
    }

    // 見出し（上に固定）：列番号、列名と型
    ctx.fillStyle = c.headerBackground;
    ctx.fillRect(0, 0, width, headerH);
    const allRows = range.rowStart === 0 && range.rowEnd >= table.rowCount;
    this.drawHeaders(scrollCols, frozenRight, left + bodyW, range, allRows);
    if (this.frozen > 0) this.drawHeaders(frozenCols, left, frozenRight, range, allRows);

    // 見出しと行番号の境界線、固定した列の境界線
    ctx.strokeStyle = c.headerLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, headerH - 0.5);
    ctx.lineTo(width, headerH - 0.5);
    ctx.moveTo(left - 0.5, 0);
    ctx.lineTo(left - 0.5, headerH + bodyH + this.summaryHeight());
    ctx.stroke();
    if (this.frozen > 0) {
      ctx.strokeStyle = c.frozenLine;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(frozenRight - 1, 0);
      ctx.lineTo(frozenRight - 1, headerH + bodyH + this.summaryHeight());
      ctx.stroke();
      ctx.lineWidth = 1;
    }

    if (this.drag?.kind === "move" && this.drag.active) this.drawMoveOverlay(this.drag);

    this.drawScrollbars();
    this.editor.reposition();

    const info: FrameInfo = { missingCells: missing, drawMs: performance.now() - started };
    for (const listener of this.frameListeners) listener(info);
  }

  /** 列の範囲 cols を、画面の clipLeft から clipRight のあいだに描く。値が届いていないセルの数を返す */
  private drawRegion(
    cols: { first: number; last: number },
    rows: { first: number; last: number },
    clipLeft: number,
    clipRight: number,
    range: CellRange,
  ): number {
    const table = this.table!;
    const { ctx } = this;
    const c = theme.colors;
    const rowH = theme.rowHeight;
    const headerH = theme.headerHeight;
    const bodyH = this.bodyHeight();
    if (clipRight <= clipLeft || cols.last <= cols.first) return 0;
    let missing = 0;
    ctx.save();
    ctx.beginPath();
    ctx.rect(clipLeft, headerH, clipRight - clipLeft, bodyH);
    ctx.clip();

    this.drawStripes(cols, rows);
    this.drawFindMarks(cols, rows);

    // セルの値
    ctx.font = theme.font;
    ctx.textBaseline = "middle";
    // 一番下の空の行は値がない
    const dataRows = { first: rows.first, last: Math.min(rows.last, table.rowCount) };
    for (let col = cols.first; col < cols.last; col++) {
      const meta = table.columns[col];
      if (!meta) continue; // 右端の空の列
      const x = this.columnX(col);
      const w = this.widths[col]!;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, headerH, w, bodyH);
      ctx.clip();
      missing += this.drawColumnCells(meta, col, x, w, dataRows);
      ctx.restore();
    }

    // 罫線
    ctx.strokeStyle = c.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const lastX = Math.min(clipRight, this.columnX(cols.last - 1) + this.widths[cols.last - 1]!);
    const bottom = Math.min(headerH + bodyH, this.rowTop(rows.last));
    // 「グループ化」列では、隠している行（上の行と同じ値）の上の横線を引かない（結合したセルのように見せる）
    const merged: { col: number; rank: number; x0: number; x1: number }[] = [];
    for (let col = cols.first; col < cols.last; col++) {
      const rank = this.repeatRank[col] ?? -1;
      if (rank >= 0) merged.push({ col, rank, x0: this.columnX(col), x1: this.columnX(col) + this.widths[col]! });
    }
    for (let r = rows.first; r <= rows.last; r++) {
      const y = Math.round(this.rowTop(r)) + 0.5;
      if (y < headerH || y > headerH + bodyH) continue;
      let from = clipLeft;
      if (merged.length > 0 && r > 0 && r < table.rowCount) {
        for (const m of merged) {
          if (!this.cache.isRepeat(r, m.rank)) continue;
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
      const x = Math.round(this.columnX(col) + this.widths[col]!) - 0.5;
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
      const x0 = this.columnX(c0);
      const x1 = this.columnX(c1 - 1) + this.widths[c1 - 1]!;
      const y0 = this.rowTop(r0);
      const y1 = this.rowTop(r1);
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
    const { row, col } = this.sel.anchor;
    if (col >= cols.first && col < cols.last && row >= rows.first && row < rows.last) {
      ctx.strokeStyle = c.selectionLine;
      ctx.lineWidth = 2;
      ctx.strokeRect(this.columnX(col) + 1, this.rowTop(row) + 1, this.widths[col]! - 2, rowH - 2);
      ctx.lineWidth = 1;
    }
    // 右下のつまみ（ダブルクリックで、最後の行まで続きを入れる）。範囲の右下の角が見えていて、下に行があるときだけ
    const handleRange = this.fillRange();
    if (handleRange && handleRange.rowEnd > rows.first && handleRange.rowEnd <= rows.last && handleRange.colEnd > cols.first && handleRange.colEnd <= cols.last) {
      const hx = Math.round(this.columnX(handleRange.colEnd - 1) + this.widths[handleRange.colEnd - 1]!) - 1;
      const hy = Math.round(this.rowTop(handleRange.rowEnd)) - 1;
      const half = FILL_HANDLE_SIZE / 2;
      ctx.fillStyle = c.background;
      ctx.fillRect(hx - half - 1, hy - half - 1, FILL_HANDLE_SIZE + 2, FILL_HANDLE_SIZE + 2);
      ctx.fillStyle = c.selectionLine;
      ctx.fillRect(hx - half, hy - half, FILL_HANDLE_SIZE, FILL_HANDLE_SIZE);
      this.fillHandle = { x: hx, y: hy };
    }
    ctx.restore();
    return missing;
  }

  /**
   * 行の縞（見えている並びで2行目・4行目…）と列の縞（2列目・4列目…）を塗る。両方オンなら重なったところが少し濃くなる。
   * 表の下の空の行と右端の空の列には付けない。「グループ化」列には行の縞を付けない（結合したような見た目を保つ）。
   * 検索で見つけたセル・選んだ範囲・選択肢の札は、この上に描く
   */
  private drawStripes(cols: { first: number; last: number }, rows: { first: number; last: number }): void {
    const table = this.table!;
    if (!table.rowStripes && !table.columnStripes) return;
    const { ctx } = this;
    const rowH = theme.rowHeight;
    const lastCol = Math.min(cols.last, table.columns.length);
    const lastRow = Math.min(rows.last, table.rowCount);
    if (lastCol <= cols.first || lastRow <= rows.first) return;
    ctx.fillStyle = theme.colors.stripe;
    if (table.columnStripes) {
      const top = this.rowTop(rows.first);
      const bottom = this.rowTop(lastRow);
      for (let col = cols.first; col < lastCol; col++) {
        if (col % 2 === 1) ctx.fillRect(this.columnX(col), top, this.widths[col]!, bottom - top);
      }
    }
    if (table.rowStripes) {
      // 隠す列を飛ばした、続いた列の範囲ごとに1つの四角で塗る
      const spans: [number, number][] = [];
      for (let col = cols.first; col < lastCol; col++) {
        if ((this.repeatRank[col] ?? -1) >= 0) continue;
        const x0 = this.columnX(col);
        const x1 = x0 + this.widths[col]!;
        const last = spans.at(-1);
        if (last && Math.abs(last[1] - x0) < 0.5) last[1] = x1;
        else spans.push([x0, x1]);
      }
      for (let r = rows.first + (rows.first % 2 === 0 ? 1 : 0); r < lastRow; r += 2) {
        const y = this.rowTop(r);
        for (const [x0, x1] of spans) ctx.fillRect(x0, y, x1 - x0, rowH);
      }
    }
  }

  /** 縞を塗っているか（テスト用）。kind が "row" なら行の縞、"column" なら列の縞 */
  isStriped(row: number, col: number, kind: "row" | "column"): boolean {
    const table = this.table;
    if (!table || row >= table.rowCount || col >= table.columns.length) return false;
    if (kind === "column") return table.columnStripes && col % 2 === 1;
    return table.rowStripes && row % 2 === 1 && (this.repeatRank[col] ?? -1) < 0;
  }

  /** 検索で見つけたセルの背景を塗る（見えている行だけ。行の順に並んでいるので、始まりは二分探索で探す） */
  private drawFindMarks(cols: { first: number; last: number }, rows: { first: number; last: number }): void {
    const found = this.found;
    if (!found || found.rows.length === 0) return;
    const { ctx } = this;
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
      ctx.fillRect(this.columnX(col), this.rowTop(found.rows[i]!), this.widths[col]!, theme.rowHeight);
    }
  }

  private drawColumnCells(meta: ColumnMeta, col: number, x: number, w: number, rows: { first: number; last: number }): number {
    const { ctx } = this;
    const c = theme.colors;
    const rowH = theme.rowHeight;
    const pad = theme.cellPaddingX;
    let missing = 0;
    const chips = this.chipColors[col] ?? null;
    const sticky = this.stickyRepeat(col);
    const draw = (value: string, mid: number) => this.drawCellValue(meta, chips, value, x, w, mid);
    for (let r = rows.first; r < rows.last; r++) {
      const value = this.cache.getCell(r, col);
      const y = this.rowTop(r);
      const mid = y + rowH / 2;
      if (value === undefined) {
        missing++;
        ctx.fillStyle = c.placeholder;
        ctx.fillRect(x + pad, mid - 4, Math.min(48, w - pad * 2), 8);
        continue;
      }
      if (meta.formula !== undefined && this.cache.getError(r, col) !== null) this.drawErrorMark(x, y);
      // 一番上にかかっている行の値は、あとで貼り付けた位置に描く
      if (sticky && (r === sticky.row || this.isRepeatHidden(r, col))) continue;
      draw(value, mid);
    }
    if (sticky) {
      const value = this.cache.getCell(sticky.row, col);
      if (value !== undefined) draw(value, sticky.y + rowH / 2);
    }
    return missing;
  }

  // ---- 集計行 ----

  /** 集計行の上端の画面上の位置 */
  private summaryTop(): number {
    return theme.headerHeight + this.bodyHeight();
  }

  /** 集計行の列 cols を、画面の clipLeft から clipRight のあいだに描く。左に集計の名前、右に結果 */
  private drawSummary(cols: { first: number; last: number }, clipLeft: number, clipRight: number): void {
    const table = this.table!;
    const { ctx } = this;
    const c = theme.colors;
    const top = this.summaryTop();
    const h = theme.rowHeight;
    const pad = theme.cellPaddingX;
    if (clipRight <= clipLeft) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(clipLeft, top, clipRight - clipLeft, h);
    ctx.clip();
    ctx.fillStyle = c.headerBackground;
    ctx.fillRect(clipLeft, top, clipRight - clipLeft, h);
    ctx.textBaseline = "middle";
    const mid = top + h / 2;
    ctx.strokeStyle = c.line;
    ctx.beginPath();
    for (let col = cols.first; col < cols.last; col++) {
      const meta = table.columns[col];
      if (!meta) continue;
      const x = this.columnX(col);
      const w = this.widths[col]!;
      const xr = Math.round(x + w) - 0.5;
      ctx.moveTo(xr, top);
      ctx.lineTo(xr, top + h);
      const cell = this.summaryCell(col);
      if (!cell) {
        // 集計を選んでいない列は、マウスを乗せたときだけ薄く「集計」と出す（押せることが分かるように）
        if (col === this.summaryHoverCol) {
          ctx.font = `12px ${FONT_FAMILY}`;
          ctx.textAlign = "left";
          ctx.fillStyle = c.muted;
          ctx.fillText(msg.grid.summaryRow, x + pad, mid);
        }
        continue;
      }
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, top, w, h);
      ctx.clip();
      if (cell.excluded > 0 || cell.error !== undefined) this.drawErrorMark(x, top);
      ctx.font = theme.font;
      ctx.textAlign = "right";
      ctx.fillStyle = table.filter ? c.filteredRowNumber : c.text;
      ctx.fillText(this.fitter.fit(ctx, cell.text, w - pad * 2), x + w - pad, mid);
      // 集計の名前は、結果と重ならないときだけ出す
      ctx.font = `12px ${FONT_FAMILY}`;
      const labelW = ctx.measureText(cell.label).width;
      const textW = cell.text === "" ? 0 : (ctx.font = theme.font, ctx.measureText(cell.text).width);
      if (pad + labelW + 8 + textW <= w - pad) {
        ctx.font = `12px ${FONT_FAMILY}`;
        ctx.textAlign = "left";
        ctx.fillStyle = c.muted;
        ctx.fillText(cell.label, x + pad, mid);
      }
      ctx.restore();
    }
    ctx.stroke();
    // 表との境目は、見出しの下と同じ線
    ctx.strokeStyle = c.headerLine;
    ctx.beginPath();
    ctx.moveTo(clipLeft, top + 0.5);
    ctx.lineTo(clipRight, top + 0.5);
    ctx.stroke();
    ctx.restore();
  }

  /** 集計行の左端（行番号の欄）の「集計」。絞り込み中は絞り込んだ行番号と同じ色にする */
  private drawSummaryLabel(): void {
    const { ctx } = this;
    const c = theme.colors;
    const top = this.summaryTop();
    const h = theme.rowHeight;
    const left = this.rowNumberWidth;
    ctx.fillStyle = c.headerBackground;
    ctx.fillRect(0, top, left, h);
    // 縦のスクロールバーの下（集計行の右端）も同じ色にする
    ctx.fillRect(this.width - theme.scrollbarSize, top, theme.scrollbarSize, h);
    ctx.strokeStyle = c.headerLine;
    ctx.beginPath();
    ctx.moveTo(0, top + 0.5);
    ctx.lineTo(left, top + 0.5);
    ctx.stroke();
    ctx.font = `12px ${FONT_FAMILY}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";
    ctx.fillStyle = this.table!.filter ? c.filteredRowNumber : c.muted;
    ctx.fillText(msg.grid.summaryRow, left - theme.cellPaddingX, top + h / 2);
  }

  /** 薄く「集計」と出している集計行の列（マウスを乗せている、集計を選んでいない列。なければ -1）。テストから使う */
  get summaryHintColumn(): number {
    return this.summaryHoverCol >= 0 && !this.summaryCell(this.summaryHoverCol) ? this.summaryHoverCol : -1;
  }

  /** 集計行の列 col に出すもの（集計を選んでいなければ null）。テストからも使う */
  summaryCell(col: number): { label: string; text: string; excluded: number; error?: string } | null {
    const table = this.table;
    const meta = table?.columns[col];
    if (!table || !meta || (!meta.summary && meta.summaryFormula === undefined)) return null;
    const result = table.summary?.[meta.id];
    if (!result) return null;
    // 式で書いた集計は「式」と出す（式はマウスを乗せると出す）
    const label = meta.summaryFormula !== undefined ? msg.grid.summaryFormula : summaryLabel(meta.summary!, meta.type);
    return { label, text: result.text, excluded: result.excluded ?? 0, ...(result.error !== undefined && { error: result.error }) };
  }

  /** 集計行の列 col のセルの画面（ビューポート）上の位置（メニューを出す場所）。見えていなければ null */
  summaryScreenRect(col: number): { left: number; top: number; right: number; bottom: number } | null {
    if (!this.table || this.transposed || col >= this.cols) return null;
    const x = this.columnX(col);
    const w = this.widths[col]!;
    const rect = this.canvas.getBoundingClientRect();
    const z = this.zoom;
    const top = this.summaryTop();
    return { left: rect.left + x * z, top: rect.top + top * z, right: rect.left + (x + w) * z, bottom: rect.top + (top + theme.rowHeight) * z };
  }

  /** 集計行の上でマウスを乗せたときに出す説明 */
  private summaryTitle(col: number): string {
    const table = this.table!;
    const filtered = table.filter ? msg.grid.summaryFiltered(table.rowCount.toLocaleString("ja-JP")) : null;
    if (col < 0) return filtered ?? msg.grid.summaryHelp;
    const meta = table.columns[col];
    if (!meta) return "";
    const cell = this.summaryCell(col);
    const lines = [
      !cell ? msg.grid.summaryChoose(meta.name) : meta.summaryFormula !== undefined ? msg.grid.summaryFormulaOf(meta.name, meta.summaryFormula) : msg.grid.summaryOf(meta.name, cell.label),
    ];
    if (cell?.error) lines.push(cell.error);
    if (cell && cell.excluded > 0) lines.push(msg.grid.summaryExcluded(cell.excluded.toLocaleString("ja-JP")));
    if (cell && filtered) lines.push(filtered);
    return lines.join("\n");
  }

  /** 計算列で計算できなかったセルの印：左上の赤い三角（理由はマウスを乗せると出す）。x, y はセルの左上 */
  private drawErrorMark(x: number, y: number): void {
    const { ctx } = this;
    const size = 7;
    ctx.fillStyle = theme.colors.formulaError;
    ctx.beginPath();
    ctx.moveTo(x + 1, y + 1);
    ctx.lineTo(x + 1 + size, y + 1);
    ctx.lineTo(x + 1, y + 1 + size);
    ctx.closePath();
    ctx.fill();
  }

  /**
   * % の列のバー：数字の後ろに、0% で長さ0・100% でセルの幅いっぱいの薄い帯を敷く（Excel のデータバーと同じ置き方）。
   * 100% を超えたら幅いっぱいで止め、右の端に濃い印を付ける。マイナスは描かない（2026-12-09 に開発者が決めた）。
   * 長さは表示の文字（12.5%）から求める（表には表示用の文字だけが届くため。桁を丸めた表示なら丸めた長さ）
   */
  private drawPercentBar(value: string, x: number, w: number, mid: number): void {
    const ratio = percentRatio(value);
    if (ratio === null || ratio <= 0) return;
    const { ctx } = this;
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

  /** セルの値を1つ描く（真偽値はチェックの四角、選択肢は札、ほかは文字）。x, w はセルの左端と幅、mid は縦の真ん中 */
  private drawCellValue(meta: ColumnMeta, chips: Map<string, ChoiceColor> | null, value: string, x: number, w: number, mid: number): void {
    const { ctx } = this;
    const pad = theme.cellPaddingX;
    if (meta.type === "boolean") {
      if (value !== "") this.drawCheckbox(x + pad, mid, value === "TRUE");
      return;
    }
    if (value === "") return;
    if (chips) {
      this.drawChip(value, x + pad, mid, w - pad * 2, chips.get(value));
      return;
    }
    if (meta.type === "number" && meta.format.percent && meta.format.bar) this.drawPercentBar(value, x, w, mid);
    const right = isRightAligned(meta.type);
    ctx.textAlign = right ? "right" : "left";
    // テキストの列で、値の全体がアドレスかメールアドレスなら、リンクの色と下線で描く（Ctrl+クリックで開ける）
    // 入りきらない文字は「…」で省略する（数・通貨・日付の列も同じ。値は変えない）
    const max = w - pad * 2;
    if (meta.type === "text" && linkTarget(value) !== null) {
      ctx.fillStyle = theme.colors.link;
      const text = this.fitter.fit(ctx, oneLine(value), max);
      ctx.fillText(text, x + pad, mid);
      // 下線は文字の幅まで。13px の文字の下端のすぐ下
      const underline = Math.min(ctx.measureText(text).width, max);
      ctx.fillRect(x + pad, Math.round(mid) + 8, Math.max(0, underline), 1);
      return;
    }
    ctx.fillStyle = theme.colors.text;
    ctx.fillText(this.fitter.fit(ctx, oneLine(value), max), right ? x + w - pad : x + pad, mid);
  }

  /**
   * 行と列を入れ替えた表示を描く。横に元の行（1件ずつ TRANSPOSED_CELL_WIDTH の同じ幅）、縦に元の列が並ぶ。
   * 上の帯に行番号（絞り込み中は絞り込む前の番号）、左の欄に型のアイコンと列名。
   * 「グループ化」は使わず、すべての値を出す（横に並ぶと「上と同じ」の意味がなくなるため）。値が届いていないセルの数を返す
   */
  private drawTransposed(): number {
    const table = this.table!;
    const { ctx, width } = this;
    const c = theme.colors;
    const cw = TRANSPOSED_CELL_WIDTH;
    const rowH = theme.rowHeight;
    const pad = theme.cellPaddingX;
    const top = this.topHeight();
    const left = this.nameWidth;
    const bodyW = this.bodyWidth();
    const bodyH = this.bodyHeight();
    const nRows = table.rowCount;
    const nCols = table.columns.length;
    // 見えている元の行（横）と元の列（縦）
    const rows = visibleRows(this.scrollX, bodyW, cw, nRows);
    const cols = visibleRows(this.scrollY, bodyH, rowH, nCols);
    this.cache.prefetch(rows.first, rows.last, nRows);
    const range = rangeOf(this.sel);
    const xOf = (r: number) => this.transposedX(r);
    const yOf = (col: number) => this.transposedY(col);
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
      const found = this.found;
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
          const value = this.cache.getCell(r, col);
          if (value === undefined) {
            missing++;
            ctx.fillStyle = c.placeholder;
            ctx.fillRect(x + pad, mid - 4, Math.min(48, cw - pad * 2), 8);
            continue;
          }
          if (meta.formula !== undefined && this.cache.getError(r, col) !== null) this.drawErrorMark(x, yOf(col));
          this.drawCellValue(meta, this.chipColors[col] ?? null, value, x, cw, mid);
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
      const { row, col } = this.sel.anchor;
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
    for (let r = rows.first; r < rows.last; r++) ctx.fillText(this.rowLabel(r), xOf(r) + cw / 2, top / 2);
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
      this.drawTypeIcon(col, { x: pad - 3, y: y + (rowH - TYPE_ICON) / 2, size: TYPE_ICON });
      ctx.font = theme.headerFont;
      ctx.fillStyle = c.text;
      ctx.textAlign = "left";
      ctx.fillText(this.fitter.fit(ctx, table.columns[col]!.name, left - pad - TYPE_ICON_SPACE - pad), pad + TYPE_ICON_SPACE, y + rowH / 2);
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

  private drawCheckbox(x: number, mid: number, checked: boolean): void {
    const { ctx } = this;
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

  private drawChip(label: string, x: number, mid: number, maxW: number, key: ChoiceColor | undefined): void {
    const { ctx } = this;
    const color = choiceColor(key ?? "gray");
    ctx.font = theme.chipFont;
    const h = theme.chipHeight;
    // 札に入りきらない名前は「…」で省略する（札の左右の余白 8px ずつを除いた幅に収める）
    label = this.fitter.fit(ctx, label, maxW - 16);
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

  private drawHeaders(cols: { first: number; last: number }, clipLeft: number, clipRight: number, range: CellRange, allRows: boolean): void {
    const table = this.table!;
    const { ctx } = this;
    const c = theme.colors;
    const headerH = theme.headerHeight;
    const bandH = theme.columnNumberHeight;
    if (clipRight <= clipLeft) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(clipLeft, 0, clipRight - clipLeft, headerH);
    ctx.clip();
    ctx.fillStyle = c.headerBackground;
    ctx.fillRect(clipLeft, 0, clipRight - clipLeft, headerH);
    ctx.textBaseline = "middle";
    for (let col = cols.first; col < cols.last; col++) {
      const meta = table.columns[col];
      const x = this.columnX(col);
      const w = this.widths[col]!;
      if (col >= range.colStart && col < range.colEnd) {
        ctx.fillStyle = allRows ? c.headerSelected : c.selection;
        ctx.fillRect(x, 0, w, headerH);
      }
      if (!meta) {
        // 右端の空の列は、番号を付けず、名前の代わりに「+」
        ctx.font = theme.headerFont;
        ctx.fillStyle = c.muted;
        ctx.textAlign = "left";
        ctx.fillText("+", x + theme.cellPaddingX, bandH + (headerH - bandH) / 2);
        continue;
      }
      // 列番号（1から。Excel の A, B, C の代わり）
      ctx.font = theme.columnNumberFont;
      ctx.fillStyle = c.muted;
      ctx.textAlign = "center";
      ctx.fillText((col + 1).toLocaleString("ja-JP"), x + w / 2, bandH / 2);
      const filterButton = this.headerButtonRect(col, "filter");
      if (filterButton && this.headerButtonShown(col, "filter")) this.drawFilterButton(col, filterButton);
      const sortButton = this.headerButtonRect(col, "sort");
      if (sortButton && this.headerButtonShown(col, "sort")) this.drawSortButton(col, sortButton);
      // ボタンはどちらも列番号の帯にあるので、列名は右端まで使える（ボタンが出ても列名の見え方は変わらない。2026-12-12）
      // 列名と型は、値の揃え方によらずすべて左揃え（読み始めの位置をそろえ、右端のボタンとぶつからないように）
      // 列名の左に型のアイコン（Power Query と同じ。言葉を使わず型を見せる）
      ctx.textAlign = "left";
      const textX = x + theme.cellPaddingX + TYPE_ICON_SPACE;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, 0, w - 1, headerH);
      ctx.clip();
      this.drawTypeIcon(col, this.typeIconRect(col)!);
      ctx.font = theme.headerFont;
      ctx.fillStyle = c.text;
      ctx.textBaseline = "middle";
      // 入りきらない列名は「…」で省略する（右端の余白 4px を除いた幅）
      ctx.fillText(this.fitter.fit(ctx, meta.name, x + w - 1 - 4 - textX), textX, bandH + (headerH - bandH) / 2);
      ctx.restore();
    }
    ctx.strokeStyle = c.headerLine;
    ctx.beginPath();
    for (let col = cols.first; col < cols.last; col++) {
      const x = Math.round(this.columnX(col) + this.widths[col]!) - 0.5;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, headerH);
    }
    // 列番号の帯と列名の境目
    ctx.moveTo(clipLeft, bandH - 0.5);
    ctx.lineTo(clipRight, bandH - 0.5);
    ctx.stroke();
    ctx.restore();
    ctx.font = theme.font;
  }

  /** 複数の列で並べ替えたときの、この列の順番（1 から）。1列だけ・並べ替えていない列は null。テスト用 */
  sortButtonPosition(col: number): number | null {
    const sorted = this.table?.sorted;
    if (!sorted || sorted.length < 2 || !this.headerButtonBox(col, "sort")) return null;
    return sortKeyOf(sorted, this.table!.columns[col]!.id)?.position ?? null;
  }

  /** 並べ替えのボタン：上下の三角。並べ替えた列は、その向きの三角だけを濃く描く。複数の列なら右に順番（1・2・3…）を小さく添える */
  private drawSortButton(col: number, rect: { x: number; y: number; size: number }): void {
    const { ctx } = this;
    const c = theme.colors;
    if (this.hoverButton === "sort" && this.hoverCol === col) {
      ctx.fillStyle = c.sortButtonHover;
      ctx.beginPath();
      ctx.roundRect(rect.x, rect.y, rect.size, rect.size, 4);
      ctx.fill();
    }
    const sorted = this.table!.sorted;
    const key = sortKeyOf(sorted, this.table!.columns[col]!.id);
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

  /** 列の型のアイコンの種類（型がまだ決まっていない列は auto、計算列は formula） */
  private typeIconKind(col: number): TypeIconKind {
    const meta = this.table!.columns[col]!;
    if (meta.formula !== undefined) return "formula";
    return this.table!.undecided.includes(meta.id) ? "auto" : meta.type;
  }

  /** 型のアイコンの名前。計算列は結果の型を添える（「数式（通貨（¥））」） */
  private typeIconTitle(col: number): string {
    const meta = this.table!.columns[col]!;
    const name = typeIconLabel(this.typeIconKind(col), meta.format.currency);
    return meta.formula !== undefined ? msg.grid.formulaResult(name, typeIconLabel(meta.type, meta.format.currency)) : name;
  }

  /** 型のアイコンの場所（列名の左）。押すと型を選ぶメニューを出す */
  private typeIconRect(col: number): { x: number; y: number; size: number } | null {
    const table = this.table;
    if (!table || col >= table.columns.length || this.widths[col] === undefined) return null;
    const bandH = theme.columnNumberHeight;
    return {
      x: this.columnX(col) + theme.cellPaddingX - 3,
      y: bandH + (theme.headerHeight - bandH - TYPE_ICON) / 2,
      size: TYPE_ICON,
    };
  }

  /** 型のアイコン（形は typeIcons.ts）。マウスを乗せると背景を付け、押せることを見せる */
  private drawTypeIcon(col: number, rect: { x: number; y: number; size: number }): void {
    const { ctx } = this;
    const c = theme.colors;
    if (this.hoverButton === "type" && this.hoverCol === col) {
      ctx.fillStyle = c.sortButtonHover;
      ctx.beginPath();
      ctx.roundRect(rect.x, rect.y, rect.size, rect.size, 4);
      ctx.fill();
    }
    const meta = this.table!.columns[col]!;
    const spec = typeIconSpec(this.typeIconKind(col), meta.format.currency);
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

  /** 型のアイコンの位置（キャンバスの左上からの CSS px）。テスト用 */
  typeIconBox(col: number): { x: number; y: number; width: number; height: number } | null {
    const rect = this.typeIconRect(col);
    if (!rect) return null;
    const z = this.zoom;
    return { x: rect.x * z, y: rect.y * z, width: rect.size * z, height: rect.size * z };
  }

  /** 見出しに描いている型のアイコンの名前。テスト用 */
  typeIconName(col: number): string | null {
    const meta = this.table?.columns[col];
    return meta ? this.typeIconTitle(col) : null;
  }

  /** 絞り込みのボタン：じょうご。条件のある列は押した見た目（青い背景と青い線） */
  private drawFilterButton(col: number, rect: { x: number; y: number; size: number }): void {
    const { ctx } = this;
    const c = theme.colors;
    const on = this.isFiltered(col);
    const hover = this.hoverButton === "filter" && this.hoverCol === col;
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
    ctx.fillRect(0, hy, this.width, size);

    const vt = this.verticalThumb();
    const dragAxis = this.drag?.kind === "scroll" ? this.drag.axis : null;
    if (vt) {
      ctx.fillStyle = dragAxis === "y" ? c.scrollThumbActive : c.scrollThumb;
      roundRect(ctx, vx + 3, v.start + vt.start + 2, size - 6, vt.length - 4);
    }
    const ht = this.horizontalThumb();
    if (ht) {
      ctx.fillStyle = dragAxis === "x" ? c.scrollThumbActive : c.scrollThumb;
      roundRect(ctx, h.start + ht.start + 2, hy + 3, ht.length - 4, size - 6);
    }
  }

  // ---- 位置から何があるかを調べる ----

  private hitTest(x: number, y: number): Hit {
    const table = this.table;
    if (!table) return { kind: "none" };
    if (this.transposed) return this.transposedHitTest(x, y);
    const left = this.rowNumberWidth;
    const headerH = theme.headerHeight;
    if (x >= left + this.bodyWidth()) return { kind: "none" };
    const summaryTop = headerH + this.bodyHeight();
    if (y >= summaryTop) {
      if (y >= summaryTop + this.summaryHeight()) return { kind: "none" };
      if (x < left) return { kind: "summary", col: -1 };
      const col = this.columnAtX(x);
      return col >= 0 && col < (this.table?.columns.length ?? 0) ? { kind: "summary", col } : { kind: "none" };
    }
    if (y < headerH) {
      if (x < left) return { kind: "corner" };
      const resize = this.resizeHandleAt(x);
      if (resize >= 0) return { kind: "resize", col: resize };
      const col = this.columnAtX(x);
      if (col < 0) return { kind: "none" };
      const icon = this.typeIconRect(col);
      if (icon && x >= icon.x && x < icon.x + icon.size && y >= icon.y && y < icon.y + icon.size) return { kind: "typeIcon", col };
      // マウスを乗せれば見えるので、見えていなくても押せる（タッチでは、見えているボタンだけ）
      for (const button of ["sort", "filter"] as const) {
        const rect = this.headerButtonRect(col, button);
        if (!rect || !(col === this.hoverCol || this.headerButtonShown(col, button))) continue;
        if (x >= rect.x && x < rect.x + rect.size && y >= rect.y && y < rect.y + rect.size)
          return { kind: button === "sort" ? "sortButton" : "filterButton", col };
      }
      return { kind: "header", col };
    }
    const row = Math.floor((y - headerH + this.scrollY) / theme.rowHeight);
    if (row < 0 || row >= this.rows) return { kind: "none" };
    if (x < left) return { kind: "rowHeader", row };
    const col = this.columnAtX(x);
    return col < 0 ? { kind: "none" } : { kind: "cell", row, col };
  }

  /**
   * 入れ替えた表示で、位置から何があるかを調べる。上の帯（行番号）は元の行の見出し（rowHeader）、
   * 左の欄（列名）は元の列の見出し（header）として返すので、選び方は元の表示と同じになる
   */
  private transposedHitTest(x: number, y: number): Hit {
    const table = this.table!;
    const top = this.topHeight();
    const left = this.nameWidth;
    if (x >= left + this.bodyWidth() || y >= top + this.bodyHeight()) return { kind: "none" };
    const row = Math.floor((x - left + this.scrollX) / TRANSPOSED_CELL_WIDTH);
    if (y < top) {
      if (x < left) return { kind: "corner" };
      return row < table.rowCount ? { kind: "rowHeader", row } : { kind: "none" };
    }
    const col = Math.floor((y - top + this.scrollY) / theme.rowHeight);
    if (col < 0 || col >= table.columns.length) return { kind: "none" };
    if (x < left) return { kind: "header", col };
    return row >= 0 && row < table.rowCount ? { kind: "cell", row, col } : { kind: "none" };
  }

  /** 列 col の見出しをつかむと、選んである列を移せるか（列全体を選んでいて、col がその中にあるとき。右端の空の列は移せない） */
  private movableSelection(col: number): boolean {
    const table = this.table;
    if (!table) return false;
    const range = rangeOf(this.sel);
    const n = table.columns.length;
    return (
      range.rowStart === 0 &&
      range.rowEnd >= Math.max(1, table.rowCount) &&
      col >= range.colStart &&
      col < range.colEnd &&
      range.colEnd <= n &&
      range.colEnd - range.colStart < n
    );
  }

  /** 画面の x にいちばん近い列の境目（0 は左端、列の数なら右端。右端の空の列より右へは落とせない） */
  private dropGap(x: number): number {
    const n = this.table?.columns.length ?? 0;
    const col = this.columnAtX(Math.max(x, this.rowNumberWidth));
    if (col < 0 || col >= n) return n;
    return x < this.columnX(col) + this.widths[col]! / 2 ? col : col + 1;
  }

  /** 列の境目 gap の画面上の x（固定した列の下に隠れているときは、固定した列の右端） */
  private gapX(gap: number): number {
    const n = this.table?.columns.length ?? 0;
    const x = gap < n ? this.columnX(gap) : this.columnX(n - 1) + this.widths[n - 1]!;
    const frozenRight = this.rowNumberWidth + this.frozenWidth;
    return gap >= this.frozen && gap > 0 ? Math.max(x, frozenRight) : x;
  }

  /** 列を移すドラッグ中に、表の左右の端に近づいたら横にスクロールする */
  private autoScrollFrame = 0;
  private readonly autoScroll = (): void => {
    this.autoScrollFrame = 0;
    const drag = this.drag;
    if (drag?.kind !== "move" || !drag.active) return;
    const left = this.rowNumberWidth + this.frozenWidth;
    const right = this.rowNumberWidth + this.bodyWidth();
    const zone = 40;
    let dx = 0;
    if (drag.x > right - zone) dx = Math.min(zone, drag.x - (right - zone)) / 2;
    else if (drag.x < left + zone && (this.frozen === 0 || drag.x >= left)) dx = -Math.min(zone, left + zone - drag.x) / 2;
    if (dx === 0) return;
    const before = this.scrollX;
    this.scrollTo(this.scrollX + dx, this.scrollY);
    if (this.scrollX === before) return;
    drag.gap = this.dropGap(drag.x);
    this.invalidate();
    this.autoScrollFrame = requestAnimationFrame(this.autoScroll);
  };

  /** 列を移すドラッグ中の、つかんだ列の影と、落とす先の線 */
  private drawMoveOverlay(drag: Extract<Drag, { kind: "move" }>): void {
    const table = this.table!;
    const { ctx } = this;
    const c = theme.colors;
    const headerH = theme.headerHeight;
    const bottom = headerH + this.bodyHeight();
    // 落とす先（今と同じ位置なら出さない）
    if (moveTarget(drag.start, drag.count, drag.gap) !== null) {
      ctx.fillStyle = c.selectionLine;
      ctx.fillRect(Math.round(this.gapX(drag.gap)) - 1, 0, 3, bottom);
    }
    // つかんだ列の影（見出しと、下へ薄く）
    let w = 0;
    for (let i = drag.start; i < drag.start + drag.count; i++) w += this.widths[i]!;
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

  private columnAtX(x: number): number {
    const inBody = x - this.rowNumberWidth;
    if (inBody < 0) return -1;
    if (inBody < this.frozenWidth) return columnAt(this.offsets, inBody);
    const i = columnAt(this.scrollOffsets, inBody - this.frozenWidth + this.scrollX);
    return i < 0 ? -1 : i + this.frozen;
  }

  /** 見出しの列の境目の近くなら、その左側の列 */
  private resizeHandleAt(x: number): number {
    const n = this.table?.columns.length ?? 0;
    for (let col = 0; col < n; col++) {
      const edge = this.columnX(col) + this.widths[col]!;
      const visible = col < this.frozen || edge > this.rowNumberWidth + this.frozenWidth;
      if (visible && Math.abs(x - edge) <= theme.resizeHandle) return col;
    }
    return -1;
  }

  private cellAtPoint(x: number, y: number): Cell | null {
    const table = this.table;
    if (!table) return null;
    if (this.transposed) {
      if (table.rowCount === 0 || table.columns.length === 0) return null;
      return {
        row: clamp(Math.floor((x - this.nameWidth + this.scrollX) / TRANSPOSED_CELL_WIDTH), 0, table.rowCount - 1),
        col: clamp(Math.floor((y - this.topHeight() + this.scrollY) / theme.rowHeight), 0, table.columns.length - 1),
      };
    }
    const headerH = theme.headerHeight;
    const row = clamp(Math.floor((y - headerH + this.scrollY) / theme.rowHeight), 0, this.rows - 1);
    let col = this.columnAtX(Math.max(x, this.rowNumberWidth));
    if (col < 0) col = this.cols - 1;
    return { row, col };
  }

  // ---- 入力 ----

  private readonly onWheel = (event: WheelEvent): void => {
    if (!this.table) return;
    event.preventDefault();
    // Ctrl+ホイール（トラックパッドのピンチも同じ）で拡大・縮小
    if (event.ctrlKey) {
      this.setZoom(this.zoom * Math.exp(-event.deltaY * 0.002));
      return;
    }
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? theme.rowHeight
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? this.bodyHeight()
          : // ピクセル単位なら画面上の移動量に合わせる（拡大しているときは、表の上では少なく動く）
            1 / this.zoom;
    let dx = event.deltaX * unit;
    let dy = event.deltaY * unit;
    if (event.shiftKey && dx === 0) {
      dx = dy;
      dy = 0;
    }
    this.scrollTo(this.scrollX + dx, this.scrollY + dy);
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    const { x, y } = this.localPoint(event);
    const size = theme.scrollbarSize;
    // 縦のスクロールバーは表の行の横だけ（集計行の横は含めない）
    if (x >= this.width - size && y >= this.topHeight() && y < this.topHeight() + this.bodyHeight()) {
      this.startScrollDrag(event, "y", y - this.topHeight(), this.verticalThumb());
      return;
    }
    const h = this.horizontalTrack();
    if (y >= this.height - size && x >= h.start && x < this.width - size) {
      this.startScrollDrag(event, "x", x - h.start, this.horizontalThumb());
      return;
    }
    const table = this.table;
    if (!table) return;
    // 右下のつまみ：選択はそのまま（ダブルクリックで続きを入れる）
    if (this.onFillHandle(x, y) && !this.editor.isEditing) {
      this.editor.focus();
      return;
    }
    const hit = this.hitTest(x, y);
    if (hit.kind === "none") return;
    // 数式を打っている途中に列を押したら、選択は動かさず、数式にその列名を入れる（入れられない位置なら、ふつうに押したことにする）
    const pickCol = this.transposed ? null : pickableColumn(hit);
    if (pickCol !== null) {
      if (this.editor.isEditing) {
        if (this.editor.pickColumn(table.columns[pickCol]?.name ?? null, pickCol === this.sel.anchor.col)) return;
      } else if (this.columnPicker?.(pickCol)) {
        return;
      }
    }
    // 入力中なら先に確定する（型に合わなければ選択を動かさない）
    if (this.editor.isEditing) {
      void this.editor.commit("none").then((ok) => ok && this.onPointerDown(event));
      return;
    }
    this.editor.focus();
    // Ctrl+クリック（Mac は ⌘ でも）でリンクを開く。選択は動かさない
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && hit.kind === "cell") {
      const target = this.linkAt(hit.row, hit.col);
      if (target) {
        // Mac の Ctrl+クリックは右クリックのメニューも出すので、このあとのメニューを出さない
        this.suppressMenu = event.ctrlKey;
        window.open(target, "_blank", "noopener,noreferrer");
        return;
      }
    }
    // 入れ替えた表示（読み取りのみ）：選ぶだけ。見出しのボタン・列を移す・幅を変える・チェックの切り替えはない
    if (this.transposed) {
      this.selectHit(hit, event.shiftKey);
      if (hit.kind === "corner") return;
      this.drag = hit.kind === "header" ? { kind: "columns" } : hit.kind === "rowHeader" ? { kind: "rows" } : { kind: "cells" };
      this.canvas.setPointerCapture(event.pointerId);
      return;
    }
    if (hit.kind === "sortButton") {
      this.actions.sortClicked?.(hit.col);
      return;
    }
    if (hit.kind === "filterButton") {
      this.actions.filterClicked?.(hit.col);
      return;
    }
    if (hit.kind === "typeIcon") {
      this.actions.typeIconClicked?.(hit.col);
      return;
    }
    if (hit.kind === "summary") {
      if (hit.col >= 0 && event.button === 0) this.actions.summaryClicked?.(hit.col);
      return;
    }
    // 選んである列の見出しをつかんだら、列を移すドラッグを始める
    if (hit.kind === "header" && !event.shiftKey && !this.locked && this.movableSelection(hit.col)) {
      const range = rangeOf(this.sel);
      this.drag = {
        kind: "move",
        start: range.colStart,
        count: range.colEnd - range.colStart,
        col: hit.col,
        downX: x,
        grabOffset: x - this.columnX(range.colStart),
        x,
        gap: -1,
        active: false,
      };
      this.canvas.setPointerCapture(event.pointerId);
      return;
    }
    this.selectHit(hit, event.shiftKey);
    switch (hit.kind) {
      case "resize":
        this.drag = { kind: "resize", col: hit.col, startX: x, startWidth: this.widths[hit.col]! };
        break;
      case "corner":
        return;
      case "header": {
        if (hit.col < table.columns.length) this.actions.headerClicked?.(hit.col);
        this.drag = { kind: "columns" };
        break;
      }
      case "rowHeader": {
        this.drag = { kind: "rows" };
        break;
      }
      case "cell": {
        if (!event.shiftKey && this.onCheckbox(hit, x)) {
          if (this.locked) this.actions.readOnlyBlocked?.();
          else this.toggleBoolean(hit);
          return;
        }
        this.drag = { kind: "cells" };
        break;
      }
    }
    this.canvas.setPointerCapture(event.pointerId);
  };

  /** 押した場所に合わせて選ぶ（見出しなら列、行番号なら行、左上の角ならすべて） */
  private selectHit(hit: Hit, extend: boolean): void {
    const lastRow = this.lastDataRow();
    const lastCol = this.lastDataCol();
    switch (hit.kind) {
      case "corner":
        this.setSelection({ anchor: { row: 0, col: 0 }, focus: { row: lastRow, col: lastCol } });
        return;
      case "header":
        this.setSelection(
          extend
            ? { anchor: { row: 0, col: this.sel.anchor.col }, focus: { row: lastRow, col: hit.col } }
            : { anchor: { row: 0, col: hit.col }, focus: { row: lastRow, col: hit.col } },
        );
        return;
      case "rowHeader":
        this.setSelection(
          extend
            ? { anchor: { row: this.sel.anchor.row, col: 0 }, focus: { row: hit.row, col: lastCol } }
            : { anchor: { row: hit.row, col: 0 }, focus: { row: hit.row, col: lastCol } },
        );
        return;
      case "cell":
        this.setSelection(extend ? extendTo(this.sel, hit) : single(hit.row, hit.col));
        return;
      default:
        return;
    }
  }

  private readonly onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    if (this.suppressMenu) {
      this.suppressMenu = false;
      return;
    }
    // 入れ替えた表示では、右クリックのメニュー（ほとんどが値を変える操作）は出さない
    if (!this.table || this.drag || this.transposed) return;
    const { x, y } = this.localPoint(event);
    const hit = this.hitTest(x, y);
    if (hit.kind !== "cell" && hit.kind !== "rowHeader" && hit.kind !== "header") return;
    const open = () => {
      // 選んだ範囲の外を押したら、押したところを選び直す（中なら範囲のまま）
      const range = rangeOf(this.sel);
      const inside =
        hit.kind === "cell"
          ? contains(range, hit.row, hit.col)
          : hit.kind === "rowHeader"
            ? hit.row >= range.rowStart && hit.row < range.rowEnd && range.colStart === 0
            : hit.col >= range.colStart && hit.col < range.colEnd && range.rowStart === 0;
      if (!inside) this.selectHit(hit, false);
      this.editor.focus();
      this.actions.contextMenu?.(hit.kind === "cell" ? "cell" : hit.kind === "rowHeader" ? "row" : "column", event.clientX, event.clientY);
    };
    if (this.editor.isEditing) void this.editor.commit("none").then((ok) => ok && open());
    else open();
  };

  /** キーボード（メニューキー・Shift+F10）で、選んだセルのところにメニューを出す */
  private openMenuAtActive(): void {
    const rect = this.cellRect(this.sel.anchor.row, this.sel.anchor.col);
    const box = this.canvas.getBoundingClientRect();
    const x = box.left + (rect ? rect.x + rect.w / 2 : this.rowNumberWidth) * this.zoom;
    const y = box.top + (rect ? rect.y + rect.h : theme.headerHeight) * this.zoom;
    this.actions.contextMenu?.("cell", x, y);
  }

  private onCheckbox(cell: Cell, x: number): boolean {
    const meta = this.table?.columns[cell.col];
    if (meta?.type !== "boolean") return false;
    const boxX = this.columnX(cell.col) + theme.cellPaddingX;
    return x >= boxX - 4 && x <= boxX + theme.checkboxSize + 4;
  }

  private toggleBoolean(cell: Cell): void {
    const table = this.table;
    const meta = table?.columns[cell.col];
    if (!table || meta?.type !== "boolean") return;
    const current = this.cache.getCell(cell.row, cell.col);
    if (current === undefined) return;
    const next = current === "TRUE" ? "FALSE" : "TRUE";
    void this.actions.setCell(table.id, cell.row, meta.id, next, false).then((r) => {
      if (r.ok) this.patchCell(cell.row, cell.col, r.display);
    });
  }

  private patchCell(row: number, col: number, display: string): void {
    this.cache.patch(row, col, display);
    this.invalidate();
  }

  private startScrollDrag(event: PointerEvent, axis: "x" | "y", position: number, thumb: Thumb | null): void {
    if (!thumb) return;
    event.preventDefault();
    this.canvas.setPointerCapture(event.pointerId);
    // つまみの外を押したら、そこへつまみの中心を動かす
    const onThumb = position >= thumb.start && position <= thumb.start + thumb.length;
    const pointerOffset = onThumb ? position - thumb.start : thumb.length / 2;
    this.drag = { kind: "scroll", axis, pointerOffset };
    this.scrollDragTo(position);
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    const { x, y } = this.localPoint(event);
    const drag = this.drag;
    if (!drag) {
      if (this.transposed) {
        this.setLinkHover(this.hitTest(x, y), event);
        return;
      }
      if (this.onFillHandle(x, y)) {
        if (this.hoverButton !== null || this.hoverCol !== -1) this.setHover({ kind: "none" });
        const title = msg.grid.fillHandle;
        this.hoverLink = title;
        this.canvas.title = title;
        this.canvas.style.cursor = "crosshair";
        return;
      }
      const hit = this.hitTest(x, y);
      this.setSummaryHover(hit.kind === "summary" ? hit.col : -1);
      if (hit.kind === "summary") {
        if (this.hoverButton !== null || this.hoverCol !== -1) this.setHover({ kind: "none" });
        const title = this.summaryTitle(hit.col);
        this.hoverLink = title;
        this.canvas.title = title;
        this.canvas.style.cursor = hit.col >= 0 ? "pointer" : "default";
        return;
      }
      if (this.setLinkHover(hit, event)) return;
      this.canvas.style.cursor =
        hit.kind === "resize"
          ? "col-resize"
          : hit.kind === "sortButton" || hit.kind === "filterButton" || hit.kind === "typeIcon"
            ? "pointer"
            : hit.kind === "header" && this.movableSelection(hit.col)
              ? "grab"
              : "default";
      if (event.pointerType === "mouse") this.setHover(hit);
      return;
    }
    const table = this.table;
    switch (drag.kind) {
      case "move": {
        drag.x = x;
        if (!drag.active && Math.abs(x - drag.downX) < MOVE_THRESHOLD) return;
        drag.active = true;
        this.canvas.style.cursor = "grabbing";
        drag.gap = this.dropGap(x);
        if (this.autoScrollFrame === 0) this.autoScrollFrame = requestAnimationFrame(this.autoScroll);
        this.invalidate();
        return;
      }
      case "scroll":
        this.scrollDragTo(drag.axis === "y" ? y - this.topHeight() : x - this.horizontalTrack().start);
        return;
      case "resize": {
        const w = clamp(Math.round(drag.startWidth + x - drag.startX), MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH);
        this.widths[drag.col] = w;
        this.updateOffsets();
        this.invalidate();
        return;
      }
      case "cells":
      case "rows":
      case "columns": {
        const cell = this.cellAtPoint(x, y);
        if (!cell || !table) return;
        const focus =
          drag.kind === "cells"
            ? cell
            : drag.kind === "rows"
              ? { row: cell.row, col: this.lastDataCol() }
              : { row: this.lastDataRow(), col: cell.col };
        this.setSelection(extendTo(this.sel, focus));
        this.reveal(cell);
        return;
      }
    }
  };

  private scrollDragTo(position: number): void {
    if (this.drag?.kind !== "scroll") return;
    if (this.drag.axis === "y") {
      const thumb = this.verticalThumb();
      if (!thumb) return;
      const y = scrollFromThumb(position - this.drag.pointerOffset, thumb.length, this.verticalTrack().length, this.contentHeight(), this.bodyHeight());
      this.scrollTo(this.scrollX, y);
    } else {
      const thumb = this.horizontalThumb();
      if (!thumb) return;
      const x = scrollFromThumb(
        position - this.drag.pointerOffset,
        thumb.length,
        this.horizontalTrack().length,
        this.horizontalExtent(),
        this.scrollViewWidth(),
      );
      this.scrollTo(x, this.scrollY);
    }
    this.invalidate();
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
    const drag = this.drag;
    if (!drag) return;
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
    this.drag = null;
    if (drag.kind === "move" && this.table) {
      this.canvas.style.cursor = "default";
      if (!drag.active) {
        // 動かさずに離したら、見出しを押したのと同じ（その列だけを選ぶ）
        this.selectHit({ kind: "header", col: drag.col }, false);
        this.actions.headerClicked?.(drag.col);
      } else {
        const to = moveTarget(drag.start, drag.count, drag.gap);
        if (to !== null) this.actions.moveColumns?.(this.table.id, drag.start, drag.count, to);
      }
    }
    if (drag.kind === "resize" && this.table) {
      const meta = this.table.columns[drag.col];
      const w = this.widths[drag.col]!;
      if (meta && w !== meta.width) this.actions.resizeColumn(this.table.id, meta.id, w);
    }
    this.invalidate();
  };

  private readonly onPointerLeave = (): void => {
    this.setSummaryHover(-1);
    this.setHover({ kind: "none" });
    this.hoverLink = null;
  };

  /** セルの値がリンクなら開く先を返す（テキストの列で、値の全体が Web のアドレスかメールアドレスのとき） */
  private linkAt(row: number, col: number): string | null {
    if (this.table?.columns[col]?.type !== "text") return null;
    const value = this.cache.getCell(row, col);
    return value ? linkTarget(value) : null;
  }

  /**
   * リンクのセルの上なら、行き先と開き方を出し、Ctrl（Mac は ⌘ も）を押していれば指の形にする。
   * 計算できなかった計算列のセルの上なら、その理由を出す。どちらかなら true（見出しのボタンの扱いはしない）
   */
  private setLinkHover(hit: Hit, event: PointerEvent): boolean {
    const onCell = hit.kind === "cell" && event.pointerType === "mouse";
    const target = onCell ? this.linkAt(hit.row, hit.col) : null;
    const problem = onCell && !target && this.table?.columns[hit.col]?.formula !== undefined ? this.cache.getError(hit.row, hit.col) : null;
    const title = target
      ? msg.grid.openLink(target.replace(/^mailto:/, ""), IS_MAC_PLATFORM ? "⌘" : "Ctrl+")
      : problem
        ? msg.grid.cannotCompute(problem)
        : null;
    if (title === null) {
      if (this.hoverLink !== null) {
        this.hoverLink = null;
        this.canvas.removeAttribute("title");
        this.canvas.style.cursor = "default";
      }
      return false;
    }
    if (this.hoverButton !== null || this.hoverCol !== -1) this.setHover({ kind: "none" });
    if (title !== this.hoverLink) {
      this.hoverLink = title;
      this.canvas.title = title;
    }
    this.canvas.style.cursor = target && (event.ctrlKey || event.metaKey) ? "pointer" : "default";
    return true;
  }

  /** マウスを乗せている見出しの列を覚え、変わったら描き直す。ボタンの上なら、押すと何が起きるかを出す */
  private setHover(hit: Hit): void {
    const col =
      hit.kind === "header" ||
      hit.kind === "sortButton" ||
      hit.kind === "filterButton" ||
      hit.kind === "typeIcon" ||
      hit.kind === "resize"
        ? hit.col
        : -1;
    const button: HeaderButton | null =
      hit.kind === "sortButton"
        ? "sort"
        : hit.kind === "filterButton"
          ? "filter"
          : hit.kind === "typeIcon"
            ? "type"
            : null;
    if (col === this.hoverCol && button === this.hoverButton) return;
    this.hoverCol = col;
    this.hoverButton = button;
    const meta = button ? this.table!.columns[col]! : null;
    if (meta && button === "sort") {
      this.canvas.title = nextSortDirection(this.table!.sorted, meta.id) === "asc" ? msg.grid.sortAsc(meta.name) : msg.grid.sortDesc(meta.name);
    } else if (meta && button === "type") {
      this.canvas.title = msg.grid.typeButton(this.typeIconTitle(col));
    } else if (meta && button === "filter") {
      this.canvas.title = this.isFiltered(col) ? msg.grid.filterChange(meta.name) : msg.grid.filterBy(meta.name);
    } else this.canvas.removeAttribute("title");
    this.invalidate();
  }

  /**
   * 右下のつまみで続きを入れる範囲：選んだ範囲を表の中（下の空の行・右端の空の列を除く）に縮めたもの。
   * 入れ替えた表示のとき・下に行がないとき・範囲が表の外のときは null
   */
  private fillRange(): CellRange | null {
    const table = this.table;
    if (!table || this.locked) return null;
    const r = rangeOf(this.sel);
    const range = { rowStart: r.rowStart, rowEnd: Math.min(r.rowEnd, table.rowCount), colStart: r.colStart, colEnd: Math.min(r.colEnd, table.columns.length) };
    if (range.rowEnd <= range.rowStart || range.colEnd <= range.colStart || range.rowEnd >= table.rowCount) return null;
    return range;
  }

  /** (x, y) が右下のつまみの上か */
  private onFillHandle(x: number, y: number): boolean {
    const h = this.fillHandle;
    return h !== null && Math.abs(x - h.x) <= FILL_HANDLE_HIT && Math.abs(y - h.y) <= FILL_HANDLE_HIT;
  }

  private readonly onDoubleClick = (event: MouseEvent): void => {
    const { x, y } = this.localPoint(event);
    const hit = this.hitTest(x, y);
    if (this.transposed) {
      if (hit.kind === "cell" || hit.kind === "header") this.actions.readOnlyBlocked?.();
      return;
    }
    const range = this.onFillHandle(x, y) ? this.fillRange() : null;
    if (range && this.table) {
      this.actions.fillDown?.(this.table.id, range);
      return;
    }
    if (hit.kind === "resize") {
      this.autoFitColumns(hit.col);
      return;
    }
    if (hit.kind === "cell" && !this.onCheckbox(hit, x)) void this.editor.begin();
    else if (hit.kind === "header" && this.table && hit.col < this.table.columns.length) this.actions.headerDoubleClicked?.(hit.col);
  };

  /**
   * 列の右端のダブルクリック：列の幅を、列名と値がちょうど入る幅にする（上限 AUTO_FIT_MAX_WIDTH）。
   * 列を丸ごと選んでいて、その中の列の右端なら、選んだ列をそれぞれ合わせる。
   * 値は、見えている行とその前後の読み込み済みの行だけを測る（100万行でも止まらないように。2026-12-12 に開発者が決めた）
   */
  private autoFitColumns(col: number): void {
    const table = this.table;
    if (!table || col >= table.columns.length) return;
    const range = rangeOf(this.sel);
    const wholeColumns = range.rowStart === 0 && range.rowEnd >= table.rowCount;
    const cols = wholeColumns && col >= range.colStart && col < range.colEnd ? range.colEnd - range.colStart : 1;
    const start = cols > 1 ? range.colStart : col;
    for (let c = start; c < start + cols && c < table.columns.length; c++) {
      const meta = table.columns[c]!;
      const w = this.fitWidth(c);
      if (w === this.widths[c]) continue;
      this.widths[c] = w;
      this.actions.resizeColumn(table.id, meta.id, w);
    }
    this.invalidate();
  }

  /** 列名と、読み込み済みの行の値がちょうど入る列の幅（倍率 1 のときの px） */
  private fitWidth(col: number): number {
    const table = this.table!;
    const meta = table.columns[col]!;
    const { ctx } = this;
    ctx.font = theme.headerFont;
    // 列名：左の余白・型のアイコン・列名・右の余白 4px と線
    let need = theme.cellPaddingX + TYPE_ICON_SPACE + ctx.measureText(meta.name).width + 4 + 1;
    const rows = visibleRows(this.scrollY, this.bodyHeight(), theme.rowHeight, this.rows);
    const first = Math.max(0, rows.first - AUTO_FIT_ROW_MARGIN);
    const last = Math.min(table.rowCount, rows.last + AUTO_FIT_ROW_MARGIN);
    // 選択肢は札の中に描くので、札の左右の余白（16px）を足す
    const extra = meta.type === "choice" ? 16 : 0;
    ctx.font = meta.type === "choice" ? theme.chipFont : theme.font;
    for (let row = first; row < last; row++) {
      const value = this.cache.getCell(row, col);
      if (value === undefined || value === "") continue;
      need = Math.max(need, ctx.measureText(oneLine(value)).width + extra + theme.cellPaddingX * 2 + 1);
      if (need >= AUTO_FIT_MAX_WIDTH) break;
    }
    return clamp(Math.ceil(need), MIN_COLUMN_WIDTH, AUTO_FIT_MAX_WIDTH);
  }

  /** 入力していないときのキー操作。処理したら true */
  private idleKey(e: KeyboardEvent): boolean {
    const table = this.table;
    if (!table) return false;
    if (this.transposed) return this.transposedKey(e);
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key;
    if (mod && !e.altKey) {
      const k = key.toLowerCase();
      if (k === "z") {
        if (e.shiftKey) this.actions.redo();
        else this.actions.undo();
        return true;
      }
      if (k === "y" && e.ctrlKey) {
        this.actions.redo();
        return true;
      }
      if (k === "c" || k === "x") {
        this.copySelection(k === "x");
        return true;
      }
      if (k === "a") {
        this.selectHit({ kind: "corner" }, false);
        return true;
      }
    }
    if (key === "ContextMenu" || (key === "F10" && e.shiftKey)) {
      this.openMenuAtActive();
      return true;
    }
    const page = Math.max(1, Math.floor(this.bodyHeight() / theme.rowHeight) - 1);
    const far = 1e9;
    switch (key) {
      case "ArrowDown":
        this.moveSelection(mod ? far : 1, 0, e.shiftKey, mod);
        return true;
      case "ArrowUp":
        this.moveSelection(mod ? -far : -1, 0, e.shiftKey, mod);
        return true;
      case "ArrowRight":
        this.moveSelection(0, mod ? far : 1, e.shiftKey, mod);
        return true;
      case "ArrowLeft":
        this.moveSelection(0, mod ? -far : -1, e.shiftKey, mod);
        return true;
      case "Tab":
        this.tabMove(e.shiftKey ? -1 : 1);
        return true;
      case "Enter":
        // 入力していないときの Enter は、編集を始めずに下へ移る（Shift+Enter は上へ。Excel と同じ。2026-12-09 に開発者が決めた）。
        // 範囲を選んでいても、起点のセルの下へ1つのセルとして移る。
        // Tab で横へ動いてきたあとなら、次の行の始めの列へ戻る。修飾キー付きは何もしない（編集は F2・ダブルクリック・打ち始め）
        if (mod || e.altKey) return true;
        // 最後の行（か「＋」の行）では、空の行を1行足してそこへ移る（必要な行を先に用意してから入力するため。2026-12-09 に開発者が決めた）
        const rowsNow = Math.max(table.rowCount, this.appendedRows);
        if (!e.shiftKey && !this.locked && this.sel.anchor.row >= rowsNow - 1) {
          const run = this.tabRun;
          const { anchor } = this.sel;
          const col = run && run.at.row === anchor.row && run.at.col === anchor.col ? run.originCol : anchor.col;
          this.tabRun = null;
          this.appendedRows = rowsNow + 1;
          this.actions.appendRow?.(table.id, rowsNow);
          this.setSelection(single(rowsNow, col));
          this.reveal(this.sel.anchor);
          return true;
        }
        if (!e.shiftKey && this.returnFromTabRun()) return true;
        this.tabRun = null;
        this.moveSelection(e.shiftKey ? -1 : 1, 0, false);
        return true;
      case "PageDown":
        this.moveSelection(page, 0, e.shiftKey);
        return true;
      case "PageUp":
        this.moveSelection(-page, 0, e.shiftKey);
        return true;
      case "Home":
        this.moveSelection(mod ? -far : 0, -far, e.shiftKey, true);
        return true;
      case "End":
        this.moveSelection(mod ? far : 0, far, e.shiftKey, true);
        return true;
      case "Delete":
      case "Backspace":
        if (this.locked) this.actions.readOnlyBlocked?.();
        else this.actions.clearCells(table.id, rangeOf(this.sel));
        return true;
      case " ":
        if (table.columns[this.sel.anchor.col]?.type === "boolean" && !mod) {
          if (this.locked) this.actions.readOnlyBlocked?.();
          else this.toggleBoolean(this.sel.anchor);
          return true;
        }
        return false;
      default:
        return false;
    }
  }

  /**
   * 入れ替えた表示（読み取りのみ）のキー操作。矢印は見た目の向きに動く（→ で次の件＝元の次の行、↓ で元の次の列）。
   * 値を変えるキー（Delete・Enter・F2・元に戻すなど）は理由を出して止める。処理したら true
   */
  private transposedKey(e: KeyboardEvent): boolean {
    const table = this.table!;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key;
    if (mod && !e.altKey) {
      const k = key.toLowerCase();
      if (k === "c") {
        this.copySelection(false);
        return true;
      }
      if (k === "a") {
        this.selectHit({ kind: "corner" }, false);
        return true;
      }
      if (k === "x" || k === "z" || (k === "y" && e.ctrlKey)) {
        this.actions.readOnlyBlocked?.();
        return true;
      }
    }
    if (key === "ContextMenu" || (key === "F10" && e.shiftKey)) return true;
    const page = Math.max(1, Math.floor(this.bodyHeight() / theme.rowHeight) - 1);
    const far = 1e9;
    switch (key) {
      case "ArrowRight":
        this.moveSelection(mod ? far : 1, 0, e.shiftKey);
        return true;
      case "ArrowLeft":
        this.moveSelection(mod ? -far : -1, 0, e.shiftKey);
        return true;
      case "ArrowDown":
        this.moveSelection(0, mod ? far : 1, e.shiftKey);
        return true;
      case "ArrowUp":
        this.moveSelection(0, mod ? -far : -1, e.shiftKey);
        return true;
      case "Tab":
        this.moveSelection(e.shiftKey ? -1 : 1, 0, false);
        return true;
      case "PageDown":
        this.moveSelection(0, page, e.shiftKey);
        return true;
      case "PageUp":
        this.moveSelection(0, -page, e.shiftKey);
        return true;
      case "Home":
        this.moveSelection(-far, mod ? -far : 0, e.shiftKey);
        return true;
      case "End":
        this.moveSelection(far, mod ? far : 0, e.shiftKey);
        return true;
      case "Enter":
        // 見た目の下（元の次の列）へ移る。Shift+Enter は上へ
        if (!mod && !e.altKey) this.moveSelection(0, e.shiftKey ? -1 : 1, false);
        return true;
      case "Delete":
      case "Backspace":
      case "F2":
        this.actions.readOnlyBlocked?.();
        return true;
      case " ":
        if (table.columns[this.sel.anchor.col]?.type === "boolean" && !mod) {
          this.actions.readOnlyBlocked?.();
          return true;
        }
        return false;
      default:
        return false;
    }
  }

  private readonly editorHost = {
    activeRect: () => this.cellRect(this.sel.anchor.row, this.sel.anchor.col),
    activeColumn: () => {
      const table = this.table;
      if (!table) return null;
      return table.columns[this.sel.anchor.col] ?? (this.sel.anchor.col === table.columns.length ? GHOST_META : null);
    },
    formulaColumns: () => {
      const table = this.table;
      if (!table) return null;
      const col = this.sel.anchor.col;
      const meta = table.columns[col];
      // 型がまだ決まっていない空の列と、右端の空の列は「=」で計算列になる。計算列は「=」から数式を直せる
      if (meta ? meta.formula === undefined && !table.undecided.includes(meta.id) : col !== table.columns.length) return null;
      return table.columns.filter((_, i) => i !== col).map((c) => c.name);
    },
    formulaConstants: () => this.actions.formulaConstants?.() ?? [],
    formulaTables: () => this.actions.formulaTables?.() ?? [],
    revealActive: () => this.reveal(this.sel.anchor),
    loadText: async () => {
      const table = this.table;
      const meta = table?.columns[this.sel.anchor.col];
      // 空の行・列はいつも空
      if (!table || !meta || this.sel.anchor.row >= table.rowCount) return "";
      return this.actions.getEditText(table.id, this.sel.anchor.row, meta.id);
    },
    commit: async (text: string, addChoice: boolean): Promise<CommitResult> => {
      const table = this.table;
      const { row, col } = this.sel.anchor;
      if (!table || row > table.rowCount || col > table.columns.length) return { ok: true };
      const meta = table.columns[col];
      const result = await this.actions.setCell(table.id, row, meta?.id ?? null, text, addChoice);
      if (!result.ok) return result;
      // 空の行・列に入力して表が広がったら、次の移動（Enter で下へ など）の前に広げておく
      if (result.table && this.table?.id === result.table.id) this.setTable(result.table);
      this.patchCell(row, col, result.display);
      return { ok: true };
    },
    afterCommit: (move: AfterCommit) => {
      if (move === "right" || move === "left") {
        this.tabMove(move === "right" ? 1 : -1);
        return;
      }
      if (move === "down" && this.returnFromTabRun()) return;
      this.tabRun = null;
      const d: Record<AfterCommit, [number, number]> = { down: [1, 0], up: [-1, 0], right: [0, 1], left: [0, -1], none: [0, 0] };
      const [dr, dc] = d[move];
      if (dr !== 0 || dc !== 0) this.moveSelection(dr, dc, false);
    },
    idleKey: (e: KeyboardEvent) => this.idleKey(e),
    editInTextPanel: (draft: { text: string; caret: number } | null) => this.actions.editInTextPanel?.(draft),
    readOnly: () => this.locked,
    formulaColumn: () => this.table?.columns[this.sel.anchor.col]?.formula !== undefined,
    blocked: () => {
      const formula = this.table?.columns[this.sel.anchor.col];
      if (!this.locked && formula?.formula !== undefined) this.actions.formulaBlocked?.(formula.name);
      else this.actions.readOnlyBlocked?.();
    },
    paste: (text: string) => {
      const table = this.table;
      if (!table) return;
      if (this.locked) {
        this.actions.readOnlyBlocked?.();
        return;
      }
      const values = parseTsv(text);
      if (values.length === 0) return;
      const { row, col } = this.sel.anchor;
      this.actions.pasteCells(table.id, row, col, values);
      // 貼り付けた範囲を選ぶ（行が増えた分は、新しい表の情報が届いたときに収まる）
      const width = values.reduce((w, r) => Math.max(w, r.length), 0);
      this.sel = { anchor: { row, col }, focus: { row: row + values.length - 1, col: col + width - 1 } };
      this.actions.selectionChanged?.(this.sel);
      this.invalidate();
    },
  };

  private localPoint(event: PointerEvent | MouseEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / this.zoom, y: (event.clientY - rect.top) / this.zoom };
  }
}

/** 表の中で見せる形：改行を「↵」の印にして1行に並べる。セルの幅より先は描かないので、長い値は先頭だけを使う */
const IS_MAC_PLATFORM = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export function oneLine(value: string): string {
  const head = value.length > DRAWN_TEXT_MAX ? value.slice(0, DRAWN_TEXT_MAX) : value;
  return head.includes("\n") || head.includes("\r") ? head.replaceAll(/\r?\n|\r/g, NEWLINE_MARK) : head;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  if (w <= 0 || h <= 0) return;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(w, h) / 2);
  ctx.fill();
}

export type { Selection } from "./selection";
