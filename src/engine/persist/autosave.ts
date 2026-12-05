// 自動保存：変更のたびに予約し、最後の変更から一定時間たったら保存する。
// 保存中に変更があれば、終わってからもう一度保存する。

import type { SaveStatus } from "../../shared/protocol";
import type { Workbook } from "../workbook";
import { takeSaveBatch, type KeyValueStore } from "./snapshot";

export const AUTOSAVE_DELAY_MS = 1000;

export type StatusListener = (status: SaveStatus, message?: string) => void;

export class AutoSaver {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private again = false;

  constructor(
    private readonly wb: Workbook,
    private readonly store: KeyValueStore,
    private readonly onStatus: StatusListener,
    private readonly delayMs = AUTOSAVE_DELAY_MS,
  ) {}

  /** 変更があったときに呼ぶ */
  schedule(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.onStatus("saving");
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.delayMs);
  }

  /** 予約を待たずに今すぐ保存する（保存中なら、その終わりを待ってもう一度） */
  async flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.saveLoop();
    try {
      await this.running;
    } finally {
      this.running = null;
    }
  }

  private async saveLoop(): Promise<void> {
    do {
      this.again = false;
      const batch = takeSaveBatch(this.wb);
      if (!batch) break;
      try {
        await this.store.write(batch.deletes, batch.puts);
      } catch (e) {
        batch.restoreDirty();
        this.onStatus("error", saveErrorMessage(e));
        return;
      }
    } while (this.again);
    if (this.timer === null) this.onStatus("saved");
  }
}

export function saveErrorMessage(e: unknown): string {
  const name = e instanceof DOMException ? e.name : "";
  if (name === "QuotaExceededError") {
    return "保存できませんでした：ブラウザの保存領域が足りません。使っていないテーブルを削除してください";
  }
  return `保存できませんでした：${e instanceof Error ? e.message : String(e)}`;
}
