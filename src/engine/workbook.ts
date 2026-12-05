// ワークブック：テーブルの集まりと、編集の操作。
// 操作はすべてここを通り、元に戻す記録（History）と、保存が必要な印（変更のあったチャンク・メタ情報）を残す。

import type { CellRange, ColumnChanges, PasteResult, TableInfo, TypeChangePreview, WorkbookInfo } from "../shared/protocol";
import {
  CHOICE_COLOR_ORDER,
  DEFAULT_FORMAT,
  MAX_CHOICES,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  defaultWidth,
  type ColumnMeta,
  type ColumnType,
} from "../shared/schema";
import { MAX_CELLS_PER_CLIPBOARD } from "../shared/protocol";
import { toTsv } from "../shared/tsv";
import { History, type Command } from "./history";
import { createColumn, type Column } from "./store/column";
import { Table, type TableColumn } from "./store/table";
import { convertColumn } from "./types/convert";
import { editText, formatValue, parseInput, type CellRaw, type ParseContext } from "./types/values";

/** 画面に出せる日本語のメッセージを持つ、操作のエラー */
export class EditError extends Error {
  constructor(
    message: string,
    readonly notInChoices = false,
  ) {
    super(message);
  }
}

type PasteSummary = Omit<PasteResult, "workbook">;

/** 書き換えたセルの記録（元に戻す用）。行オブジェクトを作らないよう、配列を並べて持つ */
class CellChanges {
  readonly columns: Column[] = [];
  readonly slots: number[] = [];
  readonly before: (CellRaw | null)[] = [];
  readonly after: (CellRaw | null)[] = [];

  record(column: Column, slot: number, value: CellRaw | null): void {
    this.columns.push(column);
    this.slots.push(slot);
    this.before.push(column.value(slot));
    this.after.push(value);
    column.set(slot, value);
  }

  undo(): void {
    for (let i = this.slots.length - 1; i >= 0; i--) this.columns[i]!.set(this.slots[i]!, this.before[i]!);
  }

  redo(): void {
    for (let i = 0; i < this.slots.length; i++) this.columns[i]!.set(this.slots[i]!, this.after[i]!);
  }

  get size(): number {
    return this.slots.length;
  }
}

function range(start: number, end: number): number[] {
  return Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i);
}

export class Workbook {
  tables: Table[] = [];
  nextTableId = 1;
  readonly history = new History();
  /** テーブル一覧・列の定義などが変わり、まだ保存していない */
  metaDirty = true;
  /** 保存先から消すキーの接頭辞（テーブルや列を消したとき） */
  pendingDeletes: string[] = [];
  /** 変更があったときに呼ぶ（自動保存の予約に使う） */
  onChange: (() => void) | null = null;

  constructor(private readonly context: () => ParseContext) {}

  info(): WorkbookInfo {
    return {
      tables: this.tables.map((t) => t.info()),
      undoLabel: this.history.undoLabel,
      redoLabel: this.history.redoLabel,
    };
  }

  table(id: string): Table {
    const t = this.tables.find((x) => x.id === id);
    if (!t) throw new EditError("テーブルが見つかりません");
    return t;
  }

  tableInfo(id: string): TableInfo {
    return this.table(id).info();
  }

  newTableId(): string {
    return `t${this.nextTableId++}`;
  }

  /** 保存されていない変更があることを知らせる */
  changed(): void {
    this.metaDirty = true;
    this.onChange?.();
  }

  private commit(command: Command): void {
    this.history.push(command);
    this.changed();
  }

  private column(table: Table, columnId: string): { index: number; column: TableColumn } {
    const index = table.columnIndex(columnId);
    if (index < 0) throw new EditError("列が見つかりません");
    return { index, column: table.columns[index]! };
  }

  private checkRow(table: Table, row: number): void {
    if (!Number.isInteger(row) || row < 0 || row >= table.rowCount) throw new EditError("行が見つかりません");
  }

  // ---- テーブル ----

