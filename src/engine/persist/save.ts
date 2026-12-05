// 保存：利用者が「保存」を押したときに、前の保存から変わったところだけを書く（自動では保存しない）。

import type { Workbook } from "../workbook";
import { takeSaveBatch, type KeyValueStore, type StoredValue } from "./snapshot";

export type SaveResult = { ok: true } | { ok: false; message: string };

export type SaveOptions = {
  /** ブックのキーの頭（books.ts） */
  prefix?: string;
  /** 同じトランザクションで一緒に書くもの（ブックの一覧など。キーの頭は付けない） */
  extraPuts?: readonly (readonly [string, StoredValue])[];
};

/**
 * 変わったところを保存先に書く。ブックの一覧などもまとめて1つのトランザクションで書く。
 * 失敗したら、次の保存で書き直せるよう変更の印を戻す
 */
export async function saveWorkbook(wb: Workbook, store: KeyValueStore, options: SaveOptions = {}): Promise<SaveResult> {
  const prefix = options.prefix ?? "";
  const extra = options.extraPuts ?? [];
  const batch = takeSaveBatch(wb);
  if (!batch && extra.length === 0) return { ok: true };
  try {
    await store.write(
      (batch?.deletes ?? []).map((k) => prefix + k),
      [...(batch?.puts ?? []).map(([k, v]) => [prefix + k, v] as const), ...extra],
    );
    return { ok: true };
  } catch (e) {
    batch?.restoreDirty();
    return { ok: false, message: saveErrorMessage(e) };
  }
}

export function saveErrorMessage(e: unknown): string {
  const name = e instanceof DOMException ? e.name : "";
  if (name === "QuotaExceededError") {
    return "保存できませんでした：ブラウザの保存領域が足りません。使っていないテーブルを削除してください";
  }
  return `保存できませんでした：${e instanceof Error ? e.message : String(e)}`;
}
