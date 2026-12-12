import type { CellRange, TableInfo } from "../shared/protocol";
import { MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH } from "../shared/schema";
import { parseTsv } from "../shared/tsv";
import { nextSortDirection, sortKeyOf } from "../shared/sort";
import { CellEditor, type AfterCommit, type CommitResult } from "./CellEditor";
import { clamp, moveTarget, type Thumb } from "./geometry";
import { linkTarget } from "../shared/links";
import {
  AUTO_FIT_MAX_WIDTH,
  AUTO_FIT_ROW_MARGIN,
  FILL_HANDLE_HIT,
  GHOST_META,
  MOVE_THRESHOLD,
  TRANSPOSED_NAME_MAX,
  TRANSPOSED_NAME_MIN,
  TYPE_ICON_SPACE,
  clampZoom,
  pickableColumn,
  type FindMarks,
  type FrameInfo,
  type GridActions,
  type HeaderButton,
  type Hit,
} from "./gridTypes";
import { GridLayout } from "./GridLayout";
import { oneLine } from "./paintParts";
import { paintGrid } from "./paintGrid";
import {
  createPaintState,
  fillHandleAt,
  fillRange,
  headerButtonShown,
  isFiltered,
  isLocked,
  isRepeatHidden,
  rowLabel,
  stickyRepeat,
  summaryCell,
  typeIconKind,
  type PaintState,
  type SummaryCell,
} from "./paintState";
import { RowCache, type FetchRows } from "./rowCache";
import { clampSelection, contains, extendTo, move, rangeOf, single, type Cell, type Selection } from "./selection";
import { theme } from "./theme";
import { typeIconLabel } from "./typeIcons";
import { msg } from "../shared/i18n";

