import type { EngineEvent, EngineMessage, EngineRequestBody, EngineResult, EngineResultMap, FindFirst } from "../shared/protocol";
import { msg } from "../shared/i18n";

export type Progress = (loaded: number, total: number) => void;

type Pending = {
  resolve: (value: EngineResult) => void;
  reject: (reason: Error) => void;
  onProgress: Progress | undefined;
  onPartial: ((data: FindFirst) => void) | undefined;
};

// 計算エンジン（Web Worker）を起動し、リクエストを Promise で扱えるようにする
export class EngineClient {
  private readonly worker: Worker;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private readonly eventListeners = new Set<(event: EngineEvent) => void>();

  constructor() {
    this.worker = new Worker(new URL("../engine/worker.ts", import.meta.url), {
      type: "module",
    });
    this.worker.addEventListener("message", (event: MessageEvent<EngineMessage>) => {
      const message = event.data;
      if (message.kind === "event") {
        for (const listener of this.eventListeners) listener(message.event);
        return;
      }
      const entry = this.pending.get(message.id);
      if (!entry) return;
      switch (message.kind) {
        case "progress":
          entry.onProgress?.(message.loaded, message.total);
          return;
        case "partial":
          entry.onPartial?.(message.data);
          return;
        case "result":
          this.pending.delete(message.id);
          entry.resolve(message.result);
          return;
        case "error":
          this.pending.delete(message.id);
          entry.reject(new Error(message.error));
          return;
      }
    });
    this.worker.addEventListener("error", () => {
      const error = new Error(msg.shell.engineFailed);
      for (const entry of this.pending.values()) entry.reject(error);
      this.pending.clear();
    });
  }

  /** onPartial：結果より先に届く途中の結果（検索の最初の1件） */
  request<T extends EngineRequestBody>(body: T, onProgress?: Progress, onPartial?: (data: FindFirst) => void): Promise<EngineResultMap[T["type"]]> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as Pending["resolve"], reject, onProgress, onPartial });
      this.worker.postMessage({ ...body, id });
    });
  }

  /** Worker からの知らせ（保存の状態など）を受け取る */
  onEvent(listener: (event: EngineEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  terminate(): void {
    this.worker.terminate();
    const error = new Error(msg.shell.engineTerminated);
    for (const entry of this.pending.values()) entry.reject(error);
    this.pending.clear();
  }
}
