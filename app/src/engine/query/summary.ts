import type { SummaryResult } from "../../shared/protocol";
import { DEFAULT_FORMAT, summaryKindsFor, type ColumnMeta, type SummaryKind } from "../../shared/schema";
import { RowError, columnShapeOf, type ValueType } from "../formula/compile";
import { FormulaError, referencedColumns } from "../formula/parse";
import { checkSummaryFormula, type FormulaConstants } from "../formula/recalc";
import type { TextColumn, TypedColumn } from "../store/column";
import type { Table, TableColumn } from "../store/table";
import { formatValue, fractionDigits, shownNumber } from "../types/values";
import { msg } from "../../shared/i18n";

// 集計行：列ごとに、見えている行（絞り込み中は条件に合う行だけ）を1つの値にまとめる。
// 表の下の空の行は数えない（値の入っている最後の行まで）。計算列の計算できない行は除き、除いた数を返す

/** 平均の小数の桁数（「自動」の列）。列の値の桁数がこれより長ければ、そちらに合わせる */
const AVERAGE_DECIMALS = 2;

type Cached = { key: string; result: SummaryResult };
const cache = new WeakMap<TableColumn, Cached>();

/** 件数の表示（行番号と同じく3桁ごとに区切る） */
const countText = (n: number) => n.toLocaleString("ja-JP");

/** 集計の式を計算するのに要るもの（ブックの定数と今日。tables はブックのテーブルで、LOOKUP・EXISTS でほかのテーブルを使うため） */
export type SummaryContext = { constants: FormulaConstants; today: number; tables?: readonly Table[] };

/** 列の集計。集計を選んでいないか、型で選べない集計なら null。集計の式は context がなければ出さない */
export function columnSummary(table: Table, column: TableColumn, rows: number, context?: SummaryContext): SummaryResult | null {
  if (column.meta.summaryFormula !== undefined) return context ? formulaSummary(table, column, rows, context) : null;
  const kind = column.meta.summary;
  if (!kind || !summaryKindsFor(column.meta.type).includes(kind)) return null;
  // 値・並び・見せる行・列の設定（書式や選択肢の名前）が変わるまで、前の結果を使う
  const key = `${column.data.version}/${table.orderVersion}/${table.shownVersion}/${rows}/${column.errors?.count ?? 0}`;
  const cached = cache.get(column);
  if (cached && cached.key === key && cachedMeta.get(cached) === column.meta) return cached.result;
  const result = compute(table, column, kind, rows);
  const entry = { key, result };
  cachedMeta.set(entry, column.meta);
  cache.set(column, entry);
  return result;
}

const cachedMeta = new WeakMap<Cached, ColumnMeta>();

/**
 * 集計の式の結果。式が使う値（どの列・定数か）までは追わず、テーブルの列と定数のどれかが変わったら計算し直す。
 * 見えている行（絞り込み中は条件に合う行）を集める
 */
/** 選択肢の列の、選択肢の番号と名前（取り置きを見分けるため。選択肢の列でなければ空） */
const optionsKey = (meta: TableColumn["meta"]): string => (meta.type === "choice" ? JSON.stringify(meta.options.map((o) => [o.id, o.label])) : "");

