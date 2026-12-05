import type {
  EngineRequestBody,
  EngineResponse,
  EngineResultMap,
} from "../shared/protocol";

type Pending = {
  resolve: (value: EngineResultMap[keyof EngineResultMap]) => void;
  reject: (reason: Error) => void;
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
    this.worker.addEventListener("message", (event: MessageEvent<EngineResponse>) => {
      const response = event.data;
      const entry = this.pending.get(response.id);
      if (!entry) return;
      this.pending.delete(response.id);
      if (response.ok) entry.resolve(response.result);
      else entry.reject(new Error(response.error));
    });
    this.worker.addEventListener("error", () => {
      const error = new Error("計算エンジンの起動に失敗しました");
      for (const entry of this.pending.values()) entry.reject(error);
      this.pending.clear();
    });
  }

  request<T extends EngineRequestBody>(body: T): Promise<EngineResultMap[T["type"]]> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as Pending["resolve"],
        reject,
      });
      this.worker.postMessage({ ...body, id });
    });
  }

  terminate(): void {
    this.worker.terminate();
  }
}
