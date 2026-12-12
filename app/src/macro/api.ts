// マクロに渡す Book・Table・Column（型は frogelTypes.ts の frogel.d.ts）。
// ターミナルから動かすときも、これからアプリの中で動かすときも、Workbook（engine/workbook.ts）の上のこの形を使う。
// 列をまとめて読み書きする形にする（行ごとに呼ぶと、100万行では呼び出しが多すぎるため）。
// 中身（Workbook・テーブルの id）は閉じ込めて、マクロからは見えないようにする

import { COLUMN_TYPES, type ColumnType, type CurrencyCode } from "../shared/schema";
import { msg } from "../shared/i18n";
import { EditError, type Workbook } from "../engine/workbook";
import type { Table as EngineTable, TableColumn } from "../engine/store/table";
import { fromMacroValue, MacroError, toMacroValue, type MacroValue } from "./values";
import type { CellRaw } from "../engine/types/values";

/** マクロが変えたものの数（終わったあとに知らせる） */
export type MacroStats = { cellsChanged: number; rowsAdded: number; rowsDeleted: number; tablesAdded: number; sorted: number };

export function emptyStats(): MacroStats {
  return { cellsChanged: 0, rowsAdded: 0, rowsDeleted: 0, tablesAdded: 0, sorted: 0 };
}

export type MacroColumn = {
  readonly name: string;
  readonly type: ColumnType;
  readonly computed: boolean;
  values(): MacroValue[];
  setValues(values: readonly unknown[]): void;
};

export type MacroTable = {
  readonly name: string;
  readonly rowCount: number;
  readonly columnNames: string[];
  column(name: string): MacroColumn;
  rowsWhere(test: (row: number) => unknown): number[];
  addRows(count: number): void;
  deleteRows(rows: readonly number[]): void;
  sort(keys: readonly { column: string; direction?: "asc" | "desc" }[]): void;
  replaceRows(source: MacroTable, rows: readonly number[], columns: readonly string[]): void;
};

export type MacroBook = {
  readonly tableNames: string[];
  table(name: string): MacroTable;
  addTable(name: string, columns: readonly { name: string; type: ColumnType; currency?: CurrencyCode; choices?: readonly string[] }[]): MacroTable;
};

/** エンジンの誤り（読み取り専用など）は、マクロの誤りとして出す */
function engine<T>(run: () => T): T {
  try {
    return run();
  } catch (e) {
    if (e instanceof EditError) throw new MacroError(e.message);
    throw e;
  }
}

/**
 * ブックを、マクロに渡す形にする。stats に変えたものの数を足していく。
 * onChange は、ブックを変える操作（setValues・addRows・deleteRows・sort・replaceRows・addTable）を1回し終えるたびに呼ぶ
 * （1手ずつ書き戻すとき。読むだけの操作や、何も変えずに終わった操作では呼ばない）
 */
