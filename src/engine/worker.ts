/// <reference lib="webworker" />
import { handleRequest } from "./handler";
import type { EngineRequest } from "../shared/protocol";

declare const self: DedicatedWorkerGlobalScope;

self.addEventListener("message", (event: MessageEvent<EngineRequest>) => {
  self.postMessage(handleRequest(event.data));
});
