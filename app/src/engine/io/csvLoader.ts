import type { ImportColumnSpec, ImportFailure, PreviewColumn } from "../../shared/protocol";
import type { Table } from "../store/table";
import { inferType } from "../types/infer";
import type { ParseContext } from "../types/values";
import { CsvImportSink, CsvPreviewSink, type ImportRounded } from "./csvSinks";
import { CsvSyntaxError, CsvTokenizer, type CsvSink, type Delimiter } from "./csvTokenizer";
import { msg } from "../../shared/i18n";

/** 画面に出せる日本語のメッセージを持つエラー */
export class CsvLoadError extends Error {}

export type CsvEncoding = "utf-8" | "utf-16le" | "utf-16be" | "shift_jis";

export type LoadProgress = (loaded: number, total: number) => void;

/** 型の推定に使う行数 */
export const PREVIEW_ROWS = 1000;
const SAMPLES_PER_COLUMN = 3;

/** 先頭のバイト列から文字コードを決める。BOM がなく UTF-8 として正しくなければ Shift_JIS とみなす */
export function detectEncoding(head: Uint8Array): CsvEncoding {
  if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) return "utf-8";
  if (head[0] === 0xff && head[1] === 0xfe) return "utf-16le";
  if (head[0] === 0xfe && head[1] === 0xff) return "utf-16be";
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(head, { stream: true });
    return "utf-8";
  } catch {
    return "shift_jis";
  }
}

const PROGRESS_INTERVAL_MS = 100;

/** 区切り文字の指定。"auto" なら1行目にタブとカンマのどちらが多いかで決める（拡張子が .txt のときなど） */
export type DelimiterChoice = Delimiter | "auto";

/** ファイル名から区切り文字を決める。.tsv はタブ、.csv はカンマ、それ以外は中身から */
export function delimiterFromFileName(fileName: string): DelimiterChoice {
  if (/\.tsv$/i.test(fileName)) return "\t";
  if (/\.csv$/i.test(fileName)) return ",";
  return "auto";
}

/** 1行目（引用符の中は数えない）にタブがカンマより多ければタブ区切りとみなす */
export function detectDelimiter(text: string): Delimiter {
  let tabs = 0;
  let commas = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x22) quoted = !quoted;
    else if (quoted) continue;
    else if (c === 0x0a || c === 0x0d) break;
    else if (c === 0x09) tabs++;
    else if (c === 0x2c) commas++;
  }
  return tabs > commas ? "\t" : ",";
}

/** ファイルを少しずつ読み、文字コードを直して sink に渡す。shouldStop が true になったら途中でやめる */
async function readCsv(
  blob: Blob,
  sink: CsvSink,
  options: { onProgress?: LoadProgress | undefined; shouldStop?: () => boolean; delimiter?: DelimiterChoice | undefined },
): Promise<CsvEncoding | null> {
  const choice = options.delimiter ?? ",";
  let tokenizer: CsvTokenizer | null = choice === "auto" ? null : new CsvTokenizer(sink, choice);
  const reader = blob.stream().getReader();
  let encoding: CsvEncoding | null = null;
  let decoder: TextDecoder | undefined;
  let loaded = 0;
  let lastReport = 0;
  let stopped = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!decoder) {
        encoding = detectEncoding(value);
        decoder = new TextDecoder(encoding, { fatal: true });
      }
      const text = decoder.decode(value, { stream: true });
      tokenizer ??= new CsvTokenizer(sink, detectDelimiter(text));
      tokenizer.push(text);
      loaded += value.byteLength;
      const now = performance.now();
      if (options.onProgress && now - lastReport >= PROGRESS_INTERVAL_MS) {
        lastReport = now;
        options.onProgress(loaded, blob.size);
      }
      if (options.shouldStop?.()) {
        stopped = true;
        break;
      }
    }
    if (!stopped) {
      tokenizer ??= new CsvTokenizer(sink, ",");
      if (decoder) tokenizer.push(decoder.decode());
      tokenizer.end();
    }
  } catch (error) {
    throw toLoadError(error);
  } finally {
    if (stopped) await reader.cancel().catch(() => {});
  }
  options.onProgress?.(blob.size, blob.size);
  return encoding;
}

const ENCODING_LABELS: Record<CsvEncoding, string> = {
  "utf-8": "UTF-8",
  "utf-16le": "UTF-16",
  "utf-16be": "UTF-16",
  shift_jis: "Shift_JIS",
};

/** 先頭の行から、列名と型の候補を求める（読み込む前の確認の画面用） */
export async function previewCsv(
  blob: Blob,
  ctx: ParseContext,
  delimiter: DelimiterChoice = ",",
): Promise<{ encoding: string; rowsScanned: number; columns: PreviewColumn[] }> {
  const sink = new CsvPreviewSink(PREVIEW_ROWS);
  const encoding = await readCsv(blob, sink, { shouldStop: () => sink.done, delimiter });
  if (!sink.hasHeader) throw new CsvLoadError(msg.io.csvEmpty);
  return {
    encoding: encoding ? ENCODING_LABELS[encoding] : "UTF-8",
    rowsScanned: sink.rows,
    columns: sink.header.map((name, i) => {
      const values = sink.values[i]!;
      const inferred = inferType(values, ctx);
      return { name, ...inferred, samples: values.slice(0, SAMPLES_PER_COLUMN).map((v) => v.trim()) };
    }),
  };
}

/** 決めた型で全体を読み込む。型に合わなかった値は空値にし、件数と例を返す */
export async function importCsv(
  blob: Blob,
  specs: readonly ImportColumnSpec[],
  options: { id: string; name: string; ctx: ParseContext; onProgress?: LoadProgress; delimiter?: DelimiterChoice; truncateLongText?: boolean },
): Promise<{ table: Table; failures: ImportFailure[]; rounded: ImportRounded[]; tooLong: ImportRounded[] }> {
  const sink = new CsvImportSink(specs, options.ctx, options.truncateLongText);
  await readCsv(blob, sink, { onProgress: options.onProgress, delimiter: options.delimiter });
  try {
    return sink.finish(options.id, options.name);
  } catch (error) {
    throw toLoadError(error);
  }
}

function toLoadError(error: unknown): Error {
  if (error instanceof CsvLoadError) return error;
  if (error instanceof CsvSyntaxError) {
    if (error.record === 0) return new CsvLoadError(error.message);
    return new CsvLoadError(msg.io.atRecord(error.record.toLocaleString("ja-JP"), error.message));
  }
  if (error instanceof TypeError && /decode|encod/i.test(error.message)) {
    return new CsvLoadError(msg.io.unknownEncoding);
  }
  return error instanceof Error ? error : new Error(String(error));
}

/** ファイル名から拡張子を除いて、テーブル名にする */
export function tableNameFromFile(fileName: string): string {
  const name = fileName.replace(/\.(csv|tsv|txt)$/i, "").trim();
  return name === "" ? msg.io.untitled : name;
}
