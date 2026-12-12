// 表の位置の計算：列の幅と位置、スクロールできる範囲、セルの四角、画面のどこに何があるか。
// 表の広さ・スクロールの位置・表示倍率など、位置を決める値はここだけが持つ（GridView は読むだけで、変えるときは下の操作を呼ぶ）。
// Canvas にも DOM にも触らないので、画面なしで単体テストできる。文字の幅は測れないので、測った結果（行番号と列名の欄の幅）を受け取る。
//
// 長さの単位は、表示倍率 1 のときの px（描くときに GridView が倍率の分だけ拡大する）。

import type { TableInfo } from "../shared/protocol";
import {
  clamp,
  columnAt,
  columnOffsets,
  maxScroll,
  scrollbarThumb,
  scrollFromThumb,
  visibleColumns,
  visibleRows,
  type Range,
  type Rect,
  type Thumb,
} from "./geometry";
import {
  FILTER_BUTTON,
  GHOST_WIDTH,
  SORT_BUTTON,
  SORT_MARGIN,
  SORT_MIN_WIDTH,
  TRANSPOSED_CELL_WIDTH,
  TRANSPOSED_NAME_MIN,
  TYPE_ICON,
  type HeaderButton,
  type Hit,
} from "./gridTypes";
import type { Cell } from "./selection";
import { theme } from "./theme";

/** 見出しのボタンの場所（左上と、正方形の一辺） */
export type ButtonRect = { x: number; y: number; size: number };

export class GridLayout {
  table: TableInfo | null = null;
  /** 空の行・列を含めた行数・列数 */
  rows = 0;
  cols = 0;
  widths: readonly number[] = [];
  /** 実際に固定している列の数（設定した数のうち、表に入りきる分。fitFrozen）と、その幅の合計 */
  frozen = 0;
  frozenWidth = 0;
  /** 左の行番号の欄の幅 */
  rowNumberWidth = 48;
  /** 行と列を入れ替えた表示の、左の列名の欄の幅 */
  nameWidth = TRANSPOSED_NAME_MIN;
  /** 表の広さ（見出し・スクロールバーを含む） */
  width = 0;
  height = 0;
  /** 表示倍率 */
  zoom = 1;
  scrollX = 0;
  scrollY = 0;
  /**
   * 行と列を入れ替えた表示か。横に元の行（1件ずつ同じ幅）、縦に元の列（行の高さ）が並ぶ。
   * 上の帯に行番号、左の欄に型のアイコンと列名を出す。固定した列・空の行と列はない
   */
  transposed = false;
  /** 横にスクロールする列だけの位置（先頭を 0 にしたもの） */
  private scrollOffsets: Float64Array = new Float64Array(1);
  private offsets: Float64Array = new Float64Array(1);
  /** 表が広くなったときに残した、右の端より先のスクロール位置（0 ならない）。左へスクロールすると詰まる */
  private slackX = 0;

  // ---- 変える ----

  /** 表示するテーブルを変える（行数・列数・列の幅・固定した列を取り直す）。スクロールの位置は変えない */
  setTable(table: TableInfo | null): void {
    this.table = table;
    this.rows = table ? table.rowCount + 1 : 0;
    this.cols = table ? table.columns.length + 1 : 0;
    this.widths = table ? [...table.columns.map((c) => c.width), GHOST_WIDTH] : [];
    this.offsets = columnOffsets(this.widths);
    this.fitFrozen();
  }

  /**
   * 列の幅を変える（見出しの境目のドラッグとダブルクリック。テーブルの情報が届くまでのあいだ見せる）。
   * ドラッグの途中で固定が外れたり付いたりしないよう、固定する列の数は変えない（届いたときの setTable で決め直す）
   */
  setColumnWidth(col: number, width: number): void {
    this.widths = this.widths.map((w, i) => (i === col ? width : w));
    this.offsets = columnOffsets(this.widths);
    this.setFrozen(this.frozen);
  }

  private setFrozen(count: number): void {
    this.frozen = count;
    this.frozenWidth = this.offsets[count]!;
    this.scrollOffsets = columnOffsets(this.widths.slice(count));
  }