const noRows: FetchRows = async () => ({ columns: [] });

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
  /**
   * 位置の計算と、位置を決める値（列の幅・表の広さ・スクロールの位置・表示倍率・入れ替え・いまのテーブル）の持ち主。
   * ここからは値を読むだけにし（Readonly）、変えるときは GridLayout の操作を呼ぶ
   */
  private readonly layout: Readonly<GridLayout> = new GridLayout();
  /** 描くのに使う状態（選択・マウスの位置・検索の結果など）。描く関数にはこれを渡し、描く関数は読むだけ */
  private readonly view: PaintState;
  /**
   * 右のパネルの数式の欄で打っている途中に、表の列（col）を押したときに呼ぶ。列名を入れたら（押したことを使ったら）true。
   * false なら、ふつうに押したことにする。数式の欄にカーソルがないときは null
   */
  columnPicker: ((col: number) => boolean) | null = null;
  /** マウスを乗せているセルに出している説明（リンクの行き先か、計算できない理由） */
  private hoverLink: string | null = null;
  /** 選んだ範囲の右下のつまみの中心（入れ物の中の座標）。描いていなければ null */
  private fillHandle: { x: number; y: number } | null = null;
  /** Mac の Ctrl+クリックでリンクを開いたとき、続けて来る右クリックのメニューを出さない */
  private suppressMenu = false;
  private frame = 0;
  /** Tab で右へ入力していったときの、始めの列（Enter で次の行のその列へ戻る） */
  private tabRun: { originCol: number; at: Cell } | null = null;
  /**
   * 最後の行の Enter で足すのを頼んだあとの行数（足し終わった表が届くまで）。届く前に続けて Enter を押しても、
   * 足した行の続きに足していけるよう、選んだセルを先に新しい行へ動かしておく（0 なら頼んでいない）
   */
  private appendedRows = 0;
  /** 画面側に知らせた、表に入りきらずに固定していない列の数 */
  private unfitFrozen = 0;
  private readonly frameListeners = new Set<(info: FrameInfo) => void>();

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
    this.view = createPaintState(this.layout, this.cache);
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

  /** いまのテーブル（layout が持つ） */
  private get table(): TableInfo | null {
    return this.layout.table;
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
    this.layout.setTable(table);
    const fetch: FetchRows = table ? (start, count) => this.actions.fetchRows(table.id, start, count) : noRows;
    if (!sameTable) {
      this.view.found = null;
      this.layout.resetScroll();
      this.view.sel = single(0, 0);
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
      const active = prev.columns[this.view.sel.anchor.col];
      if (this.editor.isEditing && active && active.id !== table.columns[this.view.sel.anchor.col]?.id) this.editor.cancel();
    }
    this.prepareColumns();
    this.measureRowNumbers();
    // 行や列が減ってはみ出したら収める（画面側にも知らせる）
    if (!sameTable || !table || table.rowCount >= this.appendedRows) this.appendedRows = 0;
    if (table) {
      const [rows, cols] = this.selectableSize();
      this.setSelection(clampSelection(this.view.sel, Math.max(rows, this.appendedRows), cols), sameTable);
    }
    this.scrollTo(this.layout.scrollX, this.layout.scrollY);
    this.notifyUnfitFrozen();
    this.invalidate();
  }

  /** 固定できている列の数が変わったら、画面側に知らせる（列の設定に出す） */
  private notifyUnfitFrozen(): void {
    const count = this.layout.unfitFrozen();
    if (count === this.unfitFrozen) return;
    this.unfitFrozen = count;
    this.actions.unfitFrozenChanged?.(count);
  }

  /** 行番号の欄の幅（いちばん大きい行番号が入る幅） */
  private measureRowNumbers(): void {
    const table = this.table;
    this.ctx.font = theme.font;
    // 絞り込み中は、絞り込む前の行番号を出すので、全部の行数で幅を決める
    const digits = (table?.filter?.totalRows ?? table?.rowCount ?? 0).toLocaleString("ja-JP");
    this.layout.setRowNumberWidth(Math.max(48, Math.ceil(this.ctx.measureText(digits).width) + theme.cellPaddingX * 2));
  }

  /** アプリに入れたフォント（Noto Sans Mono）を読み込み終えたら、測り直して描き直す（読み込む前はほかのフォントで描いているため） */
  private readonly onFontsLoaded = (): void => {
    this.measureRowNumbers();
    this.notifyUnfitFrozen();
    this.invalidate();
  };

  /** 検索で見つけたセルを塗る（null なら消す）。rows は行の順に並んでいること */
  setFindMarks(marks: FindMarks | null): void {
    this.view.found = marks;
    this.invalidate();
  }

  /** 描画のたびに呼ばれる（性能の計測とテストに使う） */
  onFrame(listener: (info: FrameInfo) => void): () => void {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  }

  scrollTo(x: number, y: number): void {
    if (this.layout.scrollTo(x, y)) this.invalidate();
  }

  get scrollPosition(): { x: number; y: number } {
    return { x: this.layout.scrollX, y: this.layout.scrollY };
  }

  get selection(): Selection {
    return this.view.sel;
  }

  /** 選択中の範囲（終わりは含まない） */
  get selectedRange(): CellRange {
    return rangeOf(this.view.sel);
  }

  select(selection: Selection): void {
    if (!this.table) return;
    this.appendedRows = 0;
    const [rows, cols] = this.selectableSize();
    this.setSelection(clampSelection(selection, rows, cols));
    this.reveal(this.view.sel.focus);
  }

  /**
   * colStart 列目から colEnd 列目の手前までの列全体を選ぶ（見出しを押したときと同じ選び方）。スクロールの位置は動かさない。
   * 並べ替えや「グループ化」のあとに、どの列に対して行ったかが分かるように使う
   */
  selectColumns(colStart: number, colEnd = colStart + 1): void {
    if (!this.table) return;
    const last = Math.max(colStart, colEnd - 1);
    this.setSelection(clampSelection({ anchor: { row: 0, col: colStart }, focus: { row: this.lastDataRow(), col: last } }, this.layout.rows, this.layout.cols));
  }

  /** 選んだ範囲をクリップボードへ（cut なら値を消す） */
  copySelection(cut: boolean): void {
    if (!this.table) return;
    if (cut && this.locked) {
      this.actions.readOnlyBlocked?.();
      return;
    }
    this.actions.copyCells(this.table.id, rangeOf(this.view.sel), cut, this.layout.transposed);
  }

  /** 値を変えられないか（行と列を入れ替えた表示か、読み取り専用のテーブル） */
  private get locked(): boolean {
    return isLocked(this.view);
  }

  /** 行と列を入れ替えた表示か */
  get isTransposed(): boolean {
    return this.layout.transposed;
  }

  /** 画面の言語を変えたあと：読み上げの名前を入れ直し、描き直す */
  applyLabels(): void {
    this.canvas.setAttribute("aria-label", this.layout.transposed ? msg.grid.tableTransposed : msg.grid.table);
    this.canvas.removeAttribute("title");
    this.editor.applyLabels();
    this.invalidate();
  }

  /**
   * 行と列を入れ替えた表示にする・やめる。データと選択はそのままで、見せ方だけを変える。
   * 入れ替えたあいだは読み取りのみなので、一番下の空の行・右端の空の列は出さない（選んでいれば値のあるところへ戻す）
   */
  setTransposed(on: boolean): void {
    if (on === this.layout.transposed) return;
    this.editor.cancel();
    this.layout.setTransposed(on);
    this.view.drag = null;
    this.view.hoverCol = -1;
    this.view.hoverButton = null;
    this.canvas.removeAttribute("title");
    this.canvas.style.cursor = "default";
    this.canvas.setAttribute("aria-label", on ? msg.grid.tableTransposed : msg.grid.table);
    if (this.table) {
      const [rows, cols] = this.selectableSize();
      this.setSelection(clampSelection(this.view.sel, rows, cols));
      this.reveal(this.view.sel.focus);
    }
    this.invalidate();
  }

  /** 選べる行と列の数（入れ替えた表示では、一番下の空の行・右端の空の列を除く） */
  private selectableSize(): [number, number] {
    const table = this.table;
    if (!table || !this.layout.transposed) return [this.layout.rows, this.layout.cols];
    return [Math.max(1, table.rowCount), Math.max(1, table.columns.length)];
  }

  /** タブ区切りのテキストを、選んだセルを起点に貼り付ける */
  pasteText(text: string): void {
    this.editorHost.paste(text);
  }

  /** セルの位置（キャンバスの左上からの CSS px。入れ替えた表示でも、見えている位置）。見えていなければ null。テスト用 */
  cellBox(row: number, col: number): { x: number; y: number; width: number; height: number } | null {
    const rect = this.layout.cellRect(row, col);
    if (!rect) return null;
    const z = this.layout.zoom;
    return { x: rect.x * z, y: rect.y * z, width: rect.w * z, height: rect.h * z };
  }

  /** 右下のつまみの中心（キャンバスの左上からの CSS px）。出ていなければ null。テスト用 */
  get fillHandlePoint(): { x: number; y: number } | null {
    const h = this.fillHandle;
    return h && { x: h.x * this.layout.zoom, y: h.y * this.layout.zoom };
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
    const w = this.layout.widths[col];
    if (value === undefined || w === undefined) return undefined;
    this.ctx.font = theme.font;
    return this.view.fitter.fit(this.ctx, oneLine(value), w - theme.cellPaddingX * 2);
  }

  /** 左の行番号に出す文字。テスト用 */
  rowLabel(row: number): string {
    return rowLabel(this.view, row);
  }

  /** 絞り込みのボタンの表示：hidden（見せない）・off・on（条件がある）。テスト用 */
  filterButtonState(col: number): "hidden" | "off" | "on" {
    if (!this.headerButtonBox(col, "filter")) return "hidden";
    return isFiltered(this.view, col) ? "on" : "off";
  }

  /** 列の見出しの、画面（ビューポート）上の位置。絞り込みの欄を出す場所に使う。見えていなければ null */
  headerScreenRect(col: number): { left: number; top: number; right: number; bottom: number } | null {
    const w = this.layout.widths[col];
    if (!this.table || w === undefined || this.layout.transposed) return null;
    const box = this.canvas.getBoundingClientRect();
    const z = this.layout.zoom;
    const x = Math.max(this.layout.columnX(col), this.layout.rowNumberWidth);
    const right = Math.min(this.layout.columnX(col) + w, this.layout.width);
    if (right <= x) return null;
    return { left: box.left + x * z, top: box.top, right: box.left + right * z, bottom: box.top + theme.headerHeight * z };
  }

  /** 見出しのボタンの位置（キャンバスの左上からの CSS px）。見えていなければ null。テスト用 */
  headerButtonBox(col: number, button: HeaderButton): { x: number; y: number; width: number; height: number } | null {
    const rect = this.layout.headerButtonRect(col, button);
    if (!rect || !headerButtonShown(this.view, col, button)) return null;
    const z = this.layout.zoom;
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


  /** 「グループ化」列で、このセルの値をその行に描かないか。テスト用 */
  isRepeatHidden(row: number, col: number): boolean {
    return isRepeatHidden(this.view, row, col);
  }

  /** 「グループ化」列で、この行の上の横線を引かないか（上の行と同じ値のまとまりの途中）。テスト用 */
  isRowLineMerged(row: number, col: number): boolean {
    const rank = this.view.repeatRank[col] ?? -1;
    return rank >= 0 && row > 0 && row < (this.table?.rowCount ?? 0) && this.cache.isRepeat(row, rank);
  }

  /** 「グループ化」列で、画面の一番上にかかっている行と、その値を描く位置。テスト用 */
  stickyRepeat(col: number): { row: number; y: number } | null {
    return stickyRepeat(this.view, col);
  }

  get zoomLevel(): number {
    return this.layout.zoom;
  }

  /** 表示倍率を変える（ZOOM_MIN〜ZOOM_MAX）。スクロール位置（左上の行・列）は保つ */
  setZoom(zoom: number): void {
    const next = clampZoom(zoom);
    if (next === this.layout.zoom) return;
    this.layout.setZoom(next);
    this.overlay.style.transform = next === 1 ? "" : `scale(${next})`;
    this.overlay.style.width = `${100 / next}%`;
    this.overlay.style.height = `${100 / next}%`;
    this.resize();
    this.actions.zoomChanged?.(next);
  }

  /**
   * 列名を描いている場所の、画面（ビューポート）上の位置。列名をその場で変える入力欄を重ねるのに使う。
   * 列が見えていなければ（横にスクロールして外れた、固定した列の下に隠れたなど）null
   */
  columnNameRect(col: number): { left: number; top: number; width: number; height: number; zoom: number } | null {
    // col が列の数と同じなら、右端の空の列（見出しの Tab で移ってきて、名前を入れたら列を足す）
    if (!this.table || col > this.table.columns.length || this.layout.transposed) return null;
    const x = this.layout.columnX(col);
    const w = this.layout.widths[col]!;
    const left = col < this.layout.frozen ? this.layout.rowNumberWidth : this.layout.frozenRight();
    const right = this.layout.rowNumberWidth + this.layout.bodyWidth();
    if (x < left - 1 || x + w > right + 1) return null;
    const box = this.canvas.getBoundingClientRect();
    const z = this.layout.zoom;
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
    if (this.layout.transposed) this.reveal({ row: Math.min(this.view.sel.anchor.row, Math.max(0, (this.table?.rowCount ?? 1) - 1)), col });
    else this.scrollTo(this.layout.revealX(col), this.layout.scrollY);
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

  /** 入力中のセルがあれば確定する。型に合わず確定できなければ false（入力欄に理由が出る） */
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

  /** 列ごとの見せ方（選択肢の色・グループ化の順）を取り直し、入れ替えた表示の列名の欄の幅を測る */
  private prepareColumns(): void {
    const columns = this.table?.columns ?? [];
    this.view.chipColors = columns.map((c) =>
      c.type === "choice" ? new Map(c.options.map((o) => [o.label, o.color])) : null,
    );
    let rank = 0;
    this.view.repeatRank = columns.map((c) => (c.hideRepeats ? rank++ : -1));
    // 入れ替えた表示の、左の列名の欄の幅（型のアイコンと、いちばん長い列名が入る幅）
    this.ctx.font = theme.headerFont;
    let longest = 0;
    for (const c of columns) longest = Math.max(longest, this.ctx.measureText(c.name).width);
    this.ctx.font = theme.font;
    this.layout.setNameWidth(clamp(Math.ceil(longest) + theme.cellPaddingX * 2 + TYPE_ICON_SPACE, TRANSPOSED_NAME_MIN, TRANSPOSED_NAME_MAX));
  }

  /** 集計行のマウスを乗せている列を変える（変わったら描き直す） */
  private setSummaryHover(col: number): void {
    if (col === this.view.summaryHoverCol) return;
    this.view.summaryHoverCol = col;
    this.invalidate();
  }

  private resize(): void {
    const rect = this.container.getBoundingClientRect();
    // 狭くなる前に選んだセルが見えていたか（狭くなって右に隠れたら、見えるところまでスクロールする）
    const { layout } = this;
    const col = this.view.sel.anchor.col;
    const wasShown = !layout.transposed && this.table !== null && layout.isColumnShown(col);
    const before = layout.width;
    const frozenBefore = layout.frozen;
    const dpr = window.devicePixelRatio || 1;
    const cssWidth = Math.max(0, Math.floor(rect.width));
    const cssHeight = Math.max(0, Math.floor(rect.height));
    layout.resize(cssWidth, cssHeight);
    this.canvas.width = Math.floor(cssWidth * dpr);
    this.canvas.height = Math.floor(cssHeight * dpr);
    this.ctx.setTransform(dpr * layout.zoom, 0, 0, dpr * layout.zoom, 0, 0);
    this.scrollTo(layout.scrollX, layout.scrollY);
    // 狭くなって選んだセルが右に隠れたら（右のパネルを開いたときなど）、見えるところまでスクロールする。
    // 広くなって固定する列が増え、その下に隠れたときも同じ
    if (wasShown && (layout.width < before || layout.frozen > frozenBefore) && !layout.isColumnShown(col)) this.reveal(this.view.sel.anchor);
    this.notifyUnfitFrozen();
    this.invalidate(true);
  }

  // ---- 選択 ----

  private setSelection(selection: Selection, notify = true): void {
    const changed =
      selection.anchor.row !== this.view.sel.anchor.row ||
      selection.anchor.col !== this.view.sel.anchor.col ||
      selection.focus.row !== this.view.sel.focus.row ||
      selection.focus.col !== this.view.sel.focus.col;
    this.view.sel = selection;
    if (changed && notify) this.actions.selectionChanged?.(selection);
    this.invalidate();
  }

  /** セルが見えるところまでスクロールする */
  private reveal(cell: Cell): void {
    if (this.layout.reveal(cell)) this.invalidate();
  }

  /** 選択を動かす。toData なら、値の入る範囲（空の行・列の手前）までで止める（Ctrl+矢印など） */
  private moveSelection(dRow: number, dCol: number, extend: boolean, toData = false): void {
    const table = this.table;
    if (!table) return;
    // 入れ替えた表示では、空の行・列へは動かない
    if (this.layout.transposed) toData = true;
    const rows = toData ? Math.max(1, table.rowCount) : this.layout.rows;
    const cols = toData ? Math.max(1, table.columns.length) : this.layout.cols;
    this.setSelection(move(this.view.sel, dRow, dCol, extend, rows, cols));
    this.reveal(this.view.sel.focus);
  }

  /** Tab で横へ動く。続けて Tab で動いているあいだは、始めの列を覚えておく */
  private tabMove(dCol: number): void {
    const { anchor } = this.view.sel;
    const continuing = this.tabRun !== null && this.tabRun.at.row === anchor.row && this.tabRun.at.col === anchor.col;
    const originCol = continuing ? this.tabRun!.originCol : anchor.col;
    this.moveSelection(0, dCol, false);
    this.tabRun = { originCol, at: { ...this.view.sel.anchor } };
  }

  /** Tab で横へ入力してきたあとの Enter なら、次の行の始めの列へ移る。移ったら true */
  private returnFromTabRun(): boolean {
    const run = this.tabRun;
    this.tabRun = null;
    const { anchor } = this.view.sel;
    if (!run || run.at.row !== anchor.row || run.at.col !== anchor.col) return false;
    this.setSelection(single(Math.min(anchor.row + 1, this.layout.rows - 1), run.originCol));
    this.reveal(this.view.sel.anchor);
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
    const missingCells = paintGrid(this.ctx, this.view);
    // つまみは描いた場所でだけ押せるように、描くたびに覚え直す
    this.fillHandle = fillHandleAt(this.view);
    this.editor.reposition();
    if (missingCells === null) return;
    const info: FrameInfo = { missingCells, drawMs: performance.now() - started };
    for (const listener of this.frameListeners) listener(info);
  }

  /** 縞を塗っているか（テスト用）。kind が "row" なら行の縞、"column" なら列の縞 */
  isStriped(row: number, col: number, kind: "row" | "column"): boolean {
    const table = this.table;
    if (!table || row >= table.rowCount || col >= table.columns.length) return false;
    if (kind === "column") return table.columnStripes && col % 2 === 1;
    return table.rowStripes && row % 2 === 1 && (this.view.repeatRank[col] ?? -1) < 0;
  }

  // ---- 集計行 ----

  /** 薄く「集計」と出している集計行の列（マウスを乗せている、集計を選んでいない列。なければ -1）。テストから使う */
  get summaryHintColumn(): number {
    return this.view.summaryHoverCol >= 0 && !this.summaryCell(this.view.summaryHoverCol) ? this.view.summaryHoverCol : -1;
  }

  /** 集計行の列 col に出すもの（集計を選んでいなければ null）。テスト用 */
  summaryCell(col: number): SummaryCell | null {
    return summaryCell(this.view, col);
  }

  /** 集計行の列 col のセルの画面（ビューポート）上の位置（メニューを出す場所）。見えていなければ null */
  summaryScreenRect(col: number): { left: number; top: number; right: number; bottom: number } | null {
    if (!this.table || this.layout.transposed || col >= this.layout.cols) return null;
    const x = this.layout.columnX(col);
    const w = this.layout.widths[col]!;
    const rect = this.canvas.getBoundingClientRect();
    const z = this.layout.zoom;
    const top = this.layout.summaryTop();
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

  /** 複数の列で並べ替えたときの、この列の順番（1 から）。1列だけ・並べ替えていない列は null。テスト用 */
  sortButtonPosition(col: number): number | null {
    const sorted = this.table?.sorted;
    if (!sorted || sorted.length < 2 || !this.headerButtonBox(col, "sort")) return null;
    return sortKeyOf(sorted, this.table!.columns[col]!.id)?.position ?? null;
  }

  /** 型のアイコンの名前。計算列は結果の型を添える（「数式（通貨（¥））」） */
  private typeIconTitle(col: number): string {
    const meta = this.table!.columns[col]!;
    const name = typeIconLabel(typeIconKind(this.view, col), meta.format.currency);
    return meta.formula !== undefined ? msg.grid.formulaResult(name, typeIconLabel(meta.type, meta.format.currency)) : name;
  }

  /** 型のアイコンの位置（キャンバスの左上からの CSS px）。テスト用 */
  typeIconBox(col: number): { x: number; y: number; width: number; height: number } | null {
    const rect = this.layout.typeIconRect(col);
    if (!rect) return null;
    const z = this.layout.zoom;
    return { x: rect.x * z, y: rect.y * z, width: rect.size * z, height: rect.size * z };
  }

  /** 見出しに描いている型のアイコンの名前。テスト用 */
  typeIconName(col: number): string | null {
    const meta = this.table?.columns[col];
    return meta ? this.typeIconTitle(col) : null;
  }

  // ---- 位置から何があるかを調べる ----

  private hitTest(x: number, y: number): Hit {
    return this.layout.hitTest(x, y, this.headerButtonActive);
  }

  /** 見出しのボタンを押せるか。マウスを乗せれば見えるので、見えていなくても押せる（タッチでは、見えているボタンだけ） */
  private readonly headerButtonActive = (col: number, button: HeaderButton): boolean => col === this.view.hoverCol || headerButtonShown(this.view, col, button);

  /** 列 col の見出しをつかむと、選んである列を移せるか（列全体を選んでいて、col がその中にあるとき。右端の空の列は移せない） */
  private movableSelection(col: number): boolean {
    const table = this.table;
    if (!table) return false;
    const range = rangeOf(this.view.sel);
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

  /** 列を移すドラッグ中に、表の左右の端に近づいたら横にスクロールする */
  private autoScrollFrame = 0;
  private readonly autoScroll = (): void => {
    this.autoScrollFrame = 0;
    const drag = this.view.drag;
    if (drag?.kind !== "move" || !drag.active) return;
    const left = this.layout.frozenRight();
    const right = this.layout.rowNumberWidth + this.layout.bodyWidth();
    const zone = 40;
    let dx = 0;
    if (drag.x > right - zone) dx = Math.min(zone, drag.x - (right - zone)) / 2;
    else if (drag.x < left + zone && (this.layout.frozen === 0 || drag.x >= left)) dx = -Math.min(zone, left + zone - drag.x) / 2;
    if (dx === 0) return;
    const before = this.layout.scrollX;
    this.scrollTo(this.layout.scrollX + dx, this.layout.scrollY);
    if (this.layout.scrollX === before) return;
    drag.gap = this.layout.dropGap(drag.x);
    this.invalidate();
    this.autoScrollFrame = requestAnimationFrame(this.autoScroll);
  };

  // ---- 入力 ----

  private readonly onWheel = (event: WheelEvent): void => {
    if (!this.table) return;
    event.preventDefault();
    // Ctrl+ホイール（トラックパッドのピンチも同じ）で拡大・縮小
    if (event.ctrlKey) {
      this.setZoom(this.layout.zoom * Math.exp(-event.deltaY * 0.002));
      return;
    }
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? theme.rowHeight
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? this.layout.bodyHeight()
          : // ピクセル単位なら画面上の移動量に合わせる（拡大しているときは、表の上では少なく動く）
            1 / this.layout.zoom;
    let dx = event.deltaX * unit;
    let dy = event.deltaY * unit;
    if (event.shiftKey && dx === 0) {
      dx = dy;
      dy = 0;
    }
    this.scrollTo(this.layout.scrollX + dx, this.layout.scrollY + dy);
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    const { x, y } = this.localPoint(event);
    const size = theme.scrollbarSize;
    // 縦のスクロールバーは表の行の横だけ（集計行の横は含めない）
    if (x >= this.layout.width - size && y >= this.layout.topHeight() && y < this.layout.topHeight() + this.layout.bodyHeight()) {
      this.startScrollDrag(event, "y", y - this.layout.topHeight(), this.layout.verticalThumb());
      return;
    }
    const h = this.layout.horizontalTrack();
    if (y >= this.layout.height - size && x >= h.start && x < this.layout.width - size) {
      this.startScrollDrag(event, "x", x - h.start, this.layout.horizontalThumb());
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
    const pickCol = this.layout.transposed ? null : pickableColumn(hit);
    if (pickCol !== null) {
      if (this.editor.isEditing) {
        if (this.editor.pickColumn(table.columns[pickCol]?.name ?? null, pickCol === this.view.sel.anchor.col)) return;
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
    if (this.layout.transposed) {
      this.selectHit(hit, event.shiftKey);
      if (hit.kind === "corner") return;
      this.view.drag = hit.kind === "header" ? { kind: "columns" } : hit.kind === "rowHeader" ? { kind: "rows" } : { kind: "cells" };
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
      const range = rangeOf(this.view.sel);
      this.view.drag = {
        kind: "move",
        start: range.colStart,
        count: range.colEnd - range.colStart,
        col: hit.col,
        downX: x,
        grabOffset: x - this.layout.columnX(range.colStart),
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
        this.view.drag = { kind: "resize", col: hit.col, startX: x, startWidth: this.layout.widths[hit.col]! };
        break;
      case "corner":
        return;
      case "header": {
        if (hit.col < table.columns.length) this.actions.headerClicked?.(hit.col);
        this.view.drag = { kind: "columns" };
        break;
      }
      case "rowHeader": {
        this.view.drag = { kind: "rows" };
        break;
      }
      case "cell": {
        if (!event.shiftKey && this.onCheckbox(hit, x)) {
          if (this.locked) this.actions.readOnlyBlocked?.();
          else this.toggleBoolean(hit);
          return;
        }
        this.view.drag = { kind: "cells" };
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
            ? { anchor: { row: 0, col: this.view.sel.anchor.col }, focus: { row: lastRow, col: hit.col } }
            : { anchor: { row: 0, col: hit.col }, focus: { row: lastRow, col: hit.col } },
        );
        return;
      case "rowHeader":
        this.setSelection(
          extend
            ? { anchor: { row: this.view.sel.anchor.row, col: 0 }, focus: { row: hit.row, col: lastCol } }
            : { anchor: { row: hit.row, col: 0 }, focus: { row: hit.row, col: lastCol } },
        );
        return;
      case "cell":
        this.setSelection(extend ? extendTo(this.view.sel, hit) : single(hit.row, hit.col));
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
    if (!this.table || this.view.drag || this.layout.transposed) return;
    const { x, y } = this.localPoint(event);
    const hit = this.hitTest(x, y);
    if (hit.kind !== "cell" && hit.kind !== "rowHeader" && hit.kind !== "header") return;
    const open = () => {
      // 選んだ範囲の外を押したら、押したところを選び直す（中なら範囲のまま）
      const range = rangeOf(this.view.sel);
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
    const rect = this.layout.cellRect(this.view.sel.anchor.row, this.view.sel.anchor.col);
    const box = this.canvas.getBoundingClientRect();
    const x = box.left + (rect ? rect.x + rect.w / 2 : this.layout.rowNumberWidth) * this.layout.zoom;
    const y = box.top + (rect ? rect.y + rect.h : theme.headerHeight) * this.layout.zoom;
    this.actions.contextMenu?.("cell", x, y);
  }

  private onCheckbox(cell: Cell, x: number): boolean {
    const meta = this.table?.columns[cell.col];
    if (meta?.type !== "boolean") return false;
    const boxX = this.layout.columnX(cell.col) + theme.cellPaddingX;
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
    this.view.drag = { kind: "scroll", axis, pointerOffset };
    this.scrollDragTo(position);
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    const { x, y } = this.localPoint(event);
    const drag = this.view.drag;
    if (!drag) {
      if (this.layout.transposed) {
        this.setLinkHover(this.hitTest(x, y), event);
        return;
      }
      if (this.onFillHandle(x, y)) {
        if (this.view.hoverButton !== null || this.view.hoverCol !== -1) this.setHover({ kind: "none" });
        const title = msg.grid.fillHandle;
        this.hoverLink = title;
        this.canvas.title = title;
        this.canvas.style.cursor = "crosshair";
        return;
      }
      const hit = this.hitTest(x, y);
      this.setSummaryHover(hit.kind === "summary" ? hit.col : -1);
      if (hit.kind === "summary") {
        if (this.view.hoverButton !== null || this.view.hoverCol !== -1) this.setHover({ kind: "none" });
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
        drag.gap = this.layout.dropGap(x);
        if (this.autoScrollFrame === 0) this.autoScrollFrame = requestAnimationFrame(this.autoScroll);
        this.invalidate();
        return;
      }
      case "scroll":
        this.scrollDragTo(drag.axis === "y" ? y - this.layout.topHeight() : x - this.layout.horizontalTrack().start);
        return;
      case "resize": {
        const w = clamp(Math.round(drag.startWidth + x - drag.startX), MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH);
        this.layout.setColumnWidth(drag.col, w);
        this.invalidate();
        return;
      }
      case "cells":
      case "rows":
      case "columns": {
        const cell = this.layout.cellAtPoint(x, y);
        if (!cell || !table) return;
        const focus =
          drag.kind === "cells"
            ? cell
            : drag.kind === "rows"
              ? { row: cell.row, col: this.lastDataCol() }
              : { row: this.lastDataRow(), col: cell.col };
        this.setSelection(extendTo(this.view.sel, focus));
        this.reveal(cell);
        return;
      }
    }
  };

  private scrollDragTo(position: number): void {
    if (this.view.drag?.kind !== "scroll") return;
    const { axis, pointerOffset } = this.view.drag;
    const to = this.layout.scrollFromThumb(axis, position - pointerOffset);
    if (to === null) return;
    if (axis === "y") this.scrollTo(this.layout.scrollX, to);
    else this.scrollTo(to, this.layout.scrollY);
    this.invalidate();
  }

  private readonly onPointerUp = (event: PointerEvent): void => {
    const drag = this.view.drag;
    if (!drag) return;
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
    this.view.drag = null;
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
      const w = this.layout.widths[drag.col]!;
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
    if (this.view.hoverButton !== null || this.view.hoverCol !== -1) this.setHover({ kind: "none" });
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
    if (col === this.view.hoverCol && button === this.view.hoverButton) return;
    this.view.hoverCol = col;
    this.view.hoverButton = button;
    const meta = button ? this.table!.columns[col]! : null;
    if (meta && button === "sort") {
      this.canvas.title = nextSortDirection(this.table!.sorted, meta.id) === "asc" ? msg.grid.sortAsc(meta.name) : msg.grid.sortDesc(meta.name);
    } else if (meta && button === "type") {
      this.canvas.title = msg.grid.typeButton(this.typeIconTitle(col));
    } else if (meta && button === "filter") {
      this.canvas.title = isFiltered(this.view, col) ? msg.grid.filterChange(meta.name) : msg.grid.filterBy(meta.name);
    } else this.canvas.removeAttribute("title");
    this.invalidate();
  }

  /** (x, y) が右下のつまみの上か */
  private onFillHandle(x: number, y: number): boolean {
    const h = this.fillHandle;
    return h !== null && Math.abs(x - h.x) <= FILL_HANDLE_HIT && Math.abs(y - h.y) <= FILL_HANDLE_HIT;
  }

  private readonly onDoubleClick = (event: MouseEvent): void => {
    const { x, y } = this.localPoint(event);
    const hit = this.hitTest(x, y);
    if (this.layout.transposed) {
      if (hit.kind === "cell" || hit.kind === "header") this.actions.readOnlyBlocked?.();
      return;
    }
    const range = this.onFillHandle(x, y) ? fillRange(this.view) : null;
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
    const range = rangeOf(this.view.sel);
    const wholeColumns = range.rowStart === 0 && range.rowEnd >= table.rowCount;
    const cols = wholeColumns && col >= range.colStart && col < range.colEnd ? range.colEnd - range.colStart : 1;
    const start = cols > 1 ? range.colStart : col;
    for (let c = start; c < start + cols && c < table.columns.length; c++) {
      const meta = table.columns[c]!;
      const w = this.fitWidth(c);
      if (w === this.layout.widths[c]) continue;
      this.layout.setColumnWidth(c, w);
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
    const rows = this.layout.visibleRows();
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
    if (this.layout.transposed) return this.transposedKey(e);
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
    const page = Math.max(1, Math.floor(this.layout.bodyHeight() / theme.rowHeight) - 1);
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
        if (!e.shiftKey && !this.locked && this.view.sel.anchor.row >= rowsNow - 1) {
          const run = this.tabRun;
          const { anchor } = this.view.sel;
          const col = run && run.at.row === anchor.row && run.at.col === anchor.col ? run.originCol : anchor.col;
          this.tabRun = null;
          this.appendedRows = rowsNow + 1;
          this.actions.appendRow?.(table.id, rowsNow);
          this.setSelection(single(rowsNow, col));
          this.reveal(this.view.sel.anchor);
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
        else this.actions.clearCells(table.id, rangeOf(this.view.sel));
        return true;
      case " ":
        if (table.columns[this.view.sel.anchor.col]?.type === "boolean" && !mod) {
          if (this.locked) this.actions.readOnlyBlocked?.();
          else this.toggleBoolean(this.view.sel.anchor);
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
    const page = Math.max(1, Math.floor(this.layout.bodyHeight() / theme.rowHeight) - 1);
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
        if (table.columns[this.view.sel.anchor.col]?.type === "boolean" && !mod) {
          this.actions.readOnlyBlocked?.();
          return true;
        }
        return false;
      default:
        return false;
    }
  }

  private readonly editorHost = {
    activeRect: () => this.layout.cellRect(this.view.sel.anchor.row, this.view.sel.anchor.col),
    activeColumn: () => {
      const table = this.table;
      if (!table) return null;
      return table.columns[this.view.sel.anchor.col] ?? (this.view.sel.anchor.col === table.columns.length ? GHOST_META : null);
    },
    formulaColumns: () => {
      const table = this.table;
      if (!table) return null;
      const col = this.view.sel.anchor.col;
      const meta = table.columns[col];
      // 型がまだ決まっていない空の列と、右端の空の列は「=」で計算列になる。計算列は「=」から数式を直せる
      if (meta ? meta.formula === undefined && !table.undecided.includes(meta.id) : col !== table.columns.length) return null;
      return table.columns.filter((_, i) => i !== col).map((c) => c.name);
    },
    formulaConstants: () => this.actions.formulaConstants?.() ?? [],
    formulaTables: () => this.actions.formulaTables?.() ?? [],
    revealActive: () => this.reveal(this.view.sel.anchor),
    loadText: async () => {
      const table = this.table;
      const meta = table?.columns[this.view.sel.anchor.col];
      // 空の行・列はいつも空
      if (!table || !meta || this.view.sel.anchor.row >= table.rowCount) return "";
      return this.actions.getEditText(table.id, this.view.sel.anchor.row, meta.id);
    },
    commit: async (text: string, addChoice: boolean): Promise<CommitResult> => {
      const table = this.table;
      const { row, col } = this.view.sel.anchor;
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
    formulaColumn: () => this.table?.columns[this.view.sel.anchor.col]?.formula !== undefined,
    blocked: () => {
      const formula = this.table?.columns[this.view.sel.anchor.col];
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
      const { row, col } = this.view.sel.anchor;
      this.actions.pasteCells(table.id, row, col, values);
      // 貼り付けた範囲を選ぶ（行が増えた分は、新しい表の情報が届いたときに収まる）
      const width = values.reduce((w, r) => Math.max(w, r.length), 0);
      this.view.sel = { anchor: { row, col }, focus: { row: row + values.length - 1, col: col + width - 1 } };
      this.actions.selectionChanged?.(this.view.sel);
      this.invalidate();
    },
  };

  private localPoint(event: PointerEvent | MouseEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / this.layout.zoom, y: (event.clientY - rect.top) / this.layout.zoom };
  }
}

const IS_MAC_PLATFORM = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
