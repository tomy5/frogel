/// <reference lib="webworker" />
import { createEngine } from "./handler";
import { IdbStore } from "./persist/idbStore";
import type { EngineMessage, EngineRequest } from "../shared/protocol";

declare const self: DedicatedWorkerGlobalScope;

const post = (message: EngineMessage) => self.postMessage(message);

const engine = createEngine({
  openStore: () => IdbStore.open(),
  onEvent: (event) => post({ id: 0, kind: "event", event }),
});

// 操作は届いた順に1つずつ処理する（読み込みの途中に編集が割り込まないように）
let queue: Promise<unknown> = Promise.resolve();
self.addEventListener("message", (event: MessageEvent<EngineRequest>) => {
  queue = queue.then(() => engine.handle(event.data, post).then(post));
});