  /** 読み込んだテーブルを足す */
  addTable(table: Table, label = "CSVの読み込み"): void {
    table.name = this.uniqueTableName(table.name);
    const add = () => {
      this.tables.push(table);
      this.markTableDirty(table);
    };
    const remove = () => {
      this.tables = this.tables.filter((t) => t !== table);
      this.pendingDeletes.push(`${table.id}/`);
    };
    add();
    this.commit({ label, undo: remove, redo: add });
  }

  renameTable(tableId: string, name: string): void {
    const table = this.table(tableId);
    const next = name.trim();
    if (next === "") throw new EditError("テーブル名を入力してください");
    if (next === table.name) return;
    if (this.tables.some((t) => t !== table && t.name === next)) {
      throw new EditError(`同じ名前のテーブルがすでにあります：「${next}」`);
    }
    const before = table.name;
    table.name = next;
    this.commit({
      label: "テーブル名の変更",
      undo: () => (table.name = before),
      redo: () => (table.name = next),
    });
  }

  deleteTable(tableId: string): void {
    const table = this.table(tableId);
    const index = this.tables.indexOf(table);
    const remove = () => {
      this.tables.splice(this.tables.indexOf(table), 1);
      this.pendingDeletes.push(`${table.id}/`);
    };
    remove();
    this.commit({
      label: "テーブルの削除",
      undo: () => {
        this.tables.splice(index, 0, table);
        this.markTableDirty(table);
      },
      redo: remove,
    });
  }

  private uniqueTableName(base: string): string {
    let name = base;
    for (let n = 2; this.tables.some((t) => t.name === name); n++) name = `${base} (${n})`;
    return name;
  }

  private markTableDirty(table: Table): void {
    table.orderDirty = true;
    for (const c of table.columns) c.data.markAllDirty();
  }

  // ---- セル ----

  getEditText(tableId: string, row: number, columnId: string): string {
    const table = this.table(tableId);
    this.checkRow(table, row);
    const { column } = this.column(table, columnId);
    const slot = table.slot(row);
    return column.data.isNull(slot) ? "" : editText(column.meta, column.data.get(slot));
  }

  /** 1つのセルに入力する。型に合わなければ EditError。addChoice なら選択肢にない値を選択肢に足す */
  setCell(tableId: string, row: number, columnId: string, input: string, addChoice = false): void {
    const table = this.table(tableId);
    this.checkRow(table, row);
    const { column } = this.column(table, columnId);
    const metaBefore = column.meta;
    let parsed = parseInput(column.meta, input, this.context());
    if (!parsed.ok && parsed.notInChoices && addChoice) {
      column.meta = this.withNewChoice(column.meta, input.trim());
      parsed = parseInput(column.meta, input, this.context());
    }
    if (!parsed.ok) throw new EditError(parsed.message, parsed.notInChoices);
    const metaAfter = column.meta;
    const changes = new CellChanges();
    changes.record(column.data, table.slot(row), parsed.value);
    this.commit({
      label: "セルの編集",
      undo: () => {
        changes.undo();
        column.meta = metaBefore;
      },
      redo: () => {
        column.meta = metaAfter;
        changes.redo();
      },
    });
  }

  private withNewChoice(meta: ColumnMeta, label: string): ColumnMeta {
    if (meta.options.length >= MAX_CHOICES) {
      throw new EditError(`選択肢は${MAX_CHOICES.toLocaleString("ja-JP")}個までです`);
    }
    const id = meta.options.reduce((max, o) => Math.max(max, o.id), 0) + 1;
    const color = CHOICE_COLOR_ORDER[meta.options.length % CHOICE_COLOR_ORDER.length]!;
    return { ...meta, options: [...meta.options, { id, label, color }] };
  }