  /**
   * 固定する列の数を決める。固定した列だけで表が埋まると、ほかの列がどこにも見えず、スクロールしても出てこないので、
   * 固定していない列のために列1つ分（GHOST_WIDTH）を残して、入りきる列までを固定する（設定は変えない。広くなれば元の数に戻る）
   */
  private fitFrozen(): void {
    this.setFrozen(this.fittingFrozen(this.frozenSetting()));
  }

  /** 左から count 列を固定する設定にしたとき、今の広さで実際に固定できる列の数 */
  fittingFrozen(count: number): number {
    // 広さがまだ決まっていないうちは減らさない
    if (this.width <= 0) return count;
    const room = this.width - this.rowNumberWidth - theme.scrollbarSize - GHOST_WIDTH;
    let fit = count;
    while (fit > 0 && this.offsets[fit]! > room) fit--;
    return fit;
  }

  private frozenSetting(): number {
    return this.table ? Math.min(this.table.frozenColumns, this.table.columns.length) : 0;
  }

  /** 固定する設定だが、表に入りきらないので固定していない列の数 */
  unfitFrozen(): number {
    return this.frozenSetting() - this.frozen;
  }

  /** 測った行番号の欄の幅 */
  setRowNumberWidth(width: number): void {
    this.rowNumberWidth = width;
    this.fitFrozen();
  }

  /** 測った列名の欄の幅（入れ替えた表示） */
  setNameWidth(width: number): void {
    this.nameWidth = width;
  }

  /** 表示倍率を変える。広さは、このあと resize で入れ直す */
  setZoom(zoom: number): void {
    this.zoom = zoom;
  }

  /** 入れ替えた表示にする・やめる（スクロールは左上に戻す） */
  setTransposed(on: boolean): void {
    this.transposed = on;
    this.scrollX = 0;
    this.scrollY = 0;
  }

  /** 別のテーブルに変えたとき：スクロールを左上に戻し、右の空きもなくす */
  resetScroll(): void {
    this.scrollX = 0;
    this.scrollY = 0;
    this.slackX = 0;
  }

  /**
   * 表の広さを変える（画面上の px で受け取り、表示倍率の分だけ倍率 1 の単位に直す）。
   * 広くなっても、横のスクロール位置は変えない（右に空いた分は空白で見せ、左へスクロールすれば詰まる。
   * 右のパネルを閉じたときに表が左右に動かないように。2026-12-09 に開発者が決めた）。
   * はみ出したスクロール位置は、このあとの scrollTo で収める
   */
  resize(cssWidth: number, cssHeight: number): void {
    const before = this.width;
    this.width = cssWidth / this.zoom;
    this.height = cssHeight / this.zoom;
    this.fitFrozen();
    if (!this.transposed && this.width > before && this.scrollX > maxScroll(this.scrollContentWidth(), this.scrollViewWidth())) {
      this.slackX = this.scrollX;
    }
  }

  /** スクロールする（範囲に収める）。位置が変わったら true */
  scrollTo(x: number, y: number): boolean {
    const nextX = clamp(x, 0, maxScroll(this.horizontalExtent(), this.scrollViewWidth()));
    // 右の空きは、左へスクロールした分だけ詰める（右へは今より先に進まない）
    if (this.slackX > 0) this.slackX = nextX + this.scrollViewWidth() > this.scrollContentWidth() ? Math.min(this.slackX, nextX) : 0;
    const nextY = clamp(y, 0, maxScroll(this.contentHeight(), this.bodyHeight()));
    if (nextX === this.scrollX && nextY === this.scrollY) return false;
    this.scrollX = nextX;
    this.scrollY = nextY;
    return true;
  }

