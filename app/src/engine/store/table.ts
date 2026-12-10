import type { ColumnMeta } from "../../shared/schema";
import type { ColumnFilter, SummaryResult, TableInfo } from "../../shared/protocol";
import { columnSummary, type SummaryContext } from "../query/summary";
import { formatValue, fractionDigits, mantissaDigits, needsExponent, toPercent } from "../types/values";
import type { Column, TypedColumn } from "./column";
import { sortOrder, type SortDirection } from "../query/sort";
import type { SortKey } from "../../shared/sort";
import type { FormulaErrors } from "../formula/recalc";
import { isDefaultColumnName } from "../../shared/i18n";

export type TableColumn = {
  meta: ColumnMeta;
  data: Column;
  /** 計算列の行ごとのエラー（計算列でなければ、またはエラーがなければない） */
  errors?: FormulaErrors | undefined;
};

export type { SortDirection };
export type { SortKey };

/** 最後に並べ替えた列と向き（複数の列なら、その順）。並べ替えたときの表示順と値の版番号を持ち、どちらかが変わったら無効になる */
type SortMark = { keys: SortKey[]; orderVersion: number; dataVersion: number };

const INITIAL_ORDER = 1024;

/** 作ったときのままの列名（列1、Column1…。どの言語の名前でも） */
export { isDefaultColumnName };

/** 条件の種類が、列の型に使えるか */
export function filterFitsType(kind: ColumnFilter["condition"]["kind"], type: ColumnMeta["type"]): boolean {
  switch (kind) {
    case "contains":
    case "notContains":
    case "equals":
      return type === "text";
    case "range":
      return type === "number" || type === "currency" || type === "date" || type === "datetime";
    case "values":
      return type === "text" || type === "choice" || type === "boolean";
    case "empty":
    case "notEmpty":
    case "formulaErrors":
      return true;
  }
}

/** TableInfo を作った順の番号（TableInfo.revision） */
let infoRevision = 0;

/**
 * テーブル：列の集まりと、行の表示順。
 * 行 r の値は、スロット order[r] に入っている。行を消してもスロットは残し（使わなくなるだけ）、
 * 行の追加は末尾に新しいスロットを足して表示順に差し込む。データ本体は動かさない。
 */
export class Table {
  columns: TableColumn[] = [];
  /** 表示順（行番号 → スロット） */
  order = new Uint32Array(INITIAL_ORDER);
  rowCount = 0;
  /** 使ったスロットの数（消した行のスロットも含む） */
  slotCount = 0;
  frozenColumns = 0;
  /** 1行おき・1列おきの縞模様（見た目だけの設定） */
  rowStripes = false;
  /** 読み取り専用（値・行・列を変えない。意図しない変更や削除を防ぐため。解除できる） */
  readOnly = false;
  columnStripes = false;
  nextColumnId = 1;
  /** 表示順が変わるたびに増える番号 */
  orderVersion = 0;
  /** 列ごとの「いちばん長い小数の桁数」と、求めたときの番号 */
  private sortMark: SortMark | null = null;
  /**
   * 絞り込みの条件（列ごとに1つ。すべて満たす行を見せる）。見た目だけの設定で、保存も元に戻すもしない
   */
  filters: ColumnFilter[] = [];
  /** 絞り込み中なら、スロットごとに見せるか（1 = 見せる）。絞り込んでいなければ null */
  private shown: Uint8Array | null = null;
  /**
   * 絞り込んだあとに値を直した行・足した行のスロット。条件に合わなくなっても見せたままにし（直した行が手元から消えないように）、
   * 「条件に合わない行が N 行あります」と出すのに使う
   */
  readonly touched = new Set<number>();
  /** 絞り込みの条件を変えたあと（列を消した・型を変えたなどで条件が外れた）、まだ絞り込み直していない */
  filterOutdated = false;
  /** 見せる行が変わるたびに増える番号 */
  shownVersion = 0;
  /** 絞り込み直すたびに増える番号（FilterInfo.version） */
  private filterVersion = 0;
  /** 見えている行 → 表示順の位置（絞り込み中だけ。表示順か見せる行が変わったら作り直す） */
  private viewCache: { orderVersion: number; shownVersion: number; rowCount: number; positions: Uint32Array } | null = null;
  private decimalsCache = new WeakMap<Column, { version: number; orderVersion: number; key: string; digits: number; exponent: boolean }>();

  constructor(
    readonly id: string,
    public name: string,
  ) {}

