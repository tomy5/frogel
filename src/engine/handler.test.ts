import { describe, expect, it } from "vitest";
import { handleRequest } from "./handler";
import { ENGINE_PROTOCOL_VERSION, type EngineRequest } from "../shared/protocol";

describe("handleRequest", () => {
  it("ping にプロトコルのバージョンを返す", () => {
    expect(handleRequest({ id: 7, type: "ping" })).toEqual({
      id: 7,
      ok: true,
      result: { protocolVersion: ENGINE_PROTOCOL_VERSION },
    });
  });

  it("不明な操作には日本語のエラーを返す", () => {
    const request = { id: 3, type: "explode" } as unknown as EngineRequest;
    expect(handleRequest(request)).toEqual({
      id: 3,
      ok: false,
      error: "不明な操作です：explode",
    });
  });
});
