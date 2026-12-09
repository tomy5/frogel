import type { SummaryResult } from "../../shared/protocol";
import { summaryKindsFor, type ColumnMeta, type SummaryKind } from "../../shared/schema";
import type { TextColumn, TypedColumn } from "../store/column";
import type { Table, TableColumn } from "../store/table";
import { formatValue, fractionDigits, shownNumber } from "../types/values";

// 集計行：列ごとに、見えている行（絞り込み中は条件に合う行だけ）を1つの値にまとめる。
// 表の下の空の行は数えない（値の入っている最後の行まで）。計算列の計算できない行は除き、除いた数を返す

/** 平均の小数の桁数（「自動」の列）。列の値の桁数がこれより長ければ、そちらに合わせる */
const AVERAGE_DECIMALS = 2;

type Cached = { key: string; result: SummaryResult };
const cache = new WeakMap<TableColumn, Cached>();

/** 件数の表示（行番号と同じく3桁ごとに区切る） */
const countText = (n: number) => n.toLocaleString("ja-JP");

/** 列の集計。集計を選んでいないか、型で選べない集計なら null */
export function columnSummary(table: Table, column: TableColumn, rows: number): SummaryResult | null {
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
  switch (kind) {
    case "sum":
      return out(formatValue(meta, sum, auto));
    case "average": {
      if (count === 0) return out("");
      const average = sum / count;
      const digits = Math.max(auto ?? 0, Math.min(AVERAGE_DECIMALS, fractionDigits(shownNumber(meta, average))));
      return out(formatValue(meta, average, digits));
    }
    case "median": {
      if (count === 0 || !stats.collected) return out("");
      const median = medianOf(stats.collected);
      // 日付は日、日時は秒の単位にする（真ん中の2つのあいだが半端になるときは、前に寄せる）
      if (meta.type === "date" || meta.type === "datetime") return out(formatValue(meta, Math.floor(median), auto));
      const digits = Math.max(auto ?? 0, Math.min(AVERAGE_DECIMALS, fractionDigits(shownNumber(meta, median))));
      return out(formatValue(meta, median, digits));
    }
    case "min":
      return out(count === 0 ? "" : formatValue(meta, min, auto));
    case "max":
      return out(count === 0 ? "" : formatValue(meta, max, auto));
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