  /** countStale：絞り込んだあとに直した・足した行のうち、条件に合わない行の数え方（engine/query/filter.ts） */
  info(countStale?: (table: Table) => number, summaryContext?: SummaryContext): TableInfo {
    this.pruneFilters();
    const filter = this.shown
      ? { conditions: this.filters, totalRows: this.rowCount, stale: countStale?.(this) ?? 0, outdated: this.filterOutdated, version: this.filterVersion }
      : undefined;
    const dataRows = this.dataRows();
    return {
      id: this.id,
      name: this.name,
      rowCount: this.viewCount(),
      frozenColumns: this.frozenColumns,
      rowStripes: this.rowStripes,
      readOnly: this.readOnly,
      columnStripes: this.columnStripes,
      summary: this.summary(dataRows, summaryContext),
      columns: this.columns.map((c) => c.meta),
      undecided: this.columns.filter((c) => c.meta.autoType && this.isEmpty(c.data)).map((c) => c.meta.id),
      dataRows,
      dataColumns: this.dataColumns(),
      ...(this.sorted() && { sorted: this.sorted()! }),
      ...(filter && { filter }),
      ...(this.columns.some((c) => c.errors) && {
        formulaErrors: Object.fromEntries(this.columns.flatMap((c) => (c.errors ? [[c.meta.id, c.errors.count]] : []))),
      }),
      revision: ++infoRevision,
    };
  }

  /** 集計行の結果（集計を選んだ列だけ）。rows は値の入っている最後の行まで（dataRows） */
  summary(rows = this.dataRows(), context?: SummaryContext): Record<string, SummaryResult> {
    const out: Record<string, SummaryResult> = {};
    for (const column of this.columns) {
      const result = columnSummary(this, column, rows, context);
      if (result) out[column.meta.id] = result;
    }
    return out;
  }

  /** 値がなく、名前も型も作ったときのままの列（選択肢を作った列も残す） */
  isBlankColumn(column: TableColumn): boolean {
    const { meta } = column;
    return meta.autoType === true && meta.options.length === 0 && isDefaultColumnName(meta.name) && this.isEmpty(column.data);
  }

  /** 表示順の position 行目のすべてのセルが空か */
  isBlankRow(position: number): boolean {
    const slot = this.order[position]!;
    return this.columns.every((c) => c.data.isNull(slot));
  }

  /** 見えている行のうち、値の入っている最後の行まで（その下は空の行だけ）。下から探し、値が見つかれば止める */
  dataRows(): number {
    let n = this.viewCount();
    while (n > 0 && this.isBlankRow(this.viewPosition(n - 1))) n--;
    return n;
  }

  /** 空の列（isBlankColumn）でない、最後の列まで。右から探し、そうでない列が見つかれば止める */
  dataColumns(): number {
    let n = this.columns.length;
    while (n > 0 && this.isBlankColumn(this.columns[n - 1]!)) n--;
    return n;
  }

  /** 列のどの行にも値がない（消した行は見ない）。値が見つかったところで止める */
  isEmpty(data: Column): boolean {
    for (let r = 0; r < this.rowCount; r++) if (!data.isNull(this.order[r]!)) return false;
    return true;
  }

  slot(row: number): number {
    return this.order[row]!;
  }

  columnIndex(columnId: string): number {
    return this.columns.findIndex((c) => c.meta.id === columnId);
  }

  newColumnId(): string {
    return `c${this.nextColumnId++}`;
  }

  /** 表示順をそのまま「スロット 0 から slotCount - 1 まで」にする（読み込み直後） */
  resetOrder(slotCount: number): void {
    this.slotCount = slotCount;
    this.order = new Uint32Array(Math.max(INITIAL_ORDER, slotCount));
    for (let i = 0; i < slotCount; i++) this.order[i] = i;
    this.rowCount = slotCount;
    this.orderVersion++;
  }

  /** 保存した表示順を書き戻す（復元用） */
  loadOrder(order: Uint32Array, slotCount: number): void {
    this.slotCount = slotCount;
    this.order = new Uint32Array(Math.max(INITIAL_ORDER, order.length));
    this.order.set(order);
    this.rowCount = order.length;
    this.orderVersion++;
  }

  /** 新しいスロットを count 個作る（値はすべて空値）。最初のスロット番号を返す */
  allocateSlots(count: number): number {
    const first = this.slotCount;
    this.slotCount += count;
    for (const c of this.columns) c.data.ensureLength(this.slotCount);
    if (this.shown && this.shown.length < this.slotCount) {
      const next = new Uint8Array(Math.max(this.slotCount, this.shown.length * 2));
      next.set(this.shown);
      this.shown = next;
    }
    return first;
  }