function formulaSummary(table: Table, column: TableColumn, rows: number, context: SummaryContext): SummaryResult {
  const key = [
    table.orderVersion,
    table.shownVersion,
    rows,
    context.today,
    // 選択肢の列は名前で比べるので、選択肢の名前が変わったら計算し直す（名前だけの変更では値の番号は変わらない）
    ...table.columns.map((c) => `${c.meta.id}:${c.meta.type}:${identity(c.data)}.${c.data.version}:${c.errors?.count ?? 0}:${optionsKey(c.meta)}`),
    ...context.constants.map((c) => `${c.meta.id}:${c.meta.type}:${c.meta.format.currency}:${identity(c.data)}.${c.data.version}`),
    // LOOKUP・EXISTS で使うほかのテーブル（名前・行・列の値）
    ...referencedColumns(column.meta.summaryFormula!).flatMap((r) => {
      const t = r.table === undefined ? null : context.tables?.find((x) => x.name === r.table);
      return t ? [`${t.id}:${t.name}:${t.rowCount}:${t.orderVersion}`, ...t.columns.map((c) => `${c.meta.id}:${c.meta.name}:${c.meta.type}:${identity(c.data)}.${c.data.version}:${c.errors?.count ?? 0}:${optionsKey(c.meta)}`)] : [];
    }),
  ].join("/");
  const cached = cache.get(column);
  if (cached && cached.key === key && cachedMeta.get(cached) === column.meta) return cached.result;
  const result = evaluateSummaryFormula(table, column, context);
  const entry = { key, result };
  cachedMeta.set(entry, column.meta);
  cache.set(column, entry);
  return result;
}

/** 列のデータの番号（作り直した列を、版番号が同じでも別のものと分けるため） */
const identities = new WeakMap<object, number>();
let nextIdentity = 1;
function identity(o: object): number {
  let id = identities.get(o);
  if (id === undefined) identities.set(o, (id = nextIdentity++));
  return id;
}

function evaluateSummaryFormula(table: Table, column: TableColumn, context: SummaryContext): SummaryResult {
  try {
    const compiled = checkSummaryFormula(table, column.meta.summaryFormula!, context.today, context.constants, context.tables ?? [table]);
    // 列は集計の関数の中にしかないので、どの行で計算しても同じ値になる
    const v = compiled.evaluate(0);
    if (v instanceof RowError) return { text: "", error: v.message };
    if (v === null) return { text: "" };
    return { text: formatResult(table, column, compiled.type, v) };
  } catch (e) {
    if (!(e instanceof FormulaError)) throw e;
    return { text: "", error: msg.check.summaryInvalid(e.message) };
  }
}

/** 集計の式の結果を文字にする。結果が列と同じ型なら、列の書式（小数の桁・% など）で出す */
function formatResult(table: Table, column: TableColumn, type: ValueType, v: number | string | boolean): string {
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  const shape = columnShapeOf(type);
  const meta = column.meta;
  const same = meta.type === shape.type && (shape.currency === undefined || meta.format.currency === shape.currency);
  if (same) {
    if (meta.type !== "number" && meta.type !== "currency") return formatValue(meta, v, table.autoDecimals(column));
    const auto = table.autoDecimals(column);
    // 指数の形の列は、列の仮数の桁数にそろえる
    if (table.autoExponent(column)) return formatValue(meta, v, auto, true);
    const digits = Math.max(auto ?? 0, Math.min(AVERAGE_DECIMALS, fractionDigits(shownNumber(meta, v))));
    return formatValue(meta, v, digits);
  }
  if (shape.type === "number") return v.toLocaleString("ja-JP", { maximumFractionDigits: 10 });
  const plain: ColumnMeta = { id: "", name: "", type: shape.type, format: { ...DEFAULT_FORMAT, ...(shape.currency && { currency: shape.currency }) }, options: [], width: 0 };
  return formatValue(plain, v);
}

/** 列の、選べる集計すべての結果（集計の一覧に、選んだら出る値を並べるため）。1回なめて求める */
export function allSummaries(table: Table, column: TableColumn, rows: number): Partial<Record<SummaryKind, SummaryResult>> {
  const kinds = summaryKindsFor(column.meta.type);
  const stats = accumulate(table, column, rows, kinds.includes("median"), kinds.includes("distinct"));
  const out: Partial<Record<SummaryKind, SummaryResult>> = {};
  for (const kind of kinds) out[kind] = format(table, column, kind, stats);
  return out;
}

function compute(table: Table, column: TableColumn, kind: SummaryKind, rows: number): SummaryResult {
  return format(table, column, kind, accumulate(table, column, rows, kind === "median", kind === "distinct"));
}

