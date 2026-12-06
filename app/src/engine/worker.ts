/// <reference lib="webworker" />
import { createEngine } from "./handler";
import { IdbStore } from "./persist/idbStore";
import { WorkerRunner } from "./search/runner";
import type { EngineMessage, EngineRequest } from "../shared/protocol";

declare const self: DedicatedWorkerGlobalScope;

const post = (message: EngineMessage) => self.postMessage(message);

const engine = createEngine({
  openStore: () => IdbStore.open(),
  onEvent: (event) => post({ id: 0, kind: "event", event }),
  // 正規表現は検索用の Worker で照らし合わせ、時間がかかりすぎたら Worker ごと止める（このエンジンは待たされない）
  createRegexRunner: () => new WorkerRunner(() => new Worker(new URL("./search/regexWorker.ts", import.meta.url), { type: "module" })),
});

// 操作は届いた順に1つずつ処理する（読み込みの途中に編集が割り込まないように）
let queue: Promise<unknown> = Promise.resolve();
self.addEventListener("message", (event: MessageEvent<EngineRequest>) => {
  const request = event.data;
  // 検索は順番待ちの外で少しずつ進める（探しているあいだも入力・保存・スクロールを待たせない）。
  // 探している途中で表が変わったら、検索の側でやめる
  if (request.type === "find" || request.type === "cancelFind") {
    void engine.handle(request, post).then(post);
    return;
  }
  queue = queue.then(() => engine.handle(request, post).then(post));
});
