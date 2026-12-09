import type { SummaryResult } from "../../shared/protocol";
import { summaryKindsFor, type ColumnMeta, type SummaryKind } from "../../shared/schema";
import type { TextColumn, TypedColumn } from "../store/column";
import type { Table, TableColumn } from "../store/table";
import { formatValue, fractionDigits } from "../types/values";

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

function compute(table: Table, column: TableColumn, kind: SummaryKind, rows: number): SummaryResult {
  const { meta, data, errors } = column;
  let excluded = 0;
  let empty = 0;
  let count = 0;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  let trues = 0;
  const distinct = new Set<string | number>();
  const numeric = meta.type !== "text";
  const values = numeric ? (data as TypedColumn).values : null;
  const text = numeric ? null : (data as TextColumn);
  // 中央値は値を集めて並べる（集計行で中央値を選んだ列だけ）
  const collected = kind === "median" ? new Float64Array(rows) : null;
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
    if (kind === "distinct") distinct.add(text ? text.get(slot) : values![slot]!);
    else if (values) {
      const v = values[slot]!;
      if (collected) collected[count - 1] = v;
      sum += v;
      if (v < min) min = v;
      if (v > max) max = v;
      if (v === 1) trues++;
    }
  }
  const out = (s: string): SummaryResult => (excluded > 0 ? { text: s, excluded } : { text: s });
  const auto = table.autoDecimals(column);
  switch (kind) {
    case "sum":
      return out(formatValue(meta, sum, auto));
    case "average": {
      if (count === 0) return out("");
      const average = sum / count;
      const digits = Math.max(auto ?? 0, Math.min(AVERAGE_DECIMALS, fractionDigits(average)));
      return out(formatValue(meta, average, digits));
    }
    case "median": {
      if (count === 0) return out("");
      const median = medianOf(collected!.subarray(0, count));
      // 日付は日、日時は秒の単位にする（真ん中の2つのあいだが半端になるときは、前に寄せる）
      if (meta.type === "date" || meta.type === "datetime") return out(formatValue(meta, Math.floor(median), auto));
      const digits = Math.max(auto ?? 0, Math.min(AVERAGE_DECIMALS, fractionDigits(median)));
      return out(formatValue(meta, median, digits));
    }
    case "min":
      return out(count === 0 ? "" : formatValue(meta, min, auto));
    case "max":
      return out(count === 0 ? "" : formatValue(meta, max, auto));
    case "count":
      return out(countText(count));
    case "empty":
      return out(countText(empty));
    case "distinct":
      return out(countText(distinct.size));
    case "true":
      return out(countText(trues));
    case "false":
      return out(countText(count - trues));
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