type Stats = {
  excluded: number;
  empty: number;
  count: number;
  sum: number;
  min: number;
  max: number;
  trues: number;
  distinct: number;
  /** 中央値を求めるときだけ、集めた値（count 個） */
  collected: Float64Array | null;
};

/** 見えている行の値をなめて、集計に要る数を集める（中央値・種類の数は、要るときだけ集める） */
function accumulate(table: Table, column: TableColumn, rows: number, median: boolean, wantDistinct: boolean): Stats {
  const { meta, data, errors } = column;
  let excluded = 0;
  let empty = 0;
  let count = 0;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  let trues = 0;
  const distinct = wantDistinct ? new Set<string | number>() : null;
  const numeric = meta.type !== "text";
  const values = numeric ? (data as TypedColumn).values : null;
  const text = numeric ? null : (data as TextColumn);
  const collected = median && values ? new Float64Array(rows) : null;
  for (let r = 0; r < rows; r++) {
    const slot = table.viewSlot(r);
    if (errors && (errors.at[slot] ?? 0) !== 0) {
      excluded++;
      continue;
    }
    if (data.isNull(slot)) {
      empty++;
      continue;
    }
    count++;
    if (distinct) distinct.add(text ? text.get(slot) : values![slot]!);
    if (values) {
      const v = values[slot]!;
      if (collected) collected[count - 1] = v;
      sum += v;
      if (v < min) min = v;
      if (v > max) max = v;
      if (v === 1) trues++;
    }
  }
  return { excluded, empty, count, sum, min, max, trues, distinct: distinct?.size ?? 0, collected: collected ? collected.subarray(0, count) : null };
}

/** 集めた数から、集計 kind の表示用の文字を作る */
function format(table: Table, column: TableColumn, kind: SummaryKind, stats: Stats): SummaryResult {
  const { meta } = column;
  const { excluded, count, sum, min, max } = stats;
  const out = (s: string): SummaryResult => (excluded > 0 ? { text: s, excluded } : { text: s });
  const auto = table.autoDecimals(column);
  // 指数の形の列は、列の仮数の桁数にそろえる（平均・中央値も）
  const exponent = table.autoExponent(column);
  switch (kind) {
    case "sum":
      return out(formatValue(meta, sum, auto, exponent));
    case "average": {
      if (count === 0) return out("");
      const average = sum / count;
      if (exponent) return out(formatValue(meta, average, auto, true));
      const digits = Math.max(auto ?? 0, Math.min(AVERAGE_DECIMALS, fractionDigits(shownNumber(meta, average))));
      return out(formatValue(meta, average, digits));
    }
    case "median": {
      if (count === 0 || !stats.collected) return out("");
      const median = medianOf(stats.collected);
      // 日付は日、日時はミリ秒の単位にする（真ん中の2つのあいだが半端になるときは、前に寄せる）
      if (meta.type === "date" || meta.type === "datetime") return out(formatValue(meta, Math.floor(median), auto));
      if (exponent) return out(formatValue(meta, median, auto, true));
      const digits = Math.max(auto ?? 0, Math.min(AVERAGE_DECIMALS, fractionDigits(shownNumber(meta, median))));
      return out(formatValue(meta, median, digits));
    }
    case "min":
      return out(count === 0 ? "" : formatValue(meta, min, auto, exponent));
    case "max":
      return out(count === 0 ? "" : formatValue(meta, max, auto, exponent));
    case "count":
      return out(countText(count));
    case "empty":
      return out(countText(stats.empty));
    case "distinct":
      return out(countText(stats.distinct));
    case "true":
      return out(countText(stats.trues));
    case "false":
      return out(countText(count - stats.trues));
  }
}

/**
 * 中央値（values は並べ替えてよい）。偶数個なら真ん中の2つの平均（Excel の MEDIAN と同じ）。
 * まずは並べ替えて求める（100万行で数十ミリ秒。足りなければ、真ん中だけを探す方法に替える）
 */
export function medianOf(values: Float64Array): number {
  values.sort();
  const n = values.length;
  const mid = n >> 1;
  return n % 2 === 1 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
}