  /** 貼り付け。表の下にはみ出した分は行を足す。型に合わない値は入力せず数える */
  pasteCells(tableId: string, row: number, col: number, values: string[][]): PasteSummary {
    const table = this.table(tableId);
    const cells = values.reduce((n, r) => n + r.length, 0);
    if (cells > MAX_CELLS_PER_CLIPBOARD) {
      throw new EditError(`一度に貼り付けられるのは${MAX_CELLS_PER_CLIPBOARD.toLocaleString("ja-JP")}セルまでです`);
    }
    if (row < 0 || row > table.rowCount || col < 0 || col >= table.columns.length) {
      throw new EditError("貼り付ける場所が表の外です");
    }
    const ctx = this.context();
    const width = values.reduce((w, r) => Math.max(w, r.length), 0);
    const usable = Math.min(width, table.columns.length - col);
    const rowsAdded = Math.max(0, row + values.length - table.rowCount);
    const addedAt = table.rowCount;
    let addedSlots: number[] = [];
    if (rowsAdded > 0) {
      const first = table.allocateSlots(rowsAdded);
      addedSlots = range(first, first + rowsAdded);
      table.insertRows(addedAt, addedSlots);
    }
    const changes = new CellChanges();
    let rejected = 0;
    let firstError: string | null = null;
    for (let i = 0; i < values.length; i++) {
      const slot = table.slot(row + i);
      const line = values[i]!;
      for (let j = 0; j < usable; j++) {
        const { meta, data } = table.columns[col + j]!;
        const parsed = parseInput(meta, line[j] ?? "", ctx);
        if (!parsed.ok) {
          rejected++;
          firstError ??= `${(row + i + 1).toLocaleString("ja-JP")}行目の「${meta.name}」：${parsed.message}`;
          continue;
        }
        changes.record(data, slot, parsed.value);
      }
    }
    if (changes.size > 0 || rowsAdded > 0) {
      this.commit({
        label: "貼り付け",
        undo: () => {
          changes.undo();
          if (rowsAdded > 0) table.removeRows(range(addedAt, addedAt + rowsAdded));
        },
        redo: () => {
          if (rowsAdded > 0) table.insertRows(addedAt, addedSlots);
          changes.redo();
        },
      });
    }
    return { applied: changes.size, rejected, firstError, rowsAdded, skippedColumns: width - usable };
  }

  private clampRange(table: Table, r: CellRange): CellRange {
    return {
      rowStart: Math.max(0, r.rowStart),
      rowEnd: Math.min(table.rowCount, r.rowEnd),
      colStart: Math.max(0, r.colStart),
      colEnd: Math.min(table.columns.length, r.colEnd),
    };
  }

  clearCells(tableId: string, cellRange: CellRange): void {
    const table = this.table(tableId);
    const r = this.clampRange(table, cellRange);
    const changes = new CellChanges();
    for (let c = r.colStart; c < r.colEnd; c++) {
      const data = table.columns[c]!.data;
      for (let row = r.rowStart; row < r.rowEnd; row++) {
        const slot = table.slot(row);
        if (!data.isNull(slot)) changes.record(data, slot, null);
      }
    }
    if (changes.size === 0) return;
    this.commit({ label: "セルの消去", undo: () => changes.undo(), redo: () => changes.redo() });
  }

  /** 範囲の値をタブ区切りのテキストにする（真偽値は TRUE / FALSE） */
  copyCells(tableId: string, cellRange: CellRange): string {
    const table = this.table(tableId);
    const r = this.clampRange(table, cellRange);
    const cells = Math.max(0, r.rowEnd - r.rowStart) * Math.max(0, r.colEnd - r.colStart);
    if (cells > MAX_CELLS_PER_CLIPBOARD) {
      throw new EditError(`一度にコピーできるのは${MAX_CELLS_PER_CLIPBOARD.toLocaleString("ja-JP")}セルまでです`);
    }
    const rows: string[][] = [];
    for (let row = r.rowStart; row < r.rowEnd; row++) {
      const slot = table.slot(row);
      const line: string[] = [];
      for (let c = r.colStart; c < r.colEnd; c++) {
        const { meta, data } = table.columns[c]!;
        line.push(data.isNull(slot) ? "" : formatValue(meta, data.get(slot)));
      }
      rows.push(line);
    }
    return toTsv(rows);
  }

