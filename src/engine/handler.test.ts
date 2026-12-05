import { describe, expect, it } from "vitest";
import { createEngine, type EngineOptions } from "./handler";
import { MemoryStore } from "./persist/snapshot";
import {
  ENGINE_PROTOCOL_VERSION,
  type EngineEvent,
  type EngineMessage,
  type EngineRequestBody,
  type EngineResultMap,
} from "../shared/protocol";

function setup(options: EngineOptions = {}) {
  const engine = createEngine(options);
  const emitted: EngineMessage[] = [];
  let id = 1;
  async function send<T extends EngineRequestBody["type"]>(
    body: Extract<EngineRequestBody, { type: T }>,
  ): Promise<EngineResultMap[T]> {
    const message = await engine.handle({ ...body, id: id++ }, (m) => emitted.push(m));
    if (message.kind !== "result") throw new Error(message.kind === "error" ? message.error : message.kind);
    return message.result as EngineResultMap[T];
  }
  const raw = (body: EngineRequestBody) => engine.handle({ ...body, id: 99 }, (m) => emitted.push(m));
  return { engine, send, raw, emitted };
}

const csv = (text: string) => new Blob([text]);

async function importSales(send: ReturnType<typeof setup>["send"], text = "支店,金額\n東京,1200\n大阪,300\n") {
  const preview = await send({ type: "previewCsv", file: csv(text), fileName: "売上.csv" });
  return { preview, result: await send({ type: "importCsv", importId: preview.importId, columns: preview.columns }) };
}

describe("createEngine", () => {
  it("ping にプロトコルのバージョンを返す", async () => {
    const { send } = setup();
    expect(await send({ type: "ping" })).toEqual({ protocolVersion: ENGINE_PROTOCOL_VERSION });
  });

  it("CSV を確かめてから読み込み、行を取得できる", async () => {
    const { send, emitted } = setup();
    const { preview, result } = await importSales(send);
    expect(preview.tableName).toBe("売上");
    expect(preview.columns.map((c) => c.type)).toEqual(["text", "number"]);
    expect(result.status).toBe("done");
    expect(emitted.some((m) => m.kind === "progress")).toBe(true);
    expect(await send({ type: "getRows", tableId: "t1", start: 1, count: 5 })).toEqual({
      start: 1,
      columns: [["大阪"], ["300"]],
    });
  });

  it("型に合わない値があれば、空値で読み込むか選び直すかを選べる", async () => {
    const { send } = setup();
    const preview = await send({ type: "previewCsv", file: csv("金額\n100\nなし\n"), fileName: "a.csv" });
    const failed = await send({ type: "importCsv", importId: preview.importId, columns: [{ type: "number" }] });
    expect(failed).toMatchObject({
      status: "failures",
      rowCount: 2,
      failures: [{ columnName: "金額", count: 1, examples: [{ row: 2, value: "なし" }] }],
    });
    if (failed.status !== "failures") return;
    // 選び直す
    await send({ type: "discardImport", importId: failed.pendingId });
    const again = await send({ type: "importCsv", importId: preview.importId, columns: [{ type: "text" }] });
    expect(again.status).toBe("done");

    // 空値で読み込む
    const p2 = await send({ type: "previewCsv", file: csv("金額\n100\nなし\n"), fileName: "a.csv" });
    const f2 = await send({ type: "importCsv", importId: p2.importId, columns: [{ type: "number" }] });
    if (f2.status !== "failures") throw new Error("失敗の報告がない");
    const committed = await send({ type: "commitImport", pendingId: f2.pendingId });
    expect(committed.workbook.tables.map((t) => t.name)).toEqual(["a", "a (2)"]);
    expect(await send({ type: "getRows", tableId: committed.tableId, start: 0, count: 2 })).toEqual({
      start: 0,
      columns: [["100", ""]],
    });
  });

  it("型に合わない入力は、エラーではなく理由つきの結果で返す", async () => {
    const { send } = setup();
    await importSales(send);
    expect(await send({ type: "setCell", tableId: "t1", row: 0, columnId: "c2", input: "千" })).toEqual({
      ok: false,
      message: "数値として読めません：「千」",
    });
    const ok = await send({ type: "setCell", tableId: "t1", row: 0, columnId: "c2", input: "1000" });
    expect(ok.ok && [ok.workbook.undoLabel, ok.display]).toEqual(["セルの編集", "1,000"]);
    expect((await send({ type: "undo" })).label).toBe("セルの編集");
  });

  it("読み込みのエラーや、ないテーブルは日本語のメッセージで返す", async () => {
    const { raw } = setup();
    expect(await raw({ type: "previewCsv", file: csv('a\n"abc\n'), fileName: "x.csv" })).toEqual({
      id: 99,
      kind: "error",
      error: "1行目：引用符（\"）が閉じられていません",
    });
    expect(await raw({ type: "getRows", tableId: "t9", start: 0, count: 1 })).toEqual({
      id: 99,
      kind: "error",
      error: "テーブルが見つかりません",
    });
  });
});