  /** 表示順の at 行目の前に、スロットを差し込む */
  insertRows(at: number, slots: ArrayLike<number>): void {
    const n = slots.length;
    this.ensureOrderCapacity(this.rowCount + n);
    this.order.copyWithin(at + n, at, this.rowCount);
    for (let i = 0; i < n; i++) this.order[at + i] = slots[i]!;
    // 絞り込み中に足した行は、条件によらず見せる（入力した行が消えないように）
    if (this.shown) {
      for (let i = 0; i < n; i++) {
        this.shown[slots[i]!] = 1;
        this.touched.add(slots[i]!);
      }
      this.shownVersion++;
    }
    this.rowCount += n;
    this.orderVersion++;
  }

  /**
   * 行を表示順から取り除く。rows は昇順で重なりのない行番号。
   * 取り除いたスロットを返す（元に戻すときは restoreRows に同じ rows と一緒に渡す）
   */
  removeRows(rows: ArrayLike<number>): Uint32Array {
    const removed = new Uint32Array(rows.length);
    let write = rows.length > 0 ? rows[0]! : this.rowCount;
    let k = 0;
    for (let read = write; read < this.rowCount; read++) {
      if (k < rows.length && rows[k] === read) {
        this.touched.delete(this.order[read]!);
        removed[k++] = this.order[read]!;
      } else {
        this.order[write++] = this.order[read]!;
      }
    }
    this.rowCount -= rows.length;
    this.orderVersion++;
    return removed;
  }

  /** removeRows で取り除いたスロットを、元の行番号に戻す */
  restoreRows(rows: ArrayLike<number>, slots: ArrayLike<number>): void {
    const total = this.rowCount + rows.length;
    this.ensureOrderCapacity(total);
    // 後ろから詰め直す
    let read = this.rowCount - 1;
    let k = rows.length - 1;
    for (let write = total - 1; write >= 0; write--) {
      if (k >= 0 && rows[k] === write) {
        if (this.shown && this.shown[slots[k]!] === 1) this.touched.add(slots[k]!);
        this.order[write] = slots[k--]!;
      }
      else this.order[write] = this.order[read--]!;
    }
    this.rowCount = total;
    this.orderVersion++;
  }

  /**
   * 小数の桁数が「自動」の数値の列なら、表のすべての行（消した行は見ない）の中でいちばん長い小数の桁数
   * （指数の形で見せる列では、仮数の小数の桁数）。そろえて出すと小数点の位置が縦にそろう。ほかの列は undefined。
   * 値か表示順が変わるまで覚えておく
   */
  autoDecimals(column: TableColumn): number | undefined {
    if (column.meta.type !== "number" || column.meta.format.decimals !== null) return undefined;
    return this.numberLayout(column).digits;
  }

  /**
   * 数値の列を指数の形（6.674E-11）で見せるか。書式で選んだ列と、小数の桁数が「自動」で、小数が10桁を超える値か
   * 整数の部分が15桁を超える値がある列（% の列は除く）。ほかの列は false
   */
  autoExponent(column: TableColumn): boolean {
    const { meta } = column;
    if (meta.type !== "number" || meta.format.percent) return false;
    if (meta.format.exponent) return true;
    if (meta.format.decimals !== null) return false;
    return this.numberLayout(column).exponent;
  }

  private numberLayout({ meta, data }: TableColumn): { digits: number; exponent: boolean } {
    // % の列は % の数字（0.125 → 12.5）の桁数。% や指数の形を切り替えたら数え直す
    const percent = !!meta.format.percent;
    const forced = !percent && !!meta.format.exponent;
    const key = `${percent}:${forced}`;
    const cached = this.decimalsCache.get(data);
    if (cached && cached.version === data.version && cached.orderVersion === this.orderVersion && cached.key === key) return cached;
    const values = (data as TypedColumn).values as Float64Array;
    let digits = 0;
    let exponent = forced;
    for (let r = 0; r < this.rowCount; r++) {
      const slot = this.order[r]!;
      const v = values[slot]!;
      // 整数（ほとんどの値）は数えずに飛ばす。15桁を超える整数は指数の形にする
      if (data.isNull(slot)) continue;
      if (Number.isInteger(v)) {
        if (!percent && (v >= 1e15 || v <= -1e15)) exponent = true;
        continue;
      }
      if (percent) {
        const d = fractionDigits(toPercent(v));
        if (d > digits) digits = d;
      } else if (!exponent && needsExponent(v)) exponent = true;
      else if (!exponent) {
        const d = fractionDigits(v);
        if (d > digits) digits = d;
      }
    }
    if (exponent) {
      // 指数の形では、仮数の小数の桁数でそろえる（指数の形の列だけ数え直す）
      digits = 0;
      for (let r = 0; r < this.rowCount; r++) {
        const slot = this.order[r]!;
        if (data.isNull(slot)) continue;
        const d = mantissaDigits(values[slot]!);
        if (d > digits) digits = d;
      }
    }
    const layout = { version: data.version, orderVersion: this.orderVersion, key, digits, exponent };
    this.decimalsCache.set(data, layout);
    return layout;
  }

