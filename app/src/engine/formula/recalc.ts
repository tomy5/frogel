// テーブルの計算列を計算する。
// 計算列（meta.formula のある列）は、ほかの列と同じく型付きの列に値を持ち、行ごとのエラーの理由を別に持つ。
// 値を変える操作のあと（Workbook.changed）に、ブックの計算列をすべて計算し直す（まず動くものとして全行。
// 値が変わらない行は書かないので、保存が要る印も付かない）。計算列が計算列を使うときは、使われる方を先に計算する
// （LOOKUP・EXISTS でほかのテーブルの列を使うときも同じ。テーブルをまたいで順を決める）。

import { MAX_TEXT_LENGTH } from "../../shared/textLimit";
import type { ColumnMeta } from "../../shared/schema";
import { createColumn, type Column } from "../store/column";
import type { Table, TableColumn } from "../store/table";
import type { CellRaw } from "../types/values";
import { RowError, columnShapeOf, compileFormula, tableRefKey, type AggregateRows, type Compiled, type FormulaColumn, type FormulaEnv, type FormulaTable } from "./compile";
import { FormulaError, columnRefText, referencedColumns, referencedNames } from "./parse";
import { msg } from "../../shared/i18n";

/** 計算列の行ごとのエラー。at[スロット] は messages の番号 + 1（0 はエラーなし） */
export type FormulaErrors = { at: Uint32Array; messages: string[]; count: number };

/** 列のエラーの理由（なければ null） */
export function errorAt(column: TableColumn, slot: number): string | null {
  const e = column.errors;
  if (!e) return null;
  const i = e.at[slot] ?? 0;
  return i === 0 ? null : e.messages[i - 1]!;
}

/** ブックの定数（値は data の 0 番目に1つだけ持つ） */
export type FormulaConstants = readonly { meta: ColumnMeta; data: Column }[];

/**
 * 集計の関数で集める行。値の入っている最後の行まで（計算列の値は見ない。計算列は表の下の空の行にも値を出すことがあるため）。
 * view：見えている行だけ（集計行の式。絞り込み中は条件に合う行）。そうでなければすべての行（計算列の中。絞り込みで値が変わらないように）
 */
export function aggregateRows(table: Table, view: boolean): AggregateRows {
  const inputs = table.columns.filter((c) => c.meta.formula === undefined);
  const slotOf = view ? (r: number) => table.viewSlot(r) : (r: number) => table.slot(r);
  let n = view ? table.viewCount() : table.rowCount;
  // 数式のない列が1つもない（計算列だけの表）ときは、値の入った最後の行を決められないので、すべての行を集める
  while (inputs.length > 0 && n > 0) {
    const slot = slotOf(n - 1);
    if (inputs.some((c) => !c.data.isNull(slot))) break;
    n--;
  }
  return {
    count: n,
    slot: slotOf,
    rowNumber: view ? (r) => table.viewPosition(r) + 1 : (r) => r + 1,
  };
}

/** 数式から見える列（計算列なら、行のエラーの理由も読めるように） */
function formulaColumn(c: TableColumn): FormulaColumn {
  const fc: FormulaColumn = { meta: c.meta, data: c.data };
  if (c.meta.formula !== undefined) fc.errorAt = (slot) => errorAt(c, slot);
  return fc;
}

/** tables：ブックのテーブル（ほかのテーブルの列を LOOKUP・EXISTS で使うため。省くと table だけ） */
export function envFor(table: Table, today: number, constants: FormulaConstants, summary = false, tables: readonly Table[] = [table]): FormulaEnv {
  let rows: AggregateRows | null = null;
  return {
    today,
    // 集める行は、集計の関数を使うときに初めて数える
    get rows() {
      return (rows ??= aggregateRows(table, summary));
    },
    ...(summary && { summary: true }),
    constant: (name) => constants.find((c) => c.meta.name === name) ?? null,
    column: (name) => {
      const c = table.columns.find((x) => x.meta.name === name);
      return c ? formulaColumn(c) : null;
    },
    table: (name): FormulaTable | null => {
      const t = tables.find((x) => x.name === name) ?? (table.name === name ? table : null);
      if (!t) return null;
      return {
        id: t.id,
        name: t.name,
        own: t === table,
        column: (col) => {
          const c = t.columns.find((x) => x.meta.name === col);
          return c ? formulaColumn(c) : null;
        },
        rowCount: t.rowCount,
        slot: (r) => t.slot(r),
        orderVersion: t.orderVersion,
      };
    },
  };
}

