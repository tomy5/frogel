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

/**
 * 読むときの1かたまりの大きさ。文字コードと区切り文字は、最初のかたまり（ファイルの先頭 64KB。短いファイルは全体）だけを見て決める。
 * 見出しの行がこれより長いときは、入っている分だけで区切り文字を決める
 */
export const READ_BLOCK_BYTES = 65_536;

/**
 * ファイルを先頭から READ_BLOCK_BYTES ずつに区切り直して渡す（最後だけ短い）。stream() がどこで分けて渡してくるかは
 * ブラウザしだいなので、そのまま読むと、同じファイルでも分かれ方で文字コードや区切り文字の判定が変わりうるため。
 * ためるのは1かたまり分だけ。渡した配列は次のかたまりで使い回すので、受け取った側は覚えておかない
 */
async function* readBlocks(blob: Blob): AsyncGenerator<Uint8Array> {
  const reader = blob.stream().getReader();
  const block = new Uint8Array(READ_BLOCK_BYTES);
  let filled = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      let at = 0;
      while (at < value.length) {
        // たまっているものがなく、1かたまり分そろっていれば、写さずに渡す
        if (filled === 0 && value.length - at >= READ_BLOCK_BYTES) {
          yield value.subarray(at, at + READ_BLOCK_BYTES);
          at += READ_BLOCK_BYTES;
          continue;
        }
        const n = Math.min(READ_BLOCK_BYTES - filled, value.length - at);
        block.set(value.subarray(at, at + n), filled);
        filled += n;
        at += n;
        if (filled === READ_BLOCK_BYTES) {
          filled = 0;
          yield block;
        }
      }
    }
    if (filled > 0) yield block.subarray(0, filled);
  } finally {
    // 途中でやめたとき（最後まで読んでいれば何も起きない）
    await reader.cancel().catch(() => {});
  }
}

/**
 * BOM がなく UTF-8 として読み始めたファイルが、ASCII だけの部分のあとで UTF-8 として読めなくなった（先頭が英数字だけの Shift_JIS）。
 * 呼ぶ側が、作り直した sink で先頭から Shift_JIS として読み直す
 */
class RetryAsShiftJis extends Error {}

/**
 * UTF-8 として読めなくなったときに、本当は Shift_JIS だったのか、壊れた UTF-8 なのかを見分ける。
 * ファイルの中で最初の ASCII でないバイトから4バイト（UTF-8 の1文字の最大）が、UTF-8 として正しければ壊れた UTF-8、
 * 正しくなければ Shift_JIS とみなす。かたまりの境目で分かれた文字も、続きのバイトを次のかたまりから足して見る
 */
class FirstNonAscii {
  private readonly bytes: number[] = [];

  /** textLength：このかたまりを読んだ文字の数（読めなかったら -1） */
  add(block: Uint8Array, textLength: number): void {
    if (this.bytes.length >= 4) return;
    let i = 0;
    if (this.bytes.length === 0) {
      // UTF-8 では、ASCII でないバイトは2〜4バイトで1文字（UTF-16 で1〜2単位）になり、途中で切れた文字はまだ出てこないので、
      // 文字の数とバイトの数が同じなら ASCII だけ。バイトを1つずつ見ないので、大きなファイルでも遅くならない
      if (textLength === block.length) return;
      while (i < block.length && block[i]! < 0x80) i++;
    }
    while (i < block.length && this.bytes.length < 4) this.bytes.push(block[i++]!);
  }

  isUtf8(): boolean {
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(this.bytes), { stream: true });
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * sink を作って読み、先頭が ASCII だけの Shift_JIS と分かったら、新しい sink で先頭から Shift_JIS として読み直す。
 * 読み直すときは、途中まで読んだ行や列を持ち越さない（進み具合も初めからになる）
 */
async function readCsvWithRetry<S extends CsvSink>(
  blob: Blob,
  makeSink: () => S,
  options: { onProgress?: LoadProgress | undefined; shouldStop?: (sink: S) => boolean; delimiter?: DelimiterChoice | undefined },
): Promise<{ sink: S; encoding: CsvEncoding | null }> {
  let sink = makeSink();
  const shouldStop = options.shouldStop;
  try {
    const encoding = await readCsv(blob, sink, { ...options, shouldStop: shouldStop && (() => shouldStop(sink)) });
    return { sink, encoding };
  } catch (error) {
    if (!(error instanceof RetryAsShiftJis)) throw error;
    sink = makeSink();
    const encoding = await readCsv(blob, sink, { ...options, shouldStop: shouldStop && (() => shouldStop(sink)), encoding: "shift_jis" });
    return { sink, encoding };
  }
}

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
  options: { onProgress?: LoadProgress | undefined; shouldStop?: (() => boolean) | undefined; delimiter?: DelimiterChoice | undefined; encoding?: CsvEncoding },
): Promise<CsvEncoding | null> {
  const choice = options.delimiter ?? ",";
  let tokenizer: CsvTokenizer | null = choice === "auto" ? null : new CsvTokenizer(sink, choice);
  let encoding: CsvEncoding | null = null;
  let decoder: TextDecoder | undefined;
  let loaded = 0;
  let lastReport = 0;
  let stopped = false;
  // BOM なしで UTF-8 と決めたファイルだけ、途中で読めなくなったら Shift_JIS で読み直すかを見る
  let firstNonAscii: FirstNonAscii | null = null;
  try {
    for await (const block of readBlocks(blob)) {
      if (!decoder) {
        encoding = options.encoding ?? detectEncoding(block);
        decoder = new TextDecoder(encoding, { fatal: true });
        const bom = block[0] === 0xef && block[1] === 0xbb && block[2] === 0xbf;
        if (options.encoding === undefined && encoding === "utf-8" && !bom) firstNonAscii = new FirstNonAscii();
      }
      let text: string;
      try {
        text = decoder.decode(block, { stream: true });
      } catch (error) {
        firstNonAscii?.add(block, -1);
        if (firstNonAscii && !firstNonAscii.isUtf8()) throw new RetryAsShiftJis();
        throw error;
      }
      firstNonAscii?.add(block, text.length);
      tokenizer ??= new CsvTokenizer(sink, detectDelimiter(text));
      tokenizer.push(text);
      loaded += block.byteLength;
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
      // 最後の文字が途中で切れていれば、ここでエラーになる（Shift_JIS としては読み直さない。切れた UTF-8 を別の文字として読まないため）
      if (decoder) tokenizer.push(decoder.decode());
      tokenizer.end();
    }
  } catch (error) {
    if (error instanceof RetryAsShiftJis) throw error;
    throw toLoadError(error);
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
  const { sink, encoding } = await readCsvWithRetry(blob, () => new CsvPreviewSink(PREVIEW_ROWS), { shouldStop: (s) => s.done, delimiter });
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
  const { sink } = await readCsvWithRetry(blob, () => new CsvImportSink(specs, options.ctx, options.truncateLongText), {
    onProgress: options.onProgress,
    delimiter: options.delimiter,
  });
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