  /** 見えている start 行目から count 行分を、列ごとの表示用文字列の配列で返す。空値は空文字 */
  readRows(start: number, count: number): string[][] {
    const total = this.viewCount();
    const from = Math.max(0, Math.min(start, total));
    const to = Math.min(total, from + Math.max(0, count));
    return this.columns.map((column) => {
      const { meta, data } = column;
      const auto = this.autoDecimals(column);
      const exponent = meta.type === "number" ? this.autoExponent(column) : undefined;
      const out = new Array<string>(to - from);
      for (let r = from; r < to; r++) {
        const slot = this.viewSlot(r);
        out[r - from] = data.isNull(slot) ? "" : formatValue(meta, data.get(slot), auto, exponent);
      }
      return out;
    });
  }

  /** start 行から count 行について、計算列の計算できない行の理由。そういう行がなければ undefined */
  errorMessages(start: number, count: number): { col: number; messages: (string | null)[] }[] | undefined {
    const total = this.viewCount();
    const from = Math.max(0, Math.min(start, total));
    const to = Math.min(total, from + Math.max(0, count));
    const out: { col: number; messages: (string | null)[] }[] = [];
    this.columns.forEach((c, col) => {
      const e = c.errors;
      if (!e) return;
      let any = false;
      const messages = new Array<string | null>(to - from);
      for (let r = from; r < to; r++) {
        const i = e.at[this.viewSlot(r)] ?? 0;
        messages[r - from] = i === 0 ? null : e.messages[i - 1]!;
        if (i !== 0) any = true;
      }
      if (any) out.push({ col, messages });
    });
    return out.length > 0 ? out : undefined;
  }

  /**
   * start 行から count 行について、「重複データ非表示」列（hideRepeats）ごとに、上の行と同じ値なら 1（元の値で比べる。
   * 空値どうしも同じとみなす）。列ごとに別々に比べ、左右の列は見ない。返す配列は隠す列の左からの順。そういう列がなければ undefined
   */
  repeatFlags(start: number, count: number): Uint8Array[] | undefined {
    const hidden = this.columns.filter((c) => c.meta.hideRepeats).map((c) => c.data);
    if (hidden.length === 0) return undefined;
    const total = this.viewCount();
    const from = Math.max(0, Math.min(start, total));
    const to = Math.min(total, from + Math.max(0, count));
    const out = hidden.map(() => new Uint8Array(to - from));
    // 一番上の行は上がないので 0。上の行は、見えている上の行
    for (let r = Math.max(from, 1); r < to; r++) {
      const slot = this.viewSlot(r);
      const above = this.viewSlot(r - 1);
      // 列ごとに別々に比べる（左右の列は見ない）
      hidden.forEach((data, i) => {
        if (data.value(slot) === data.value(above)) out[i]![r - from] = 1;
      });
    }
    return out;
  }

  /**
   * keys の列で並べ替えた表示順（スロットの並び）を返す。表そのものは変えない。
   * 1つ目の列で並べ、同じ値の行は2つ目の列で、…。すべて同じ行は今の順のまま（安定）。空のセルは昇順でも降順でもその列の一番後ろ。
   * 文字は日本語の並び（数字は数として）、真偽値は FALSE → TRUE、選択肢は選択肢の並び順（作り方は query/sort.ts）。
   */
  sortedOrder(keys: { columnIndex: number; direction: SortDirection }[]): Uint32Array {
    return sortOrder(this.order, this.rowCount, keys.map((k) => ({ ...this.columns[k.columnIndex]!, direction: k.direction })));
  }

  // ---- 絞り込み（見えている行） ----

  /** 絞り込み中か */
  get filtered(): boolean {
    return this.shown !== null;
  }

  /** 見えている行の数（絞り込んでいなければ全部の行） */
  viewCount(): number {
    return this.shown ? this.positions().length : this.rowCount;
  }

