// テーブルをまるごとクリップボードに入れる形と、そこから戻す処理。
// クリップボードには2つの形で入れる：
//  - タブ区切りのテキスト（text/plain）：Excel・テキストエディタに貼ったときに使われる。1行目は列名、値は編集用の文字
//    （数値は桁区切りなし、日付は 2026-12-07、真偽値は TRUE / FALSE、選択肢は名前）
//  - HTML（text/html）：同じ中身の表。<table> の data-frogel に、テーブル1つ分の専用ファイル（.frogel）を base64 で埋める。
//    Frogel に貼るときはこれを使い、型・書式・選択肢・値をそのまま戻す（読むときの確かめも .frogel と同じ）。
//    アプリ専用の形式（web custom formats）は Chrome でしか渡せないが、HTML ならどのブラウザでも渡せる

import { toTsv } from "../../shared/tsv";
import { Table } from "../store/table";
import { defaultContext, editText } from "../types/values";
import type { BookConstant } from "../store/constant";
import { formulasOf, referencedConstants } from "../formula/parse";
import { Workbook } from "../workbook";
import { FileFormatError, readFrogelInto, writeFrogel } from "./frogel";
import { msg } from "../../shared/i18n";

const ATTRIBUTE = "data-frogel";

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** テーブルの全部の行（絞り込みで隠れた行も）を、表示順にクリップボードの2つの形にする */
export async function tableToClipboard(table: Table, constants: readonly BookConstant[] = []): Promise<{ text: string; html: string }> {
  const names = table.columns.map((c) => c.meta.name);
  const rows: string[][] = [names];
  const html: string[] = [];
  html.push(`<tr>${names.map((n) => `<th>${escapeHtml(n)}</th>`).join("")}</tr>`);
  for (let r = 0; r < table.rowCount; r++) {
    const slot = table.slot(r);
    const line = table.columns.map(({ meta, data }) => (data.isNull(slot) ? "" : editText(meta, data.get(slot))));
    rows.push(line);
    html.push(`<tr>${line.map((v) => `<td>${escapeHtml(v)}</td>`).join("")}</tr>`);
  }
  // 計算列で使っている定数も一緒に持っていく（貼り付け先のブックになければ足す）
  const used = new Set(table.columns.flatMap((c) => formulasOf(c.meta).flatMap((f) => referencedConstants(f.source))));
  const file = await writeFrogel({ tables: [table], constants: constants.filter((c) => used.has(c.meta.name)) });
  const payload = toBase64(new Uint8Array(await file.arrayBuffer()));
  return {
    text: toTsv(rows),
    html: `<meta charset="utf-8"><table ${ATTRIBUTE}="${payload}">${html.join("")}</table>`,
  };
}

/**
 * クリップボードの HTML に Frogel のテーブルが入っていれば、それを読んで返す（id は仮のもの）。入っていなければ null。
 * 壊れていれば FileFormatError
 */
export async function tableFromClipboardHtml(html: string): Promise<{ table: Table; constants: BookConstant[] } | null> {
  const match = new RegExp(`${ATTRIBUTE}="([A-Za-z0-9+/=]+)"`).exec(html);
  if (!match) return null;
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = fromBase64(match[1]!);
  } catch {
    throw new FileFormatError(msg.io.clipboardBroken);
  }
  const holder = new Workbook(defaultContext);
  await readFrogelInto(holder, new Blob([bytes]));
  const table = holder.tables[0];
  if (!table || holder.tables.length !== 1) throw new FileFormatError(msg.io.clipboardInvalid);
  return { table, constants: holder.constants };
}