  /** セルが見えるところまでスクロールする。位置が変わったら true */
  reveal(cell: Cell): boolean {
    const rowH = theme.rowHeight;
    const bodyH = this.bodyHeight();
    // 入れ替えた表示では、元の行は横、元の列は縦に並ぶ
    const top = (this.transposed ? cell.col : cell.row) * rowH;
    let y = this.scrollY;
    if (top < y) y = top;
    else if (top + rowH > y + bodyH) y = top + rowH - bodyH;
    if (!this.transposed) return this.scrollTo(this.revealX(cell.col), y);
    const cw = TRANSPOSED_CELL_WIDTH;
    const left = cell.row * cw;
    let x = this.scrollX;
    if (left < x) x = left;
    else if (left + cw > x + this.bodyWidth()) x = left + cw - this.bodyWidth();
    return this.scrollTo(x, y);
  }

  /** 列 col が見える横のスクロール位置 */
  revealX(col: number): number {
    let x = this.scrollX;
    if (col >= this.frozen && col < this.widths.length) {
      const start = this.offsets[col]! - this.frozenWidth;
      const end = start + this.widths[col]!;
      if (start < x) x = start;
      else if (end > x + this.scrollViewWidth()) x = Math.min(start, end - this.scrollViewWidth());
    }
    return x;
  }

  // ---- 広さ ----

  /** 上の見出しの高さ（入れ替えた表示では、行番号の帯） */
  topHeight(): number {
    return this.transposed ? theme.rowHeight : theme.headerHeight;
  }

  /** 左の欄の幅（入れ替えた表示では、列名の欄） */
  leftWidth(): number {
    return this.transposed ? this.nameWidth : this.rowNumberWidth;
  }

  bodyWidth(): number {
    return Math.max(0, this.width - this.leftWidth() - theme.scrollbarSize);
  }

  bodyHeight(): number {
    return Math.max(0, this.height - this.topHeight() - this.summaryHeight() - theme.scrollbarSize);
  }

  /** 表の下の集計行の高さ（いつも出す。入れ替えた表示では出さない） */
  summaryHeight(): number {
    return !this.transposed && this.table ? theme.rowHeight : 0;
  }

  /** 集計行の上端の画面上の位置 */
  summaryTop(): number {
    return theme.headerHeight + this.bodyHeight();
  }

  /** 固定した列の右端（横にスクロールする部分の左端）の画面上の位置 */
  frozenRight(): number {
    return this.rowNumberWidth + this.frozenWidth;
  }

