import { describe, expect, it } from "vitest";
import { createEngine } from "./handler";
import { ENGINE_PROTOCOL_VERSION, type EngineMessage, type EngineRequest } from "../shared/protocol";

function setup() {
  const engine = createEngine();
  const emitted: EngineMessage[] = [];
  const send = (request: EngineRequest) => engine.handle(request, (m) => emitted.push(m));
  return { send, emitted };
}

describe("createEngine", () => {
  it("ping にプロトコルのバージョンを返す", async () => {
    const { send } = setup();
    expect(await send({ id: 7, type: "ping" })).toEqual({
      id: 7,
      kind: "result",
      result: { protocolVersion: ENGINE_PROTOCOL_VERSION },
    });
  });

  it("CSV を読み込んでテーブルの情報を返し、行を取得できる", async () => {
    const { send, emitted } = setup();
    const file = new Blob(["支店,金額\n東京,1200\n大阪,300\n"]);
    const loaded = await send({ id: 1, type: "loadCsv", file, fileName: "売上.csv" });
    expect(loaded).toEqual({
      id: 1,
      kind: "result",
      result: {
        id: "t1",
        name: "売上",
        rowCount: 2,
        columns: [
          { id: "c1", name: "支店", type: "text" },
          { id: "c2", name: "金額", type: "number" },
        ],
      },
    });
    expect(emitted.at(-1)).toEqual({ id: 1, kind: "progress", loaded: file.size, total: file.size });

    expect(await send({ id: 2, type: "getRows", tableId: "t1", start: 1, count: 5 })).toEqual({
      id: 2,
      kind: "result",
      result: { start: 1, columns: [["大阪"], ["300"]] },
    });
  });

  it("読み込みのエラーは日本語のメッセージで返す", async () => {
    const { send } = setup();
    const file = new Blob(['a\n"abc\n']);
    expect(await send({ id: 3, type: "loadCsv", file, fileName: "x.csv" })).toEqual({
      id: 3,
      kind: "error",
      error: "1行目：引用符（\"）が閉じられていません",
    });
  });

  it("ないテーブルの行を求められたらエラーを返す", async () => {
    const { send } = setup();
    expect(await send({ id: 4, type: "getRows", tableId: "t9", start: 0, count: 1 })).toEqual({
      id: 4,
      kind: "error",
      error: "テーブルが見つかりません",
    });
  });

  it("不明な操作には日本語のエラーを返す", async () => {
    const { send } = setup();
    const request = { id: 5, type: "explode" } as unknown as EngineRequest;
    expect(await send(request)).toEqual({ id: 5, kind: "error", error: "不明な操作です：explode" });
  });
});
