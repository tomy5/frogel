import type { Table } from "../store/table";
import { CsvTableBuilder, RestartAsText } from "./csvTableBuilder";
import { CsvSyntaxError, CsvTokenizer } from "./csvTokenizer";

/** 画面に出せる日本語のメッセージを持つ、読み込みのエラー */
export class CsvLoadError extends Error {}

export type CsvEncoding = "utf-8" | "utf-16le" | "utf-16be" | "shift_jis";

export type LoadProgress = (loaded: number, total: number) => void;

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

async function parseOnce(
  blob: Blob,
  forcedText: ReadonlySet<number>,
  onProgress: LoadProgress | undefined,
  id: string,
  name: string,
): Promise<Table> {
  const builder = new CsvTableBuilder(forcedText);
  const tokenizer = new CsvTokenizer(builder);
  const reader = blob.stream().getReader();
  let decoder: TextDecoder | undefined;
  let loaded = 0;
  let lastReport = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!decoder) decoder = new TextDecoder(detectEncoding(value), { fatal: true });
      tokenizer.push(decoder.decode(value, { stream: true }));
      loaded += value.byteLength;
      const now = performance.now();
      if (onProgress && now - lastReport >= PROGRESS_INTERVAL_MS) {
        lastReport = now;
        onProgress(loaded, blob.size);
      }
    }
    if (decoder) tokenizer.push(decoder.decode());
    tokenizer.end();
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }
  onProgress?.(blob.size, blob.size);
  return builder.finish(id, name);
}

/** CSV を読み込んで列ストアのテーブルを作る */
export async function loadCsv(
  blob: Blob,
  options: { id: string; name: string; onProgress?: LoadProgress },
): Promise<Table> {
  const forcedText = new Set<number>();
  for (;;) {
    try {
      return await parseOnce(blob, forcedText, options.onProgress, options.id, options.name);
    } catch (error) {
      if (error instanceof RestartAsText) {
        forcedText.add(error.column);
        continue;
      }
      throw toLoadError(error);
    }
  }
}

function toLoadError(error: unknown): Error {
  if (error instanceof CsvSyntaxError) {
    if (error.record === 0) return new CsvLoadError(error.message);
    return new CsvLoadError(`${error.record.toLocaleString("ja-JP")}行目：${error.message}`);
  }
  if (error instanceof TypeError && /decode|encod/i.test(error.message)) {
    return new CsvLoadError("文字コードを判別できませんでした（UTF-8 と Shift_JIS に対応しています）");
  }
  return error instanceof Error ? error : new Error(String(error));
}

/** ファイル名から拡張子を除いて、テーブル名にする */
export function tableNameFromFile(fileName: string): string {
  const name = fileName.replace(/\.(csv|tsv|txt)$/i, "").trim();
  return name === "" ? "無題" : name;
}
