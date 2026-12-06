/// <reference lib="webworker" />
// 検索用の Worker。正規表現の照らし合わせだけを受け持つ。
// 重い正規表現で返事が遅れたら、エンジンがこの Worker ごと止める（エンジンそのものは待たされない）。
import { matcherCache, runMatch, type RunnerRequest, type RunnerResponse } from "./runner";

declare const self: DedicatedWorkerGlobalScope;

const matcher = matcherCache();

self.addEventListener("message", (event: MessageEvent<RunnerRequest>) => {
  const request = event.data;
  let response: RunnerResponse;
  try {
    response = { id: request.id, ok: true, ...runMatch(matcher(request.options), request) };
  } catch (e) {
    response = { id: request.id, ok: false, message: e instanceof Error ? e.message : String(e) };
  }
  self.postMessage(response, response.ok && response.hits ? [response.hits.buffer] : []);
});
