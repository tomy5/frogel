// CSV・TSV の書き出し：テーブル1つを、表示順のまま CSV（カンマ区切り）か TSV（タブ区切り）にする。
//
// - 文字コードは UTF-8（BOM 付き。Excel で開いても日本語が化けないように）、改行は CRLF（RFC 4180）
// - 1行目は列名。値は書式を付けない「元の値」で書き、ほかのソフトでそのまま計算・読み込みできるようにする
//     数値・通貨：1200、-12.5（桁区切り・通貨記号なし。指数表記にはしない）
//     日付：2026-12-06 / 日時：2026-12-06 14:30:00 / 真偽値：TRUE・FALSE / 選択肢：選択肢の名前 / 空値：空の項目
// - 区切り文字（, かタブ）・引用符（"）・改行を含む値は "…" で囲み、" は "" にする（TSV も同じ。Excel・Google スプレッドシートで読める）
// - 100万行でも1つの巨大な文字列を作らないよう、行のまとまりごとにバイト列にして Blob にまとめる

import type { ColumnMeta } from "../../shared/schema";
import { TextColumn, type Column } from "../store/column";
import type { Table } from "../store/table";
import { SECONDS_PER_DAY, isoDatetime, ymdFromDays } from "../types/values";
import type { Delimiter } from "./csvTokenizer";

export const CSV_BOM = "﻿";

/** 一度にバイト列にする行数 */
const ROWS_PER_PART = 16_384;

const NEEDS_QUOTE: Record<Delimiter, RegExp> = { ",": /[",\r\n]/, "\t": /["\t\r\n]/ };

/** 必要なら "…" で囲む */
export function quoteCsv(value: string, delimiter: Delimiter = ","): string {
  return NEEDS_QUOTE[delimiter].test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/**
 * 数を、読み込み直せる普通の10進数の形にする（1e21 や 1e-7 のような指数表記にしない）。
 * 桁は String(n) と同じ（元の数に戻せる最短の桁）
 */
export function plainNumber(n: number): string {
  const s = String(n);
  const e = s.indexOf("e");
  if (e < 0) return s;
  const negative = s.startsWith("-");
  const mantissa = s.slice(negative ? 1 : 0, e);
  const exponent = Number(s.slice(e + 1));
  const dot = mantissa.indexOf(".");
  const digits = dot < 0 ? mantissa : mantissa.slice(0, dot) + mantissa.slice(dot + 1);
  // 小数点の位置（digits の先頭から何桁目の後ろか）
  const point = (dot < 0 ? mantissa.length : dot) + exponent;
  let body: string;
  if (point <= 0) body = `0.${"0".repeat(-point)}${digits}`;
  else if (point >= digits.length) body = digits + "0".repeat(point - digits.length);
  else body = `${digits.slice(0, point)}.${digits.slice(point)}`;
  return negative ? `-${body}` : body;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** 列の値を CSV の項目（囲み済み）にする関数を作る。空値は呼ばない */
function cellWriter(meta: ColumnMeta, data: Column, delimiter: Delimiter): (slot: number) => string {
  const quote = (value: string) => quoteCsv(value, delimiter);
  switch (meta.type) {
    case "number":
    case "currency":
      return (slot) => plainNumber(data.get(slot) as number);
    case "date": {
      // 日付は同じ値が多いので、作った文字列を使い回す
      const cache = new Map<number, string>();
      return (slot) => {
        const days = data.get(slot) as number;
        let s = cache.get(days);
        if (s === undefined) {
          const [y, m, d] = ymdFromDays(days);
          s = `${y}-${pad2(m)}-${pad2(d)}`;
          cache.set(days, s);
        }
        return s;
      };
    }
    case "datetime": {
      // 日付の部分は同じ日が多いので使い回し、時刻の部分だけ毎回作る
      const days = new Map<number, string>();
      return (slot) => {
        const seconds = data.get(slot) as number;
        const day = Math.floor(seconds / SECONDS_PER_DAY);
        let prefix = days.get(day);
        if (prefix === undefined) {
          prefix = isoDatetime(day * SECONDS_PER_DAY).slice(0, 11);
          days.set(day, prefix);
        }
        const rest = seconds - day * SECONDS_PER_DAY;
        const h = Math.floor(rest / 3600);
        const m = Math.floor((rest % 3600) / 60);
        return `${prefix}${pad2(h)}:${pad2(m)}:${pad2(rest % 60)}`;
      };
    }
    case "boolean":
      return (slot) => (data.get(slot) === 1 ? "TRUE" : "FALSE");
    case "choice": {
      const labels = new Map(meta.options.map((o) => [o.id, quote(o.label)]));
      return (slot) => labels.get(data.get(slot) as number) ?? "";
    }
    case "text": {
      const text = data as TextColumn;
      if (text.encoding === "dict") {
        // 辞書化した列は、辞書の値ごとに一度だけ囲む
        const dict = text.dictionary();
        const quoted = new Array<string | undefined>(dict.length);
        return (slot) => {
          const code = text.code(slot);
          return (quoted[code] ??= quote(dict[code]!));
        };
      }
      return (slot) => quote(text.get(slot));
    }
  }
}

export type CsvProgress = (done: number, total: number) => void;

/** テーブルを CSV（delimiter が "\t" なら TSV。UTF-8・BOM 付き・CRLF）にする。進み具合は行数で知らせる */
export async function writeCsv(table: Table, onProgress?: CsvProgress, delimiter: Delimiter = ","): Promise<Blob> {
  const encoder = new TextEncoder();
  const columns = table.columns;
  const writers = columns.map((c) => cellWriter(c.meta, c.data, delimiter));
  const datas = columns.map((c) => c.data);
  const parts: Uint8Array[] = [encoder.encode(`${CSV_BOM}${columns.map((c) => quoteCsv(c.meta.name, delimiter)).join(delimiter)}\r\n`)];
  const total = table.rowCount;
  const lastCol = columns.length - 1;
  for (let start = 0; start < total; start += ROWS_PER_PART) {
    const end = Math.min(total, start + ROWS_PER_PART);
    let chunk = "";
    for (let r = start; r < end; r++) {
      const slot = table.order[r]!;
      for (let c = 0; c <= lastCol; c++) {
        if (!datas[c]!.isNull(slot)) chunk += writers[c]!(slot);
        chunk += c === lastCol ? "\r\n" : delimiter;
      }
    }
    parts.push(encoder.encode(chunk));
    onProgress?.(end, total);
    // 進み具合を画面へ送れるよう、ときどき処理を譲る
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return new Blob(parts as BlobPart[], { type: delimiter === "," ? "text/csv;charset=utf-8" : "text/tab-separated-values;charset=utf-8" });
}