/** ブックの中の列を表す文字（テーブルの id と列の id） */
const keyOf = (table: Table, column: TableColumn) => tableRefKey(table.id, column.meta.id);

/** 計算列ごとに、数式が使っている列（ブックの中。型までは見ず、名前だけで拾う） */
function bookRefs(tables: readonly Table[]): Map<string, { table: Table; column: TableColumn; refs: Set<string> }> {
  const out = new Map<string, { table: Table; column: TableColumn; refs: Set<string> }>();
  for (const table of tables) {
    for (const column of table.columns) {
      if (column.meta.formula === undefined) continue;
      out.set(keyOf(table, column), { table, column, refs: refsOfFormula(tables, table, column.meta.formula) });
    }
  }
  return out;
}

/** 数式が使っている列（ブックの中の列を表す文字。読めなければ空） */
function refsOfFormula(tables: readonly Table[], table: Table, source: string): Set<string> {
  const keys = new Set<string>();
  for (const ref of referencedColumns(source)) {
    const t = ref.table === undefined ? table : (tables.find((x) => x.name === ref.table) ?? (table.name === ref.table ? table : null));
    const c = t?.columns.find((x) => x.meta.name === ref.name);
    if (t && c) keys.add(keyOf(t, c));
  }
  return keys;
}

/** ブックの中の列 key を（計算列を通して）使っている計算列（ブックの中の列を表す文字） */
function usersOf(graph: ReturnType<typeof bookRefs>, key: string): Set<string> {
  const found = new Set<string>();
  const queue = [key];
  while (queue.length > 0) {
    const id = queue.pop()!;
    for (const [user, { refs }] of graph) {
      if (refs.has(id) && !found.has(user)) {
        found.add(user);
        queue.push(user);
      }
    }
  }
  return found;
}

/**
 * 数式を確かめる（書き方・型・循環参照）。正しければ型と参照を返し、正しくなければ FormulaError。
 * column：数式を付ける列（その列自身や、その列を使う計算列を参照すると循環になる。ほかのテーブルを通しても同じ）
 */
export function checkFormula(table: Table, column: TableColumn, source: string, today: number, constants: FormulaConstants = [], tables: readonly Table[] = [table]): Compiled {
  if (referencedNames(source).includes(column.meta.name)) throw new FormulaError(msg.formula.selfReference);
  const compiled = compileFormula(source, envFor(table, today, constants, false, tables));
  const self = keyOf(table, column);
  // この列を（計算列を通して）使っている列を参照していれば循環になる
  const users = usersOf(bookRefs(tables.includes(table) ? tables : [...tables, table]), self);
  for (const id of compiled.refs) {
    if (id === column.meta.id) throw new FormulaError(msg.formula.selfReference);
    if (users.has(tableRefKey(table.id, id))) {
      const name = table.columns.find((c) => c.meta.id === id)?.meta.name ?? id;
      throw new FormulaError(msg.formula.circular(name));
    }
  }
  for (const key of compiled.tableRefs) {
    if (!users.has(key)) continue;
    const [tableId, columnId] = key.split("\u0000");
    const t = tables.find((x) => x.id === tableId);
    const c = t?.columns.find((x) => x.meta.id === columnId);
    throw new FormulaError(msg.formula.circularTable(t && c ? columnRefText(t.name, c.meta.name) : key));
  }
  return compiled;
}

/** 集計行の集計の式を確かめる。正しければ型と参照を返し、正しくなければ FormulaError */
export function checkSummaryFormula(table: Table, source: string, today: number, constants: FormulaConstants = [], tables: readonly Table[] = [table]): Compiled {
  return compileFormula(source, envFor(table, today, constants, true, tables));
}

/** この列を（計算列を通して）使っている、同じテーブルの計算列の id */
export function dependentsOf(table: Table, columnId: string): Set<string> {
  const users = usersOf(bookRefs([table]), tableRefKey(table.id, columnId));
  return new Set([...users].map((key) => key.split("\u0000")[1]!));
}

/** ほかのテーブルで、この列を数式（計算列の数式か集計行の式）に書いている列 */
export function foreignUsersOf(tables: readonly Table[], table: Table, columnId: string): { table: Table; column: TableColumn }[] {
  const key = tableRefKey(table.id, columnId);
  const out: { table: Table; column: TableColumn }[] = [];
  for (const t of tables) {
    if (t === table) continue;
    for (const c of t.columns) {
      const sources = [c.meta.formula, c.meta.summaryFormula].filter((f): f is string => f !== undefined);
      if (sources.some((f) => refsOfFormula(tables, t, f).has(key))) out.push({ table: t, column: c });
    }
  }
  return out;
}

