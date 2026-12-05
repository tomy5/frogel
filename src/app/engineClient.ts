import type { EngineMessage, EngineRequestBody, EngineResult, EngineResultMap } from "../shared/protocol";

export type Progress = (loaded: number, total: number) => void;

type Pending = {
  resolve: (value: EngineResult) => void;
  reject: (reason: Error) => void;
  onProgress: Progress | undefined;
};

// 計算エンジン（Web Worker）を起動し、リクエストを Promise で扱えるようにする
export class EngineClient {
  private readonly worker: Worker;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;

  constructor() {
    this.worker = new Worker(new URL("../engine/worker.ts", import.meta.url), {
      type: "module",
    });
    this.worker.addEventListener("message", (event: MessageEvent<EngineMessage>) => {
      const message = event.data;
      const entry = this.pending.get(message.id);
      if (!entry) return;
      switch (message.kind) {
        case "progress":
          entry.onProgress?.(message.loaded, message.total);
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
      const error = new Error("計算エンジンの起動に失敗しました");
      for (const entry of this.pending.values()) entry.reject(error);
      this.pending.clear();
    });
  }

  request<T extends EngineRequestBody>(body: T, onProgress?: Progress): Promise<EngineResultMap[T["type"]]> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as Pending["resolve"], reject, onProgress });
      this.worker.postMessage({ ...body, id });
    });
  }

  terminate(): void {
    this.worker.terminate();
    const error = new Error("計算エンジンを終了しました");
    for (const entry of this.pending.values()) entry.reject(error);
    this.pending.clear();
  }
}
