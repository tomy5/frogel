/// <reference lib="webworker" />
import { createEngine } from "./handler";
import type { EngineMessage, EngineRequest } from "../shared/protocol";

declare const self: DedicatedWorkerGlobalScope;

const engine = createEngine();
const post = (message: EngineMessage) => self.postMessage(message);

self.addEventListener("message", (event: MessageEvent<EngineRequest>) => {
  void engine.handle(event.data, post).then(post);
});