/** ほかのテーブルで、このテーブルの列を数式に書いている列 */
export function tableUsersOf(tables: readonly Table[], table: Table): { table: Table; column: TableColumn }[] {
  const out: { table: Table; column: TableColumn }[] = [];
  for (const t of tables) {
    if (t === table) continue;
    for (const c of t.columns) {
      const sources = [c.meta.formula, c.meta.summaryFormula].filter((f): f is string => f !== undefined);
      if (sources.some((f) => referencedColumns(f).some((r) => r.table === table.name))) out.push({ table: t, column: c });
    }
  }
  return out;
}

/** 計算列を、使われる方が先になるように並べる（ブックの中のすべて。循環していれば、残りは最後に回す） */
function order(tables: readonly Table[]): { table: Table; column: TableColumn }[] {
  const graph = bookRefs(tables);
  const done = new Set<string>();
  const out: { table: Table; column: TableColumn }[] = [];
  let progress = true;
  while (out.length < graph.size && progress) {
    progress = false;
    for (const [key, item] of graph) {
      if (done.has(key)) continue;
      const waiting = [...item.refs].some((id) => id !== key && graph.has(id) && !done.has(id));
      if (waiting) continue;
      done.add(key);
      out.push(item);
      progress = true;
    }
  }
  for (const [key, item] of graph) if (!done.has(key)) out.push(item);
  return out;
}

/** ブックの計算列をすべて計算する（テーブルをまたいで、使われる方を先に）。計算列がなければ何もしない */
export function recalcBook(tables: readonly Table[], today: number, constants: FormulaConstants = []): void {
  if (!tables.some((t) => t.columns.some((c) => c.meta.formula !== undefined))) return;
  for (const { table, column } of order(tables)) recalcColumn(table, column, today, constants, tables);
}

/** テーブルの計算列をすべて計算する。計算列がなければ何もしない */
export function recalcTable(table: Table, today: number, constants: FormulaConstants = []): void {
  recalcBook([table], today, constants);
}

function recalcColumn(table: Table, column: TableColumn, today: number, constants: FormulaConstants, tables: readonly Table[]): void {
  const n = table.rowCount;
  const messages: string[] = [];
  const index = new Map<string, number>();
  const at = new Uint32Array(Math.max(table.slotCount, column.data.length, 1));
  let count = 0;
  const fail = (slot: number, message: string) => {
    let i = index.get(message);
    if (i === undefined) {
      messages.push(message);
      i = messages.length;
      index.set(message, i);
    }
    at[slot] = i;
    count++;
  };

  let compiled: Compiled | null = null;
  let problem: string | null = null;
  try {
    compiled = checkFormula(table, column, column.meta.formula!, today, constants, tables);
  } catch (e) {
    if (!(e instanceof FormulaError)) throw e;
    problem = msg.formula.invalid(e.message);
  }

  // 式の結果の型が変わったら（使っている列の型を変えたときなど）、列をその型で作り直す
  if (compiled) {
    const shape = columnShapeOf(compiled.type);
    const meta = column.meta;
    if (meta.type !== shape.type || (shape.currency && meta.format.currency !== shape.currency)) {
      column.meta = { ...meta, type: shape.type, format: { ...meta.format, ...(shape.currency && { currency: shape.currency }) } };
      if (meta.type !== shape.type) {
        column.data = createColumn(shape.type);
        column.data.ensureLength(table.slotCount);
      }
    }
  }

  const data = column.data;
  data.ensureLength(table.slotCount);
  const type = column.meta.type;
  for (let r = 0; r < n; r++) {
    const slot = table.slot(r);
    let raw: CellRaw | null;
    if (!compiled) {
      fail(slot, problem!);
      raw = null;
    } else {
      const v = compiled.evaluate(slot);
      if (v instanceof RowError) {
        fail(slot, v.message);
        raw = null;
      } else if (v === null) {
        raw = null;
      } else if (typeof v === "boolean") {
        raw = v ? 1 : 0;
      } else if (typeof v === "string") {
        if (type !== "text") raw = null;
        else if (v.length > MAX_TEXT_LENGTH) {
          fail(slot, msg.formula.resultTooLong(MAX_TEXT_LENGTH.toLocaleString("ja-JP")));
          raw = null;
        } else raw = v === "" ? null : v;
      } else raw = v;
    }
    // 値が変わったときだけ書く（変わらなければ、保存が要る印を付けない）
    const before = data.isNull(slot) ? null : data.get(slot);
    if (before !== raw) data.set(slot, raw);
  }
  column.errors = count > 0 ? { at, messages, count } : undefined;
}