  /** 見えている row 行目の、表示順の位置（絞り込んでいなければ row のまま） */
  viewPosition(row: number): number {
    return this.shown ? this.positions()[row]! : row;
  }

  /** 見えている row 行目のスロット */
  viewSlot(row: number): number {
    return this.order[this.viewPosition(row)]!;
  }

  /** 見えている start 行目から count 行の、絞り込む前の行番号（1 から）。絞り込んでいなければ undefined */
  rowNumbers(start: number, count: number): number[] | undefined {
    if (!this.shown) return undefined;
    const positions = this.positions();
    const from = Math.max(0, Math.min(start, positions.length));
    const to = Math.min(positions.length, from + Math.max(0, count));
    const out = new Array<number>(to - from);
    for (let r = from; r < to; r++) out[r - from] = positions[r]! + 1;
    return out;
  }

  /** スロットを見せているか（絞り込んでいなければいつも true） */
  isShown(slot: number): boolean {
    return !this.shown || this.shown[slot] === 1;
  }

  /** 絞り込み中に値を直したスロットを覚える（条件に合わなくなっても見せたままにし、数を知らせる） */
  touch(slot: number): void {
    if (this.shown) this.touched.add(slot);
  }

  /**
   * 絞り込みの条件と、見せるスロット（1 = 見せる）を入れる。条件がなければ絞り込みをやめる。
   * 直した行・足した行の記録は消す（絞り込み直したので、条件に合わない行はもうない）
   */
  setFilter(filters: ColumnFilter[], shown: Uint8Array | null): void {
    this.filters = filters;
    this.shown = filters.length > 0 ? shown : null;
    this.touched.clear();
    this.filterOutdated = false;
    this.shownVersion++;
    this.filterVersion++;
    this.viewCache = null;
  }

  /** 消した列・型が変わって使えなくなった条件を外す（見せる行はそのまま。「絞り込み直す」を出す） */
  private pruneFilters(): void {
    if (this.filters.length === 0) return;
    const kept = this.filters.filter((f) => {
      const column = this.columns.find((c) => c.meta.id === f.columnId);
      return column !== undefined && filterFitsType(f.condition.kind, column.meta.type);
    });
    if (kept.length === this.filters.length) return;
    this.filters = kept;
    this.filterOutdated = true;
  }

  private positions(): Uint32Array {
    const c = this.viewCache;
    if (c && c.orderVersion === this.orderVersion && c.shownVersion === this.shownVersion && c.rowCount === this.rowCount) return c.positions;
    const shown = this.shown!;
    let n = 0;
    for (let r = 0; r < this.rowCount; r++) if (shown[this.order[r]!] === 1) n++;
    const positions = new Uint32Array(n);
    n = 0;
    for (let r = 0; r < this.rowCount; r++) if (shown[this.order[r]!] === 1) positions[n++] = r;
    this.viewCache = { orderVersion: this.orderVersion, shownVersion: this.shownVersion, rowCount: this.rowCount, positions };
    return positions;
  }

  /** 値の版番号（どの列の値が変わっても増える） */
  private dataVersion(): number {
    let sum = 0;
    for (const c of this.columns) sum += c.data.version;
    return sum;
  }

  /**
   * 最後に並べ替えた列と向き（複数の列なら、その順）。並べ替えたあとに値・行・列が変わって、並んでいると言えなくなったら null。
   * 見出しの並べ替えのボタンの ▲▼ と順番に使う
   */
  sorted(): SortKey[] | null {
    const m = this.sortMark;
    if (!m || m.orderVersion !== this.orderVersion || m.dataVersion !== this.dataVersion()) return null;
    if (m.keys.some((k) => this.columnIndex(k.columnId) < 0)) return null;
    return m.keys.map((k) => ({ ...k }));
  }

  /** 今の表示順が、この列とこの向きで並んでいると覚える（null なら忘れる） */
  markSorted(keys: SortKey[] | null): void {
    this.sortMark = keys && { keys: keys.map((k) => ({ ...k })), orderVersion: this.orderVersion, dataVersion: this.dataVersion() };
  }

  /** 表示順をまるごと入れ替える（並べ替えと、その取り消し） */
  setOrder(order: Uint32Array): void {
    this.order.set(order);
    this.orderVersion++;
  }

  private ensureOrderCapacity(n: number): void {
    if (n <= this.order.length) return;
    let capacity = this.order.length;
    while (capacity < n) capacity *= 2;
    const next = new Uint32Array(capacity);
    next.set(this.order.subarray(0, this.rowCount));
    this.order = next;
  }
}
