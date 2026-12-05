// 画面側と Worker のあいだでやり取りするメッセージの型。
// 両側から import されるので、DOM にも Worker 固有の API にも依存しない。

export const ENGINE_PROTOCOL_VERSION = 1;

export type EngineRequestBody = { type: "ping" };

export type EngineRequest = EngineRequestBody & { id: number };

export type EngineResultMap = {
  ping: { protocolVersion: number };
};

export type EngineResponse =
  | { id: number; ok: true; result: EngineResultMap[keyof EngineResultMap] }
  | { id: number; ok: false; error: string };
