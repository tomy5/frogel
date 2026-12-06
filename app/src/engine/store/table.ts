import type { ColumnMeta } from "../../shared/schema";
import type { TableInfo } from "../../shared/protocol";
import { formatValue, fractionDigits } from "../types/values";
import type { Column, TypedColumn } from "./column";

export type TableColumn = { meta: ColumnMeta; data: Column };

export type SortDirection = "asc" | "desc";

/** 最後に並べ替えた列と向き。並べ替えたときの表示順と値の版番号を持ち、どちらかが変わったら無効になる */
type SortMark = { columnId: string; direction: SortDirection; orderVersion: number; dataVersion: number };

/** 文字の比べ方（日本語の並び。「2」は「10」より前） */
const textCollator = new Intl.Collator("ja", { numeric: true });

const INITIAL_ORDER = 1024;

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
  nextColumnId = 1;
  /** 表示順が変わり、まだ保存していない */
  orderDirty = true;
  /** 表示順が変わるたびに増える番号 */
  orderVersion = 0;
  /** 列ごとの「いちばん長い小数の桁数」と、求めたときの番号 */
  private sortMark: SortMark | null = null;
  private decimalsCache = new WeakMap<Column, { version: number; orderVersion: number; digits: number }>();

  constructor(
    readonly id: string,
    public name: string,
  ) {}

  info(): TableInfo {
    return {
      id: this.id,
      name: this.name,
      rowCount: this.rowCount,
      frozenColumns: this.frozenColumns,
      columns: this.columns.map((c) => c.meta),
      undecided: this.columns.filter((c) => c.meta.autoType && this.isEmpty(c.data)).map((c) => c.meta.id),
      ...(this.sorted() && { sorted: this.sorted()! }),
      revision: ++infoRevision,
    };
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
    this.orderDirty = true;
    this.orderVersion++;
  }

  /** 保存した表示順を書き戻す（復元用） */
  loadOrder(order: Uint32Array, slotCount: number): void {
    this.slotCount = slotCount;
    this.order = new Uint32Array(Math.max(INITIAL_ORDER, order.length));
    this.order.set(order);
    this.rowCount = order.length;
    this.orderDirty = false;
    this.orderVersion++;
  }

  /** 新しいスロットを count 個作る（値はすべて空値）。最初のスロット番号を返す */
  allocateSlots(count: number): number {
    const first = this.slotCount;
    this.slotCount += count;
    for (const c of this.columns) c.data.ensureLength(this.slotCount);
    return first;
  }

  /** 表示順の at 行目の前に、スロットを差し込む */
  insertRows(at: number, slots: ArrayLike<number>): void {
    const n = slots.length;
    this.ensureOrderCapacity(this.rowCount + n);
    this.order.copyWithin(at + n, at, this.rowCount);
    for (let i = 0; i < n; i++) this.order[at + i] = slots[i]!;
    this.rowCount += n;
    this.orderDirty = true;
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
        removed[k++] = this.order[read]!;
      } else {
        this.order[write++] = this.order[read]!;
      }
    }
    this.rowCount -= rows.length;
    this.orderDirty = true;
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
      if (k >= 0 && rows[k] === write) this.order[write] = slots[k--]!;
      else this.order[write] = this.order[read--]!;
    }
    this.rowCount = total;
    this.orderDirty = true;
    this.orderVersion++;
  }

  /**
   * 小数の桁数が「自動」の数値の列なら、表のすべての行（消した行は見ない）の中でいちばん長い小数の桁数。
   * そろえて出すと小数点の位置が縦にそろう。ほかの列は undefined。値か表示順が変わるまで覚えておく
   */
  autoDecimals({ meta, data }: TableColumn): number | undefined {
    if (meta.type !== "number" || meta.format.decimals !== null) return undefined;
    const cached = this.decimalsCache.get(data);
    if (cached && cached.version === data.version && cached.orderVersion === this.orderVersion) return cached.digits;
    const values = (data as TypedColumn).values as Float64Array;
    let digits = 0;
    for (let r = 0; r < this.rowCount; r++) {
      const slot = this.order[r]!;
      const v = values[slot]!;
      // 整数（ほとんどの値）は数えずに飛ばす
      if (Number.isInteger(v) || data.isNull(slot)) continue;
      const d = fractionDigits(v);
      if (d > digits) digits = d;
    }
    this.decimalsCache.set(data, { version: data.version, orderVersion: this.orderVersion, digits });
    return digits;
  }

  /** start 行目から count 行分を、列ごとの表示用文字列の配列で返す。空値は空文字 */
  readRows(start: number, count: number): string[][] {
    const from = Math.max(0, Math.min(start, this.rowCount));
    const to = Math.min(this.rowCount, from + Math.max(0, count));
    return this.columns.map((column) => {
      const { meta, data } = column;
      const auto = this.autoDecimals(column);
      const out = new Array<string>(to - from);
      for (let r = from; r < to; r++) {
        const slot = this.order[r]!;
        out[r - from] = data.isNull(slot) ? "" : formatValue(meta, data.get(slot), auto);
      }
      return out;
    });
  }

  /**
   * start 行から count 行について、「上と同じ値を隠す」列（hideRepeats）を左から順に見て、
   * 何列目まで上の行と同じ値か（元の値で比べる。空値どうしも同じとみなす）。そういう列がなければ undefined
   */
  repeatDepths(start: number, count: number): number[] | undefined {
    const hidden = this.columns.filter((c) => c.meta.hideRepeats).map((c) => c.data);
    if (hidden.length === 0) return undefined;
    const from = Math.max(0, Math.min(start, this.rowCount));
    const to = Math.min(this.rowCount, from + Math.max(0, count));
    const out = new Array<number>(to - from);
    for (let r = from; r < to; r++) {
      let depth = 0;
      if (r > 0) {
        const slot = this.order[r]!;
        const above = this.order[r - 1]!;
        while (depth < hidden.length && hidden[depth]!.value(slot) === hidden[depth]!.value(above)) depth++;
      }
      out[r - from] = depth;
    }
    return out;
  }

  /**
   * 1列の値で並べ替えた表示順（スロットの並び）を返す。表そのものは変えない。
   * 同じ値の行は今の順のまま（安定）。空のセルは昇順でも降順でも一番下。
   * 文字は日本語の並び（数字は数として）、真偽値は FALSE → TRUE、選択肢は選択肢の並び順。
   */
  sortedOrder(columnIndex: number, direction: SortDirection): Uint32Array {
    const { meta, data } = this.columns[columnIndex]!;
    const filled: number[] = [];
    const empty: number[] = [];
    for (let r = 0; r < this.rowCount; r++) {
      const slot = this.order[r]!;
      (data.isNull(slot) ? empty : filled).push(slot);
    }
    const sign = direction === "asc" ? 1 : -1;
    let compare: (a: number, b: number) => number;
    if (meta.type === "text") {
      compare = (a, b) => sign * textCollator.compare(data.get(a) as string, data.get(b) as string);
    } else if (meta.type === "choice") {
      const rank = new Map(meta.options.map((o, i) => [o.id, i]));
      const of = (slot: number) => rank.get(data.get(slot) as number) ?? meta.options.length;
      compare = (a, b) => sign * (of(a) - of(b));
    } else {
      const values = (data as TypedColumn).values;
      compare = (a, b) => sign * (values[a]! - values[b]!);
    }
    filled.sort(compare);
    const out = new Uint32Array(this.rowCount);
    out.set(filled);
    out.set(empty, filled.length);
    return out;
  }

  /** 値の版番号（どの列の値が変わっても増える） */
  private dataVersion(): number {
    let sum = 0;
    for (const c of this.columns) sum += c.data.version;
    return sum;
  }

  /**
   * 最後に並べ替えた列と向き。並べ替えたあとに値・行・列が変わって、並んでいると言えなくなったら null。
   * 見出しの並べ替えのボタンの ▲▼ に使う
   */
  sorted(): { columnId: string; direction: SortDirection } | null {
    const m = this.sortMark;
    if (!m || m.orderVersion !== this.orderVersion || m.dataVersion !== this.dataVersion()) return null;
    if (this.columnIndex(m.columnId) < 0) return null;
    return { columnId: m.columnId, direction: m.direction };
  }

  /** 今の表示順が、この列とこの向きで並んでいると覚える（null なら忘れる） */
  markSorted(mark: { columnId: string; direction: SortDirection } | null): void {
    this.sortMark = mark && { ...mark, orderVersion: this.orderVersion, dataVersion: this.dataVersion() };
  }

  /** 表示順をまるごと入れ替える（並べ替えと、その取り消し） */
  setOrder(order: Uint32Array): void {
    this.order.set(order);
    this.orderDirty = true;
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
