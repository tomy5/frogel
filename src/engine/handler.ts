import {
  ENGINE_PROTOCOL_VERSION,
  type EngineRequest,
  type EngineResponse,
} from "../shared/protocol";

// Worker に届いたリクエストを処理する。postMessage から切り離しておき、単体テストで直接呼べるようにする。
export function handleRequest(request: EngineRequest): EngineResponse {
  switch (request.type) {
    case "ping":
      return { id: request.id, ok: true, result: { protocolVersion: ENGINE_PROTOCOL_VERSION } };
    default: {
      const unknownType: string = (request as { type: string }).type;
      return { id: request.id, ok: false, error: `不明な操作です：${unknownType}` };
    }
  }
}