  // ---- 行 ----

  addRows(tableId: string, at: number, count: number): void {
    const table = this.table(tableId);
    if (count < 1 || at < 0 || at > table.rowCount) throw new EditError("行を追加する位置が正しくありません");
    const first = table.allocateSlots(count);
    const slots = range(first, first + count);
    table.insertRows(at, slots);
    this.commit({
      label: "行の追加",
      undo: () => table.removeRows(range(at, at + count)),
      redo: () => table.insertRows(at, slots),
    });
  }

  deleteRows(tableId: string, start: number, end: number): void {
    const table = this.table(tableId);
    const rows = range(Math.max(0, start), Math.min(table.rowCount, end));
    if (rows.length === 0) return;
    const slots = table.removeRows(rows);
    this.commit({
      label: rows.length === 1 ? "行の削除" : `${rows.length.toLocaleString("ja-JP")}行の削除`,
      undo: () => table.restoreRows(rows, slots),
      redo: () => table.removeRows(rows),
    });
  }

  // ---- 列 ----

  addColumn(tableId: string, at: number, type: ColumnType): string {
    const table = this.table(tableId);
    const index = Math.max(0, Math.min(at, table.columns.length));
    let n = table.columns.length + 1;
    while (table.columns.some((c) => c.meta.name === `列${n}`)) n++;
    const meta: ColumnMeta = {
      id: table.newColumnId(),
      name: `列${n}`,
      type,
      format: { ...DEFAULT_FORMAT },
      options: [],
      width: defaultWidth(type),
    };
    const data = createColumn(type);
    data.ensureLength(table.slotCount);
    const column: TableColumn = { meta, data };
    const frozenBefore = table.frozenColumns;
    const add = () => {
      table.columns.splice(index, 0, column);
      if (index < frozenBefore) table.frozenColumns = frozenBefore + 1;
      data.markAllDirty();
    };
    add();
    this.commit({
      label: "列の追加",
      undo: () => {
        table.columns.splice(table.columns.indexOf(column), 1);
        table.frozenColumns = frozenBefore;
        this.pendingDeletes.push(`${table.id}/${meta.id}/`);
      },
      redo: add,
    });
    return meta.id;
  }

  deleteColumn(tableId: string, columnId: string): void {
    const table = this.table(tableId);
    const { index, column } = this.column(table, columnId);
    if (table.columns.length === 1) throw new EditError("最後の列は削除できません");
    const frozenBefore = table.frozenColumns;
    const remove = () => {
      table.columns.splice(index, 1);
      if (index < frozenBefore) table.frozenColumns = frozenBefore - 1;
      this.pendingDeletes.push(`${table.id}/${column.meta.id}/`);
    };
    remove();
    this.commit({
      label: "列の削除",
      undo: () => {
        table.columns.splice(index, 0, column);
        table.frozenColumns = frozenBefore;
        column.data.markAllDirty();
      },
      redo: remove,
    });
  }

