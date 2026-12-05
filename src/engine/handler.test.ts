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

describe("ブックと保存", () => {
  it("保存先がなければ、保存できないことを知らせる", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    await send({ type: "open" });
    expect(events).toEqual([{ type: "saveStatus", status: "unavailable" }]);
    expect(await send({ type: "save", name: "売上" })).toEqual({ ok: false, message: "このブラウザでは保存できません" });
  });

  it("起動するといつも新しいブックを開き、自動では保存しない", async () => {
    const store = new MemoryStore();
    const events: EngineEvent[] = [];
    const { send } = setup({ openStore: async () => store, onEvent: (e) => events.push(e) });
    const opened = await send({ type: "open" });
    expect(opened.book).toEqual({ id: null, name: "ブック1" });
    expect(opened.workbook.tables.map((t) => [t.name, t.rowCount])).toEqual([["テーブル1", 1]]);
    expect(opened.activeTableId).toBe(opened.workbook.tables[0]!.id);
    // 起動したときの空の表は、保存していない変更に数えない
    expect(events).toEqual([{ type: "saveStatus", status: "saved" }]);
    const { result } = await importSales(send);
    if (result.status !== "done") throw new Error("読み込めていない");
    await send({ type: "setCell", tableId: result.tableId, row: 1, columnId: "c1", input: "名古屋" });
    // 変更しても、知らせは「未保存」の1回だけ。保存先にはまだ書かない
    expect(events.slice(1)).toEqual([{ type: "saveStatus", status: "unsaved" }]);
    expect(store.data.size).toBe(0);
  });

  it("新しいブックは名前を付けて保存し、次からは上書きする。開き直すと新しいブックで、一覧から開ける", async () => {
    const store = new MemoryStore();
    const events: EngineEvent[] = [];
    const first = setup({ openStore: async () => store, onEvent: (e) => events.push(e) });
    await first.send({ type: "open" });
    const { result } = await importSales(first.send);
    if (result.status !== "done") throw new Error("読み込めていない");
    const tableId = result.tableId;

    expect(await first.send({ type: "save" })).toEqual({ ok: false, message: "ブックの名前を入力してください", needName: true });
    expect(await first.send({ type: "save", name: " 12月の売上 " })).toEqual({ ok: true, book: { id: "b1", name: "12月の売上" } });
    expect(events.slice(-2)).toEqual([
      { type: "saveStatus", status: "saving" },
      { type: "saveStatus", status: "saved" },
    ]);
    await first.send({ type: "setCell", tableId, row: 1, columnId: "c1", input: "名古屋" });
    expect(await first.send({ type: "save" })).toEqual({ ok: true, book: { id: "b1", name: "12月の売上" } });
    // 保存したあとの変更は残らない
    await first.send({ type: "setCell", tableId, row: 0, columnId: "c1", input: "札幌" });

    const second = setup({ openStore: async () => store });
    const opened = await second.send({ type: "open" });
    expect(opened.book).toEqual({ id: null, name: "ブック1" });
    const { books } = await second.send({ type: "listBooks" });
    expect(books.map((b) => b.name)).toEqual(["12月の売上"]);
    const reopened = await second.send({ type: "openBook", bookId: "b1" });
    if (!reopened.ok) throw new Error(reopened.message);
    expect(reopened.book).toEqual({ id: "b1", name: "12月の売上" });
    expect(reopened.activeTableId).toBe(tableId);
    expect(await second.send({ type: "getRows", tableId, start: 0, count: 2 })).toEqual({
      start: 0,
      columns: [
        ["東京", "名古屋"],
        ["1,200", "300"],
      ],
    });
    // 同じ名前では新しいブックを保存できない
    await second.send({ type: "newBook" });
    expect(await second.send({ type: "save", name: "12月の売上" })).toMatchObject({ ok: false, needName: true });
  });

  it("ブックの名前を変え、開いていないブックは消せる", async () => {
    const store = new MemoryStore();
    const { send } = setup({ openStore: async () => store });
    await send({ type: "open" });
    await send({ type: "save", name: "A" });
    await send({ type: "newBook" });
    await send({ type: "save", name: "B" });
    expect(await send({ type: "renameBook", bookId: "b1", name: "B" })).toMatchObject({ ok: false });
    expect(await send({ type: "renameBook", bookId: "b2", name: "C" })).toMatchObject({ ok: true, book: { id: "b2", name: "C" } });
    expect(await send({ type: "deleteBook", bookId: "b2" })).toEqual({
      ok: false,
      message: "開いているブックは削除できません。別のブックを開くか、新しいブックにしてから削除してください",
    });
    const deleted = await send({ type: "deleteBook", bookId: "b1" });
    expect(deleted).toMatchObject({ ok: true, books: [{ id: "b2", name: "C" }] });
    expect([...store.data.keys()].filter((k) => k.startsWith("b1/"))).toEqual([]);
  });

  it("専用ファイルに書き出し、新しいブックとして開く。開いただけでは保存していない変更にしない", async () => {
    const store = new MemoryStore();
    const events: EngineEvent[] = [];
    const { send } = setup({ openStore: async () => store, onEvent: (e) => events.push(e) });
    await send({ type: "open" });
    await importSales(send);
    await send({ type: "save", name: "12月/売上?" });
    const saved = await send({ type: "saveFile" });
    if (!saved.ok) throw new Error(saved.message);
    expect(saved.fileName).toBe("12月_売上_.sheetless");

    await send({ type: "newBook" });
    events.length = 0;
    const opened = await send({ type: "openFile", file: saved.file, fileName: "12月の売上.sheetless" });
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.book).toEqual({ id: null, name: "12月の売上" });
    expect(opened.workbook.tables.map((t) => [t.name, t.rowCount])).toEqual([["売上", 2]]);
    expect(opened.workbook.undoLabel).toBeNull();
    expect(events).toEqual([{ type: "saveStatus", status: "saved" }]);
    expect(await send({ type: "getRows", tableId: opened.activeTableId!, start: 0, count: 2 })).toEqual({
      start: 0,
      columns: [
        ["東京", "大阪"],
        ["1,200", "300"],
      ],
    });
    // 開いたブックはブラウザの中にも保存できる（中身をすべて書く）
    expect(await send({ type: "save", name: "12月の売上" })).toMatchObject({ ok: true, book: { id: "b2" } });
    expect([...store.data.keys()].some((k) => k.startsWith("b2/"))).toBe(true);

    // 開けないファイルなら、今のブックのまま理由を返す
    expect(await send({ type: "openFile", file: csv("a,b\n"), fileName: "x.sheetless" })).toMatchObject({
      ok: false,
      message: expect.stringContaining("「x.sheetless」を開けませんでした。Sheetless のファイルとして読めません"),
    });
    expect((await send({ type: "listBooks" })).books).toHaveLength(2);
  });

  it("CSV を新しいブックとして開くと、その表だけのブックになり、元のブックはそのまま残る", async () => {
    const { send } = setup({ openStore: async () => new MemoryStore() });
    await send({ type: "open" });
    await importSales(send);
    const preview = await send({ type: "previewCsv", file: csv("名前\n山田\n"), fileName: "名簿.csv", asNewBook: true });
    const result = await send({ type: "importCsv", importId: preview.importId, columns: preview.columns });
    if (result.status !== "done") throw new Error("読み込めていない");
    expect(result.book).toEqual({ id: null, name: "名簿" });
    expect(result.workbook.tables.map((t) => t.name)).toEqual(["名簿"]);
    // ファイルから開いただけなので、元に戻す対象にしない
    expect(result.workbook.undoLabel).toBeNull();

    // 型に合わない値があって「空値で読み込む」を選んだときも、新しいブックになる
    const bad = await send({ type: "previewCsv", file: csv("金額\n1\nなし\n"), fileName: "金額.csv", asNewBook: true });
    const failed = await send({ type: "importCsv", importId: bad.importId, columns: [{ type: "number" }] });
    if (failed.status !== "failures") throw new Error("失敗の確認が出ていない");
    const committed = await send({ type: "commitImport", pendingId: failed.pendingId });
    expect(committed.book).toEqual({ id: null, name: "金額" });
    expect(committed.workbook.tables.map((t) => [t.name, t.rowCount])).toEqual([["金額", 2]]);
  });

  it("ブックの一覧が読めなければ、上書きしないよう保存を止める", async () => {
    const store = new MemoryStore();
    store.data.set("books", { version: 999, nextBookId: 1, books: [] });
    const events: EngineEvent[] = [];
    const { send } = setup({ openStore: async () => store, onEvent: (e) => events.push(e) });
    const opened = await send({ type: "open" });
    expect(opened.warning).toContain("保存を止めています");
    expect(events.at(-1)?.status).toBe("unavailable");
    expect(await send({ type: "save", name: "A" })).toEqual({
      ok: false,
      message: "保存されているブックの一覧の形式が、このバージョンでは読めません。上書きして壊さないよう、保存を止めています",
    });
  });

  it("空のテーブルを作り、右端の空の列への入力で列が増え、型の知らせが返る", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const created = await send({ type: "createTable" });
    expect(created.workbook.tables.map((t) => t.name)).toEqual(["テーブル1", "テーブル2"]);
    const r = await send({ type: "setCell", tableId: created.tableId, row: 0, columnId: null, input: "¥1,000" });
    expect(r).toMatchObject({ ok: true, display: "¥1,000", typeNotice: "「列2」を通貨の列にしました（型は「列の設定」で変えられます）" });
  });
});