describe("保存", () => {
  it("保存先がなければ、保存できないことを知らせる", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    await send({ type: "open" });
    expect(events).toEqual([{ type: "saveStatus", status: "unavailable" }]);
  });

  it("編集は自動では保存せず、「保存」で書く。開き直すと保存したところまで戻る", async () => {
    const store = new MemoryStore();
    const events: EngineEvent[] = [];
    const first = setup({ openStore: async () => store, onEvent: (e) => events.push(e) });
    const firstOpen = await first.send({ type: "open" });
    expect(firstOpen.restoredMs).toBeNull();
    // 何もなければ、空のテーブルを1つ用意する
    expect(firstOpen.workbook.tables.map((t) => [t.name, t.rowCount])).toEqual([["テーブル1", 1]]);
    expect(firstOpen.activeTableId).toBe(firstOpen.workbook.tables[0]!.id);
    // 起動したときの空の表は、保存していない変更に数えない
    expect(events).toEqual([{ type: "saveStatus", status: "saved" }]);
    const { result: imported } = await importSales(first.send);
    if (imported.status !== "done") throw new Error("読み込めていない");
    const tableId = imported.tableId;
    await first.send({ type: "setCell", tableId, row: 1, columnId: "c1", input: "名古屋" });
    // 変更しても、知らせは「未保存」の1回だけ。保存先にはまだ書かない
    expect(events.slice(1)).toEqual([{ type: "saveStatus", status: "unsaved" }]);
    expect(store.data.size).toBe(0);
    expect(await first.send({ type: "save" })).toEqual({ ok: true });
    expect(events.slice(2)).toEqual([
      { type: "saveStatus", status: "saving" },
      { type: "saveStatus", status: "saved" },
    ]);
    // 保存したあとの変更は、開き直すと消える
    await first.send({ type: "setCell", tableId, row: 0, columnId: "c1", input: "札幌" });
    expect(events.at(-1)).toEqual({ type: "saveStatus", status: "unsaved" });

    const second = setup({ openStore: async () => store });
    const opened = await second.send({ type: "open" });
    expect(opened.restoredMs).not.toBeNull();
    // 読み込んだ CSV が使っていない空の表を置き換え、開き直すとまた空の表を出す
    expect(opened.workbook.tables.map((t) => [t.name, t.rowCount])).toEqual([
      ["売上", 2],
      ["テーブル1", 1],
    ]);
    expect(opened.activeTableId).toBe(opened.workbook.tables[1]!.id);
    expect(await second.send({ type: "getRows", tableId, start: 0, count: 2 })).toEqual({
      start: 0,
      columns: [
        ["東京", "名古屋"],
        ["1,200", "300"],
      ],
    });
    // 新しいテーブルの番号は重ならない
    const { result } = await importSales(second.send);
    expect(result.status === "done" && result.tableId).toBe("t4");
    // 使っていない空の表は、開き直しても増えない
    const third = setup({ openStore: async () => store });
    await second.send({ type: "save" });
    const reopened = await third.send({ type: "open" });
    expect(reopened.workbook.tables.filter((t) => t.name.startsWith("テーブル"))).toHaveLength(1);
  });

  it("空のテーブルを作り、右端の空の列への入力で列が増え、型の知らせが返る", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const created = await send({ type: "createTable" });
    expect(created.workbook.tables.map((t) => t.name)).toEqual(["テーブル1", "テーブル2"]);
    const r = await send({ type: "setCell", tableId: created.tableId, row: 0, columnId: null, input: "¥1,000" });
    expect(r).toMatchObject({ ok: true, display: "¥1,000", typeNotice: "「列2」を通貨の列にしました（型は「列の設定」で変えられます）" });
  });

  it("保存したデータが読めなければ、上書きしないよう保存を止める", async () => {
    const store = new MemoryStore();
    store.data.set("manifest", { version: 999, nextTableId: 1, tables: [] });
    const events: EngineEvent[] = [];
    const { send } = setup({ openStore: async () => store, onEvent: (e) => events.push(e) });
    const opened = await send({ type: "open" });
    expect(opened.warning).toContain("保存を止めています");
    expect(events.at(-1)?.status).toBe("unavailable");
    expect(await send({ type: "save" })).toEqual({
      ok: false,
      message: "保存されているデータの形式が、このバージョンでは読めません。上書きして壊さないよう、保存を止めています",
    });
  });
});