  /** 列名・書式・幅・選択肢を変える。幅だけの変更は元に戻す記録に残さない */
  updateColumn(tableId: string, columnId: string, changes: ColumnChanges): void {
    const table = this.table(tableId);
    const { column } = this.column(table, columnId);
    const before = column.meta;
    const after: ColumnMeta = { ...before };

    if (changes.name !== undefined) {
      const name = changes.name.trim();
      if (name === "") throw new EditError("列名を入力してください");
      if (table.columns.some((c) => c !== column && c.meta.name === name)) {
        throw new EditError(`同じ名前の列がすでにあります：「${name}」`);
      }
      after.name = name;
    }
    if (changes.width !== undefined) {
      after.width = Math.round(Math.max(MIN_COLUMN_WIDTH, Math.min(MAX_COLUMN_WIDTH, changes.width)));
    }
    if (changes.format !== undefined) {
      const decimals = changes.format.decimals;
      if (decimals !== null && (!Number.isInteger(decimals) || decimals < 0 || decimals > 10)) {
        throw new EditError("小数の桁数は 0〜10 で指定してください");
      }
      after.format = { ...changes.format };
    }
    const cleared = new CellChanges();
    if (changes.options !== undefined) {
      const labels = new Set<string>();
      for (const o of changes.options) {
        const label = o.label.trim();
        if (label === "") throw new EditError("選択肢の名前を入力してください");
        if (labels.has(label)) throw new EditError(`同じ名前の選択肢があります：「${label}」`);
        labels.add(label);
      }
      if (changes.options.length > MAX_CHOICES) throw new EditError(`選択肢は${MAX_CHOICES.toLocaleString("ja-JP")}個までです`);
      after.options = changes.options.map((o) => ({ ...o, label: o.label.trim() }));
      // 消した選択肢を使っていたセルは空値にする
      const kept = new Set(after.options.map((o) => o.id));
      const removed = before.options.filter((o) => !kept.has(o.id));
      if (removed.length > 0 && before.type === "choice") {
        const removedIds = new Set(removed.map((o) => o.id));
        for (let r = 0; r < table.rowCount; r++) {
          const slot = table.slot(r);
          if (!column.data.isNull(slot) && removedIds.has(column.data.get(slot) as number)) {
            cleared.record(column.data, slot, null);
          }
        }
      }
    }
    column.meta = after;
    const onlyWidth = Object.keys(changes).every((k) => k === "width");
    if (onlyWidth) {
      this.changed();
      return;
    }
    this.commit({
      label: "列の設定の変更",
      undo: () => {
        cleared.undo();
        column.meta = before;
      },
      redo: () => {
        column.meta = after;
        cleared.redo();
      },
    });
  }

  countChoiceUse(tableId: string, columnId: string, optionId: number): number {
    const table = this.table(tableId);
    const { column } = this.column(table, columnId);
    let count = 0;
    for (let r = 0; r < table.rowCount; r++) {
      const slot = table.slot(r);
      if (!column.data.isNull(slot) && column.data.get(slot) === optionId) count++;
    }
    return count;
  }

  previewTypeChange(tableId: string, columnId: string, type: ColumnType): TypeChangePreview {
    const table = this.table(tableId);
    const { index } = this.column(table, columnId);
    const { failures, examples } = convertColumn(table, index, type, this.context());
    return { failures, examples };
  }

  /** 型を変える。変換できない値は空値にする（確認は画面側で previewTypeChange を使って行う） */
  changeType(tableId: string, columnId: string, type: ColumnType): void {
    const table = this.table(tableId);
    const { index, column } = this.column(table, columnId);
    if (column.meta.type === type) return;
    const conversion = convertColumn(table, index, type, this.context());
    const before = { meta: column.meta, data: column.data };
    const after = { meta: conversion.meta, data: conversion.data };
    const apply = (state: { meta: ColumnMeta; data: Column }) => {
      column.meta = state.meta;
      column.data = state.data;
      this.pendingDeletes.push(`${table.id}/${column.meta.id}/`);
      state.data.markAllDirty();
    };
    apply(after);
    this.commit({ label: "型の変更", undo: () => apply(before), redo: () => apply(after) });
  }

  /** 左から count 列を固定する（元に戻す記録には残さない） */
  setFrozen(tableId: string, count: number): void {
    const table = this.table(tableId);
    table.frozenColumns = Math.max(0, Math.min(Math.floor(count), table.columns.length));
    this.changed();
  }

  // ---- 元に戻す／やり直し ----

  undo(): string | null {
    const command = this.history.undo();
    if (command) this.changed();
    return command?.label ?? null;
  }

  redo(): string | null {
    const command = this.history.redo();
    if (command) this.changed();
    return command?.label ?? null;
  }
}
