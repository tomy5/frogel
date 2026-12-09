// テーブルの検索と、置換の値づくり。
//
// 止まらないための作り：
// - 少しずつ（BLOCK_ROWS 行 × 1 列ずつ）照らし合わせ、時間がたったらほかのメッセージに順番を譲る
// - 照らし合わせそのものは MatchRunner に任せる。正規表現は検索用の Worker が受け持ち、時間がかかりすぎたら Worker ごと止める
// - 探している途中で表が変わったら（値・行の順・列）、やめて "stale" を返す（画面が新しい表で探し直す）
//
// 列ごとの照らし合わせ方：
// - 辞書化したテキストの列・選択肢・真偽値は、違う値の一覧（辞書・選択肢の名前・TRUE / FALSE）を一度だけ照らし合わせ、行には番号で当てはめる
// - ほかの列（数値・通貨・日付・日時・辞書化していないテキスト）は、行ごとに編集用の文字にして照らし合わせる
// 空のセルは探さない。絞り込み中は、見えている行だけを探し・置き換える（行の番号も見えている行の番号）。

import { TextColumn, type TypedColumn } from "../store/column";
import type { Table, TableColumn } from "../store/table";
import { editText } from "../types/values";
import { MAX_FIND_RESULTS } from "../../shared/protocol";
import type { SearchOptions } from "./matcher";
import { msg } from "../../shared/i18n";

/** 照らし合わせの受け持ち。正規表現は別の Worker で行い、時間がかかりすぎたら SearchTimeoutError で止める */
export interface MatchRunner {
  /** 文字ごとに、当たる所があれば 1 */
  test(options: SearchOptions, texts: string[]): Promise<Uint8Array>;
  /** 文字ごとに、置き換えたあとの文字（当たる所がなければ null） */
  replace(options: SearchOptions, replacement: string, texts: string[]): Promise<(string | null)[]>;
}

export class SearchTimeoutError extends Error {
  constructor() {
    super(msg.check.regexTimeout);
  }
}

/** 一度に照らし合わせる行数 */
export const BLOCK_ROWS = 16_384;

/** 探している途中の見張り：やめるか、順番を譲るか */
export type JobControl = {
  /** true ならやめる（新しい検索が来た、表が変わった） */
  shouldStop(): boolean;
  /** ほかのメッセージに順番を譲る */
  pause(): Promise<void>;
  onProgress?(done: number, total: number): void;
};

/** 表の今の状態の印。探している途中で表が変わったかを見分ける */
export function tableStamp(table: Table): () => boolean {
  const orderVersion = table.orderVersion;
  const rowCount = table.rowCount;
  const shownVersion = table.shownVersion;
  const columns = table.columns.map((c) => ({ meta: c.meta, data: c.data, version: c.data.version }));
  return () =>
    table.orderVersion === orderVersion &&
    table.rowCount === rowCount &&
    table.shownVersion === shownVersion &&
    table.columns.length === columns.length &&
    table.columns.every((c, i) => c.meta === columns[i]!.meta && c.data === columns[i]!.data && c.data.version === columns[i]!.version);
}

/** 列の値の扱い方 */
type ColumnSource =
  /** 違う値の一覧があり、行は番号で引く（code が -1 なら空のセル） */
  | { kind: "domain"; values: string[]; code: (slot: number) => number }
  /** 行ごとに編集用の文字にする（null なら空のセル） */
  | { kind: "rows"; text: (slot: number) => string | null };

function sourceOf({ meta, data }: TableColumn): ColumnSource {
  if (data instanceof TextColumn && data.encoding === "dict") {
    const text = data;
    return { kind: "domain", values: [...text.dictionary()], code: (slot) => (text.isNull(slot) ? -1 : text.code(slot)) };
  }
  if (meta.type === "choice") {
    const index = new Map(meta.options.map((o, i) => [o.id, i]));
    const values = (data as TypedColumn).values;
    return {
      kind: "domain",
      values: meta.options.map((o) => o.label),
      code: (slot) => (data.isNull(slot) ? -1 : (index.get(values[slot]!) ?? -1)),
    };
  }
  if (meta.type === "boolean") {
    const values = (data as TypedColumn).values;
    return { kind: "domain", values: ["FALSE", "TRUE"], code: (slot) => (data.isNull(slot) ? -1 : values[slot]!) };
  }
  return { kind: "rows", text: (slot) => (data.isNull(slot) ? null : editText(meta, data.get(slot))) };
}

/** 時間を見て、たまにほかのメッセージに順番を譲る */
function pacer(control: JobControl) {
  let last = performance.now();
  return async (): Promise<boolean> => {
    if (performance.now() - last > 12) {
      await control.pause();
      last = performance.now();
    }
    return control.shouldStop();
  };
}

/** 違う値の一覧を、少しずつ照らし合わせる */
async function testDomain(values: string[], runner: MatchRunner, options: SearchOptions, step: () => Promise<boolean>): Promise<Uint8Array | null> {
  const out = new Uint8Array(values.length);
  for (let i = 0; i < values.length; i += BLOCK_ROWS) {
    const part = values.slice(i, i + BLOCK_ROWS);
    const hits = await runner.test(options, part);
    for (let k = 0; k < part.length; k++) out[i + k] = part[k] === "" ? 0 : hits[k]!;
    if (await step()) return null;
  }
  return out;
}