export function macroBook(wb: Workbook, stats: MacroStats = emptyStats(), onChange: () => void = () => {}): MacroBook {
  // テーブルの見本（Table → マクロに見せる形）。同じテーブルには同じものを返す（source を見分けるため）
  const wrapped = new WeakMap<EngineTable, MacroTable>();
  const owners = new WeakMap<MacroTable, string>();

  const tableById = (id: string): EngineTable => {
    const table = wb.tables.find((t) => t.id === id);
    if (!table) throw new MacroError(msg.macro.tableGone);
    return table;
  };

  const findColumn = (table: EngineTable, name: string): TableColumn => {
    const column = table.columns.find((c) => c.meta.name === name);
    if (!column) throw new MacroError(msg.macro.noColumn(table.name, String(name), table.columns.map((c) => c.meta.name)));
    return column;
  };

  const checkRows = (table: EngineTable, rows: readonly number[]): void => {
    if (!Array.isArray(rows)) throw new MacroError(msg.macro.needRowList);
    for (const r of rows) {
      if (!Number.isInteger(r) || r < 0 || r >= table.rowCount) throw new MacroError(msg.macro.rowOutside(r, table.rowCount));
    }
  };

  const readColumn = (table: EngineTable, column: TableColumn): MacroValue[] => {
    const values = new Array<MacroValue>(table.rowCount);
    for (let r = 0; r < table.rowCount; r++) values[r] = toMacroValue(column.meta, wb.valueAt(table, column, r));
    return values;
  };

  const wrapColumn = (tableId: string, columnId: string): MacroColumn => {
    const current = () => {
      const table = tableById(tableId);
      const column = table.columns.find((c) => c.meta.id === columnId);
      if (!column) throw new MacroError(msg.macro.columnGone);
      return { table, column };
    };
    const { column: first } = current();
    return Object.freeze({
      name: first.meta.name,
      type: first.meta.type,
      computed: first.meta.formula !== undefined,
      values: () => {
        const { table, column } = current();
        return readColumn(table, column);
      },
      setValues: (values: readonly unknown[]) => {
        const { table, column } = current();
        if (column.meta.formula !== undefined) throw new MacroError(msg.macro.computedColumn(column.meta.name));
        if (!Array.isArray(values)) throw new MacroError(msg.macro.needValueList(column.meta.name));
        if (values.length !== table.rowCount) throw new MacroError(msg.macro.lengthMismatch(column.meta.name, values.length, table.rowCount));
        const raw = new Array<CellRaw | null>(values.length);
        for (let r = 0; r < values.length; r++) raw[r] = fromMacroValue(column.meta, values[r], r);
        const changed = engine(() => wb.setColumnValues(tableId, columnId, raw));
        stats.cellsChanged += changed;
        if (changed > 0) onChange();
      },
    });
  };

  const wrapTable = (table: EngineTable): MacroTable => {
    const known = wrapped.get(table);
    if (known) return known;
    const id = table.id;
    const self: MacroTable = Object.freeze({
      get name() {
        return tableById(id).name;
      },
      get rowCount() {
        return tableById(id).rowCount;
      },
      get columnNames() {
        return tableById(id).columns.map((c) => c.meta.name);
      },
      column: (name: string) => {
        const t = tableById(id);
        return wrapColumn(id, findColumn(t, name).meta.id);
      },
      rowsWhere: (test: (row: number) => unknown) => {
        if (typeof test !== "function") throw new MacroError(msg.macro.needFunction);
        const t = tableById(id);
        const rows: number[] = [];
        for (let r = 0; r < t.rowCount; r++) if (test(r) === true) rows.push(r);
        return rows;
      },
      addRows: (count: number) => {
        if (!Number.isInteger(count) || count < 0) throw new MacroError(msg.macro.badCount(String(count)));
        if (count === 0) return;
        engine(() => wb.appendRows(id, count));
        stats.rowsAdded += count;
        onChange();
      },
      deleteRows: (rows: readonly number[]) => {
        const t = tableById(id);
        checkRows(t, rows);
        const deleted = engine(() => wb.deleteRowsAt(id, rows));
        stats.rowsDeleted += deleted;
        if (deleted > 0) onChange();
      },
      sort: (keys: readonly { column: string; direction?: "asc" | "desc" }[]) => {
        const t = tableById(id);
        if (!Array.isArray(keys) || keys.length === 0) throw new MacroError(msg.workbook.chooseSortColumn);
        const sortKeys = keys.map((k) => {
          const direction = k.direction ?? "asc";
          if (direction !== "asc" && direction !== "desc") throw new MacroError(msg.workbook.badSortDirection);
          return { columnId: findColumn(t, k.column).meta.id, direction };
        });
        if (t.rowCount === 0) return;
        engine(() => wb.sortRows(id, sortKeys));
        stats.sorted++;
        onChange();
      },
      replaceRows: (source: MacroTable, rows: readonly number[], columns: readonly string[]) => {
        const sourceId = owners.get(source);
        if (sourceId === undefined) throw new MacroError(msg.macro.needTable);
        const from = tableById(sourceId);
        const to = tableById(id);
        checkRows(from, rows);
        if (!Array.isArray(columns) || columns.length === 0) throw new MacroError(msg.macro.needColumnList);
        // 先に値をすべて確かめてから変える（途中で止まって、半分だけ変わらないように）
        const filled = columns.map((name) => {
          const target = findColumn(to, name);
          if (target.meta.formula !== undefined) throw new MacroError(msg.macro.computedColumn(target.meta.name));
          const origin = findColumn(from, name);
          const raw = rows.map((r) => fromMacroValue(target.meta, toMacroValue(origin.meta, wb.valueAt(from, origin, r)), r));
          return { columnId: target.meta.id, raw };
        });
        const before = to.rowCount;
        if (before > 0) stats.rowsDeleted += engine(() => wb.deleteRowsAt(id, Array.from({ length: before }, (_, i) => i)));
        engine(() => wb.appendRows(id, rows.length));
        stats.rowsAdded += rows.length;
        for (const f of filled) stats.cellsChanged += engine(() => wb.setColumnValues(id, f.columnId, f.raw));
        onChange();
      },
    });
    wrapped.set(table, self);
    owners.set(self, id);
    return self;
  };

  return Object.freeze({
    get tableNames() {
      return wb.tables.map((t) => t.name);
    },
    table: (name: string) => {
      const table = wb.tables.find((t) => t.name === name);
      if (!table) throw new MacroError(msg.macro.noTable(String(name), wb.tables.map((t) => t.name)));
      return wrapTable(table);
    },
    addTable: (name: string, columns: readonly { name: string; type: ColumnType; currency?: CurrencyCode; choices?: readonly string[] }[]) => {
      if (typeof name !== "string") throw new MacroError(msg.workbook.enterTableName);
      if (!Array.isArray(columns)) throw new MacroError(msg.macro.noColumns(name));
      for (const c of columns) {
        if (typeof c?.name !== "string") throw new MacroError(msg.macro.emptyColumnName(name));
        if (!COLUMN_TYPES.includes(c.type)) throw new MacroError(msg.macro.unknownType(c.name, String(c.type)));
      }
      const id = engine(() => wb.addTableWithColumns(name, columns));
      stats.tablesAdded++;
      onChange();
      return wrapTable(tableById(id));
    },
  });
}
