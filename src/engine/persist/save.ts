// 保存：利用者が「保存」を押したときに、前の保存から変わったところだけを書く（自動では保存しない）。

import type { Workbook } from "../workbook";
import { takeSaveBatch, type KeyValueStore } from "./snapshot";

export type SaveResult = { ok: true } | { ok: false; message: string };

/** 変わったところを保存先に書く。失敗したら、次の保存で書き直せるよう変更の印を戻す */
export async function saveWorkbook(wb: Workbook, store: KeyValueStore): Promise<SaveResult> {
  const batch = takeSaveBatch(wb);
  if (!batch) return { ok: true };
  try {
    await store.write(batch.deletes, batch.puts);
    return { ok: true };
  } catch (e) {
    batch.restoreDirty();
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