export type FoundCells = {
  /** 見つけたセルの行（表示順の行番号）と列（左から何列目か）。行の順、同じ行では列の順 */
  rows: Uint32Array;
  cols: Uint32Array;
  /** 見つけたセルの数（上限で止めたときは上限の数） */
  total: number;
  /** 上限に届いて、探すのをやめた */
  capped: boolean;
};

/**
 * テーブル全体を、表示順の上の行から探す。途中でやめたら null。
 * 結果は MAX_FIND_RESULTS 件まで
 */
export async function findInTable(
  table: Table,
  options: SearchOptions,
  runner: MatchRunner,
  control: JobControl,
  limit = MAX_FIND_RESULTS,
): Promise<FoundCells | null> {
  const step = pacer(control);
  const columns = table.columns.map(sourceOf);
  const domainHits: (Uint8Array | null)[] = [];
  for (const source of columns) {
    if (source.kind !== "domain") {
      domainHits.push(null);
      continue;
    }
    const hits = await testDomain(source.values, runner, options, step);
    if (!hits) return null;
    domainHits.push(hits);
  }
  const width = columns.length;
  const rows: number[] = [];
  const cols: number[] = [];
  let capped = false;
  const rowCount = table.viewCount();
  for (let start = 0; start < rowCount && !capped; start += BLOCK_ROWS) {
    const end = Math.min(rowCount, start + BLOCK_ROWS);
    /** このブロックで見つけたセル（行 × 列の数 + 列） */
    const keys: number[] = [];
    for (let c = 0; c < width; c++) {
      const source = columns[c]!;
      if (source.kind === "domain") {
        const hits = domainHits[c]!;
        for (let r = start; r < end; r++) {
          const code = source.code(table.viewSlot(r));
          if (code >= 0 && hits[code] === 1) keys.push(r * width + c);
        }
        continue;
      }
      const texts: string[] = [];
      const at: number[] = [];
      for (let r = start; r < end; r++) {
        const text = source.text(table.viewSlot(r));
        if (text === null || text === "") continue;
        texts.push(text);
        at.push(r);
      }
      if (texts.length === 0) continue;
      const hits = await runner.test(options, texts);
      if (control.shouldStop()) return null;
      for (let k = 0; k < texts.length; k++) if (hits[k] === 1) keys.push(at[k]! * width + c);
      if (await step()) return null;
    }
    keys.sort((a, b) => a - b);
    for (const key of keys) {
      if (rows.length >= limit) {
        capped = true;
        break;
      }
      rows.push(Math.floor(key / width));
      cols.push(key % width);
    }
    control.onProgress?.(end, rowCount);
    if (await step()) return null;
  }
  return { rows: Uint32Array.from(rows), cols: Uint32Array.from(cols), total: rows.length, capped };
}

/** 置換で書き換えるセル（列は左から何列目か、行は表示順の行番号） */
export type Replacement = { col: number; row: number; text: string };

/**
 * テーブル全体で、当たる所を置き換えた文字を作る（表はまだ変えない）。途中でやめたら null。
 * 置き換えても文字が変わらないセルは含めない
 */
export async function replacementsInTable(
  table: Table,
  options: SearchOptions,
  replacement: string,
  runner: MatchRunner,
  control: JobControl,
): Promise<Replacement[] | null> {
  const step = pacer(control);
  const out: Replacement[] = [];
  const rowCount = table.viewCount();
  const total = rowCount * table.columns.length;
  let done = 0;
  for (let c = 0; c < table.columns.length; c++) {
    const source = sourceOf(table.columns[c]!);
    if (source.kind === "domain") {
      // 違う値ごとに一度だけ置き換え、行には番号で当てはめる
      const next: (string | null)[] = [];
      for (let i = 0; i < source.values.length; i += BLOCK_ROWS) {
        const part = source.values.slice(i, i + BLOCK_ROWS);
        const replaced = await runner.replace(options, replacement, part);
        for (let k = 0; k < part.length; k++) next.push(part[k] === "" || replaced[k] === part[k] ? null : replaced[k]!);
        if (await step()) return null;
      }
      for (let r = 0; r < rowCount; r++) {
        const code = source.code(table.viewSlot(r));
        const text = code >= 0 ? next[code] : null;
        if (text !== null && text !== undefined) out.push({ col: c, row: r, text });
      }
      done += rowCount;
      control.onProgress?.(done, total);
      continue;
    }
    for (let start = 0; start < rowCount; start += BLOCK_ROWS) {
      const end = Math.min(rowCount, start + BLOCK_ROWS);
      const texts: string[] = [];
      const at: number[] = [];
      for (let r = start; r < end; r++) {
        const text = source.text(table.viewSlot(r));
        if (text === null || text === "") continue;
        texts.push(text);
        at.push(r);
      }
      if (texts.length > 0) {
        const replaced = await runner.replace(options, replacement, texts);
        if (control.shouldStop()) return null;
        for (let k = 0; k < texts.length; k++) {
          const text = replaced[k];
          if (text !== null && text !== undefined && text !== texts[k]) out.push({ col: c, row: at[k]!, text });
        }
      }
      done += end - start;
      control.onProgress?.(done, total);
      if (await step()) return null;
    }
  }
  return out;
}

/** 1つのセルの編集用の文字（空のセルは null） */
export function cellEditText(table: Table, row: number, col: number): string | null {
  const column = table.columns[col];
  if (!column || row < 0 || row >= table.viewCount()) return null;
  const slot = table.viewSlot(row);
  return column.data.isNull(slot) ? null : editText(column.meta, column.data.get(slot));
}