  /** 横にスクロールする部分の幅 */
  scrollViewWidth(): number {
    return this.transposed ? this.bodyWidth() : Math.max(0, this.bodyWidth() - this.frozenWidth);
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

  /** 一部でも見えている行の範囲（一番下の空の行を含む。入れ替えていない表示） */
  visibleRows(): Range {
    return visibleRows(this.scrollY, this.bodyHeight(), theme.rowHeight, this.rows);
  }

  /** 横にスクロールする部分で、一部でも見えている列の範囲（固定した列は除く。入れ替えていない表示） */
  visibleScrollColumns(): Range {
    const { first, last } = visibleColumns(this.scrollOffsets, this.scrollX, this.scrollViewWidth());
    return { first: first + this.frozen, last: last + this.frozen };
  }

  // ---- スクロールバー ----

  verticalTrack(): { start: number; length: number } {
    return { start: this.topHeight(), length: this.bodyHeight() };
  }

  horizontalTrack(): { start: number; length: number } {
    return { start: this.transposed ? this.nameWidth : this.frozenRight(), length: this.scrollViewWidth() };
  }

  verticalThumb(): Thumb | null {
    return scrollbarThumb(this.contentHeight(), this.bodyHeight(), this.scrollY, this.verticalTrack().length, theme.minThumb);
  }

  horizontalThumb(): Thumb | null {
    return scrollbarThumb(this.horizontalExtent(), this.scrollViewWidth(), this.scrollX, this.horizontalTrack().length, theme.minThumb);
  }

  /** つまみの先頭を start（バーの端からの位置）まで動かしたときのスクロール位置。つまみがなければ null */
  scrollFromThumb(axis: "x" | "y", start: number): number | null {
    const thumb = axis === "y" ? this.verticalThumb() : this.horizontalThumb();
    if (!thumb) return null;
    return axis === "y"
      ? scrollFromThumb(start, thumb.length, this.verticalTrack().length, this.contentHeight(), this.bodyHeight())
      : scrollFromThumb(start, thumb.length, this.horizontalTrack().length, this.horizontalExtent(), this.scrollViewWidth());
  }

  // ---- 行・列・セルの位置 ----

  /** 列の左端の画面上の位置 */
  columnX(col: number): number {
    const left = this.rowNumberWidth;
    if (col < this.frozen) return left + this.offsets[col]!;
    return left + this.offsets[col]! - this.scrollX;
  }

  /** 行の上端の画面上の位置 */
  rowTop(row: number): number {
    return theme.headerHeight + row * theme.rowHeight - this.scrollY;
  }

  /** 入れ替えた表示で、元の行 row の左端・元の列 col の上端の画面上の位置 */
  transposedX(row: number): number {
    return this.nameWidth + row * TRANSPOSED_CELL_WIDTH - this.scrollX;
  }

  transposedY(col: number): number {
    return theme.rowHeight + col * theme.rowHeight - this.scrollY;
  }

  /** セルの画面上の位置。見えていない（固定していない列が固定した列の下に隠れているときも）なら null */
  cellRect(row: number, col: number): Rect | null {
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
    const left = col < this.frozen ? this.rowNumberWidth : this.frozenRight();
    const right = this.rowNumberWidth + this.bodyWidth();
    if (x + w <= left || x >= right || y + theme.rowHeight <= theme.headerHeight || y >= theme.headerHeight + this.bodyHeight()) {
      return null;
    }
    return { x, y, w, h: theme.rowHeight };
  }

  /** 列が、横に全部見えているか（固定した列はいつも見えている。入れ替えていない表示） */
  isColumnShown(col: number): boolean {
    if (col < this.frozen) return true;
    const w = this.widths[col];
    if (w === undefined) return true;
    const x = this.columnX(col);
    return x >= this.frozenRight() && x + w <= this.width - theme.scrollbarSize;
  }

  /**
   * 見出しのボタンの位置。値のある列で、幅が足りるときだけ。どちらも列番号の帯に置き、
   * 絞り込みは左端、並べ替えは右端（列番号は真ん中のまま動かさない）。見せるかどうかは GridView の headerButtonShown で決める
   */
  headerButtonRect(col: number, button: HeaderButton): ButtonRect | null {
    const table = this.table;
    const w = this.widths[col];
    if (!table || col >= table.columns.length || w === undefined || w < SORT_MIN_WIDTH) return null;
    if (button === "filter") {
      return { x: this.columnX(col) + SORT_MARGIN, y: (theme.columnNumberHeight - FILTER_BUTTON) / 2, size: FILTER_BUTTON };
    }
    return {
      x: this.columnX(col) + w - (SORT_MARGIN + SORT_BUTTON),
      y: (theme.columnNumberHeight - SORT_BUTTON) / 2,
      size: SORT_BUTTON,
    };
  }

  /** 型のアイコンの場所（列名の左）。押すと型を選ぶメニューを出す */
  typeIconRect(col: number): ButtonRect | null {
    const table = this.table;
    if (!table || col >= table.columns.length || this.widths[col] === undefined) return null;
    const bandH = theme.columnNumberHeight;
    return {
      x: this.columnX(col) + theme.cellPaddingX - 3,
      y: bandH + (theme.headerHeight - bandH - TYPE_ICON) / 2,
      size: TYPE_ICON,
    };
  }

  // ---- 画面の位置から何があるかを調べる ----

  /** (x, y) にあるもの。buttonActive は、見出しのボタンを押せるか（見せているかどうかは選択とマウスの位置で決まるので、GridView が答える） */
  hitTest(x: number, y: number, buttonActive: (col: number, button: HeaderButton) => boolean): Hit {
    const table = this.table;
    if (!table) return { kind: "none" };
    if (this.transposed) return this.transposedHitTest(table, x, y);
    const left = this.rowNumberWidth;
    const headerH = theme.headerHeight;
    if (x >= left + this.bodyWidth()) return { kind: "none" };
    const summaryTop = this.summaryTop();
    if (y >= summaryTop) {
      if (y >= summaryTop + this.summaryHeight()) return { kind: "none" };
      if (x < left) return { kind: "summary", col: -1 };
      const col = this.columnAtX(x);
      return col >= 0 && col < table.columns.length ? { kind: "summary", col } : { kind: "none" };
    }
    if (y < headerH) {
      if (x < left) return { kind: "corner" };
      const resize = this.resizeHandleAt(x);
      if (resize >= 0) return { kind: "resize", col: resize };
      const col = this.columnAtX(x);
      if (col < 0) return { kind: "none" };
      const icon = this.typeIconRect(col);
      if (icon && inButton(icon, x, y)) return { kind: "typeIcon", col };
      for (const button of ["sort", "filter"] as const) {
        const rect = this.headerButtonRect(col, button);
        if (rect && inButton(rect, x, y) && buttonActive(col, button)) return { kind: button === "sort" ? "sortButton" : "filterButton", col };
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
  private transposedHitTest(table: TableInfo, x: number, y: number): Hit {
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

  /** 画面の x にある列（右端の空の列を含む）。なければ -1 */
  columnAtX(x: number): number {
    const inBody = x - this.rowNumberWidth;
    if (inBody < 0) return -1;
    if (inBody < this.frozenWidth) return columnAt(this.offsets, inBody);
    const i = columnAt(this.scrollOffsets, inBody - this.frozenWidth + this.scrollX);
    return i < 0 ? -1 : i + this.frozen;
  }

  /** 見出しの列の境目の近くなら、その左側の列。なければ -1 */
  private resizeHandleAt(x: number): number {
    const n = this.table?.columns.length ?? 0;
    for (let col = 0; col < n; col++) {
      const edge = this.columnX(col) + this.widths[col]!;
      const visible = col < this.frozen || edge > this.frozenRight();
      if (visible && Math.abs(x - edge) <= theme.resizeHandle) return col;
    }
    return -1;
  }

  /** (x, y) にいちばん近いセル（ドラッグで表の外へ出ても、端のセルを返す） */
  cellAtPoint(x: number, y: number): Cell | null {
    const table = this.table;
    if (!table) return null;
    if (this.transposed) {
      if (table.rowCount === 0 || table.columns.length === 0) return null;
      return {
        row: clamp(Math.floor((x - this.nameWidth + this.scrollX) / TRANSPOSED_CELL_WIDTH), 0, table.rowCount - 1),
        col: clamp(Math.floor((y - this.topHeight() + this.scrollY) / theme.rowHeight), 0, table.columns.length - 1),
      };
    }
    const row = clamp(Math.floor((y - theme.headerHeight + this.scrollY) / theme.rowHeight), 0, this.rows - 1);
    let col = this.columnAtX(Math.max(x, this.rowNumberWidth));
    if (col < 0) col = this.cols - 1;
    return { row, col };
  }

  // ---- 列を移すドラッグ ----

  /** 画面の x にいちばん近い列の境目（0 は左端、列の数なら右端。右端の空の列より右へは落とせない） */
  dropGap(x: number): number {
    const n = this.table?.columns.length ?? 0;
    const col = this.columnAtX(Math.max(x, this.rowNumberWidth));
    if (col < 0 || col >= n) return n;
    return x < this.columnX(col) + this.widths[col]! / 2 ? col : col + 1;
  }

  /** 列の境目 gap の画面上の x（固定した列の下に隠れているときは、固定した列の右端） */
  gapX(gap: number): number {
    const n = this.table?.columns.length ?? 0;
    const x = gap < n ? this.columnX(gap) : this.columnX(n - 1) + this.widths[n - 1]!;
    return gap >= this.frozen && gap > 0 ? Math.max(x, this.frozenRight()) : x;
  }
}

function inButton(rect: ButtonRect, x: number, y: number): boolean {
  return x >= rect.x && x < rect.x + rect.size && y >= rect.y && y < rect.y + rect.size;
}
