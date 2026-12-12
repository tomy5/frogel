import { describe, expect, it } from "vitest";
import { createEngine, type EngineOptions } from "./handler";
import { importCsv, previewCsv } from "./io/csvLoader";
import { writeXlsx } from "./file/xlsx";
import { readXlsx } from "./file/xlsxReader";
import { writeZip } from "./file/zip";
import { defaultContext } from "./types/values";
import {
  ENGINE_PROTOCOL_VERSION,
  nothingToSave,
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

/** CSV を新しいブックとして開く */
async function importSales(send: ReturnType<typeof setup>["send"], text = "支店,金額\n東京,1200\n大阪,300\n", fileName = "売上.csv") {
  const result = await send({ type: "openCsv", file: csv(text), fileName });
  if (!result.ok) throw new Error(result.message);
  return { result, tableId: result.activeTableId! };
}

/** 開いているブックの最初のテーブルに値を1つ入れる（空のブックは保存できないので） */
async function fillOne(send: ReturnType<typeof setup>["send"], result: { activeTableId: string | null }) {
  await send({ type: "setCell", tableId: result.activeTableId!, row: 0, columnId: "c1", input: "1" });
}

describe("createEngine", () => {
  it("ping にプロトコルのバージョンを返す", async () => {
    const { send } = setup();
    expect(await send({ type: "ping" })).toEqual({ protocolVersion: ENGINE_PROTOCOL_VERSION });
  });

  it("CSV を新しいブックとして開く。型は値から推測し、確かめる画面は出さない", async () => {
    const { send, emitted } = setup();
    await send({ type: "open" });
    const { result, tableId } = await importSales(send);
    expect(result.book).toEqual({ name: "売上", named: true });
    expect(result.notice).toBeNull();
    const table = result.workbook.tables.find((t) => t.id === tableId)!;
    expect([table.name, table.columns.map((c) => c.type)]).toEqual(["売上", ["text", "number"]]);
    // 起動したときの空の表は残らない。開いただけなので、元に戻す対象にしない
    expect(result.workbook.tables).toHaveLength(1);
    expect(result.workbook.undoLabel).toBeNull();
    expect(emitted.some((m) => m.kind === "progress")).toBe(true);
    expect(await send({ type: "getRows", tableId, start: 1, count: 5 })).toEqual({
      start: 1,
      columns: [["大阪"], ["300"]],
    });
  });

  it("推測した型に合わない値が後ろの行にあれば、値を消さないようテキストの列にして知らせる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    // 型は先頭の 1,000 行から推測する。その後ろに数として読めない値を置く
    const rows = Array.from({ length: 1200 }, (_, i) => `${i + 1},${i === 1100 ? "なし" : i * 10}`).join("\n");
    const { result, tableId } = await importSales(send, `番号,金額\n${rows}\n`, "在庫.csv");
    expect(result.workbook.tables[0]!.columns.map((c) => c.type)).toEqual(["number", "text"]);
    expect(result.notice).toBe(
      "「金額」（数値として読めない値が1件）は、値を消さないようテキストの列にしました。型は列の見出しを押して「列の設定」で変えられます",
    );
    expect(await send({ type: "getRows", tableId, start: 1100, count: 1 })).toEqual({ start: 1100, columns: [["1101"], ["なし"]] });
  });

  it("桁が多い数（ほかのツールの計算結果など）は、数値の列のまま有効数字15桁（通貨は小数10桁）に丸めて読み、列と件数を知らせる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { result, tableId } = await importSales(send, "品名,割合,金額\nA,0.30000000000000004,€1.123456789012\nB,0.25,€2\nC,0.12345678915,€3\n", "割合.csv");
    expect(result.workbook.tables[0]!.columns.map((c) => c.type)).toEqual(["text", "number", "currency"]);
    expect(result.notice).toBe(
      "「割合」の1件、「金額」の1件は桁が多いため、丸めて読みました（数値は有効数字15桁、通貨は小数10桁まで持てます）",
    );
    expect(await send({ type: "getEditText", tableId, row: 0, columnId: "c2" })).toEqual({ text: "0.3" });
    expect(await send({ type: "getEditText", tableId, row: 2, columnId: "c2" })).toEqual({ text: "0.12345678915" });
    expect(await send({ type: "getEditText", tableId, row: 0, columnId: "c3" })).toEqual({ text: "1.123456789" });
  });

  it("年のない日付（12/5）は、開いた年で値が変わらないよう日付にせずテキストで読み、列と直し方を知らせる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { result, tableId } = await importSales(send, "品名,納品日,受付\nA,12/5,2026/12/5 9:00\nB,1/10,12/6 10:00\n", "納品.csv");
    expect(result.workbook.tables[0]!.columns.map((c) => c.type)).toEqual(["text", "text", "text"]);
    expect(result.notice).toBe(
      "「納品日」、「受付」の列には年のない日付（12/5 など）があるため、テキストのまま読みました（年が分からず、12/5 を月/日と日/月のどちらで読むかも国によって違うため）。日付にするには、列の型を「日付」に変えてください（今年の月/日として読みます）",
    );
    expect(await send({ type: "getEditText", tableId, row: 0, columnId: "c2" })).toEqual({ text: "12/5" });
    // 年の付いた日付だけなら、今までどおり日付
    const dated = await importSales(send, "品名,納品日\nA,2026/12/5\n", "年あり.csv");
    expect(dated.result.workbook.tables[0]!.columns.map((c) => c.type)).toEqual(["text", "date"]);
    expect(dated.result.notice).toBeNull();
  });

  it("「¥」「$」の列は円・米ドルとして読み、ほかの通貨なら列の設定で変えるよう知らせる（「円」「€」なら知らせない）", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { result } = await importSales(send, "品名,単価,送料,手数料,税\nA,¥1200,$3,1200円,€5\nB,¥980,$12.50,980円,€2\n", "通貨.csv");
    expect(result.workbook.tables[0]!.columns.map((c) => c.type)).toEqual(["text", "currency", "currency", "currency", "currency"]);
    expect(result.notice).toBe(
      "「単価」の列は、円（¥）として読みました（「¥」はほかの国の通貨にも使われるため、記号だけでは決まりません）。ほかの通貨なら、列の設定の「通貨」で変えてください。" +
        "「送料」の列は、米ドル（$）として読みました（「$」はほかの国の通貨にも使われるため、記号だけでは決まりません）。ほかの通貨なら、列の設定の「通貨」で変えてください",
    );
  });

  it("CSV の後半に列と違う通貨の値があれば、黙ってその通貨にせず、列をテキストとして読み直して知らせる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    // 型の推定は先頭の行（円）で決まり、1001行目の「€20」は本読み込みで見つかる
    const { result, tableId } = await importSales(send, "金額\n" + "10円\n".repeat(1000) + "€20\n", "通貨が混ざる.csv");
    expect(result.workbook.tables[0]!.columns.map((c) => c.type)).toEqual(["text"]);
    expect(await send({ type: "getRows", tableId, start: 1000, count: 1 })).toEqual({ start: 1000, columns: [["€20"]] });
    expect(result.notice).toBe("「金額」（通貨として読めない値が1件）は、値を消さないようテキストの列にしました。型は列の見出しを押して「列の設定」で変えられます");
    // 「¥」と「円」と記号のない数は、同じ円として今までどおり読む
    const same = await importSales(send, "金額\n" + "10円\n".repeat(1000) + "¥20\n30\n", "円だけ.csv");
    expect(same.result.workbook.tables[0]!.columns.map((c) => [c.type, c.format.currency])).toEqual([["currency", "JPY"]]);
    expect(same.result.notice).toBeNull();
  });

  it("型に合わない入力は、エラーではなく理由つきの結果で返す", async () => {
    const { send } = setup();
    await importSales(send);
    expect(await send({ type: "setCell", tableId: "t1", row: 0, columnId: "c2", input: "千" })).toEqual({
      ok: false,
      message: "数値として読めません：「千」",
    });
    const ok = await send({ type: "setCell", tableId: "t1", row: 0, columnId: "c2", input: "1000" });
    expect(ok.ok && [ok.workbook.undoLabel, ok.display]).toEqual(["セルの編集", "1000"]);
    expect((await send({ type: "undo" })).label).toBe("セルの編集");
  });

  it("CSV に10万字を超えるセルがあれば開かずに件数を返し、頼まれたら10万字に切り詰めて開いて知らせる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const long = "あ".repeat(100_003);
    // 金額の列は先頭の行から数値と推測し、後ろの長い値でテキストの列に読み直す（そのときも数える）
    const text = `メモ,金額\n${long},100\n短い,200\n${long},${long}\n`;
    const first = await send({ type: "openCsv", file: csv(text), fileName: "長文.csv" });
    expect(first).toEqual({ ok: false, needTruncate: true, message: "「メモ」の2件、「金額」の1件が、1セルに入る100,000字を超えています" });
    const opened = await send({ type: "openCsv", file: csv(text), fileName: "長文.csv", truncateLongText: true });
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.notice).toContain("「メモ」の2件、「金額」の1件は100,000字を超えていたため、100,000字に切り詰めて読みました");
    const rows = await send({ type: "getRows", tableId: opened.activeTableId!, start: 0, count: 3 });
    expect(rows.columns[0]!.map((v) => v.length)).toEqual([100_000, 2, 100_000]);

    // 一覧への貼り付け（テキスト）も同じ
    const paste = { type: "pasteTable", afterTableId: null, html: "", text: `メモ\t金額\n${long}\t1\n` } as const;
    expect(await send(paste)).toMatchObject({ ok: false, needTruncate: true, message: "「メモ」の1件が、1セルに入る100,000字を超えています" });
    expect(await send({ ...paste, truncateLongText: true })).toMatchObject({ ok: true });
  });

  it("読み込みのエラーや、ないテーブルは日本語のメッセージで返す", async () => {
    const { send, raw } = setup();
    await send({ type: "open" });
    expect(await send({ type: "openCsv", file: csv('a\n"abc\n'), fileName: "x.csv" })).toEqual({
      ok: false,
      message: "「x.csv」を開けませんでした。1行目：引用符（\"）が閉じられていません",
    });
    expect(await send({ type: "openCsv", file: csv(""), fileName: "空.csv" })).toEqual({
      ok: false,
      message: "「空.csv」を開けませんでした。CSVファイルが空です",
    });
    expect(await raw({ type: "getRows", tableId: "t9", start: 0, count: 1 })).toEqual({
      id: 99,
      kind: "error",
      error: "テーブルが見つかりません",
    });
  });
});

describe("ブックと保存", () => {
  it("起動するといつも新しいブックを開き、自動では保存しない", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    const opened = await send({ type: "open" });
    // 新しいブックには名前が付いていない（上の帯に名前を出さない）
    expect(opened.book).toEqual({ name: "Book", named: false });
    expect(opened.workbook.tables.map((t) => [t.name, t.rowCount])).toEqual([["テーブル1", 1]]);
    expect(opened.activeTableId).toBe(opened.workbook.tables[0]!.id);
    // 起動したときの空の表は、保存していない変更に数えない
    expect(events).toEqual([{ type: "saveStatus", status: "saved" }]);
    const { tableId } = await importSales(send);
    await send({ type: "setCell", tableId, row: 1, columnId: "c1", input: "名古屋" });
    await send({ type: "setCell", tableId, row: 0, columnId: "c1", input: "札幌" });
    // CSV を開いただけでは変更に数えない。変更しても、知らせは「未保存」の1回だけ
    expect(events.slice(1)).toEqual([
      { type: "saveStatus", status: "saved" },
      { type: "saveStatus", status: "unsaved" },
    ]);
    // 新しいブックにすると、また名前のない「Book」
    expect((await send({ type: "newBook" })).book).toEqual({ name: "Book", named: false });
  });

  it("ダウンロードの前に名前を付けると、その名前のファイルにし、名前の付いたブックにする。空の名前では変えない", async () => {
    const { send } = setup();
    await send({ type: "open" });
    await send({ type: "newBook" });
    expect((await send({ type: "setBookName", name: "   " })).book).toEqual({ name: "Book", named: false });
    expect((await send({ type: "setBookName", name: " 12月/見積 " })).book).toEqual({ name: "12月/見積", named: true });
    const tableId = (await send({ type: "open" })).workbook.tables[0]!.id;
    await send({ type: "setCell", tableId, row: 0, columnId: "c1", input: "札幌" });
    const saved = await send({ type: "fileContent", format: "frogel" });
    if (!saved.ok) throw new Error(saved.message);
    expect(saved.fileName).toBe("12月_見積.frogel");
    expect((await send({ type: "newBook" })).book.named).toBe(false);
  });

  it("専用ファイルに書き出し、新しいブックとして開く。開いただけでは保存していない変更にしない", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    await send({ type: "open" });
    await importSales(send, undefined, "12月/売上?.csv");
    const saved = await send({ type: "saveFile" });
    if (!saved.ok) throw new Error(saved.message);
    expect(saved.fileName).toBe("12月_売上_.frogel");

    await send({ type: "newBook" });
    events.length = 0;
    const opened = await send({ type: "openFile", file: saved.file, fileName: "12月の売上.frogel" });
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.book).toEqual({ name: "12月の売上", named: true });
    expect(opened.workbook.tables.map((t) => [t.name, t.rowCount])).toEqual([["12月/売上?", 2]]);
    expect(opened.workbook.undoLabel).toBeNull();
    expect(events).toEqual([{ type: "saveStatus", status: "saved" }]);
    expect(await send({ type: "getRows", tableId: opened.activeTableId!, start: 0, count: 2 })).toEqual({
      start: 0,
      columns: [
        ["東京", "大阪"],
        ["1200", "300"],
      ],
    });

    // 開けないファイルなら、今のブックのまま理由を返す
    expect(await send({ type: "openFile", file: csv("a,b\n"), fileName: "x.frogel" })).toMatchObject({
      ok: false,
      message: expect.stringContaining("「x.frogel」を開けませんでした。Frogel のファイルとして読めません"),
    });
  });

  it("開いているテーブルを CSV にする。ファイル名はテーブル名から作り、進み具合を知らせる", async () => {
    const { send, emitted } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send, "支店,金額\n東京,\"1,200\"\n大阪,300\n");
    await send({ type: "renameTable", tableId, name: "12月/売上" });
    emitted.length = 0;
    const r = await send({ type: "exportCsv", tableId });
    if (!r.ok) throw new Error(r.message);
    expect(r.fileName).toBe("12月_売上.csv");
    expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(await r.file.arrayBuffer())).toBe("\uFEFF支店,金額\r\n東京,1200\r\n大阪,300\r\n");
    expect(emitted.filter((m) => m.kind === "progress").at(-1)).toMatchObject({ loaded: 2, total: 2 });
    // 見つからないテーブルなら、理由を返す
    expect(await send({ type: "exportCsv", tableId: "t99" })).toMatchObject({ ok: false, message: expect.stringContaining("テーブルが見つかりません") });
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

describe("検索と置換", () => {
  const text = "支店,金額,メモ\n東京,1200,Tokyo\n大阪,300,\n東京,1200.5,東京駅\n";

  it("find：行の順・列の順に、見つけたセルを返す。正規表現の書き間違いは理由を返す", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send, text);
    const r = await send({ type: "find", tableId, query: { query: "東京", regex: false } });
    expect(r.status).toBe("done");
    if (r.status !== "done") return;
    expect(Array.from(r.rows, (row, i) => [row, r.cols[i]])).toEqual([[0, 0], [2, 0], [2, 2]]);
    expect([r.total, r.capped]).toEqual([3, false]);
    expect(await send({ type: "find", tableId, query: { query: "(東京", regex: true } })).toMatchObject({
      status: "error",
      message: expect.stringMatching(/^正規表現の書き方に誤りがあります/),
    });
    expect(await send({ type: "find", tableId, query: { query: "(.+)+", regex: true } })).toMatchObject({ status: "error" });
  });

  it("新しい find が来たら、前の検索はやめる。cancelFind でもやめる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send, text);
    const [first, second] = await Promise.all([
      send({ type: "find", tableId, query: { query: "東京", regex: false } }),
      send({ type: "find", tableId, query: { query: "大阪", regex: false } }),
    ]);
    expect(first).toEqual({ status: "stopped" });
    expect(second.status).toBe("done");
    const [third] = await Promise.all([send({ type: "find", tableId, query: { query: "東京", regex: false } }), send({ type: "cancelFind" })]);
    expect(third).toEqual({ status: "stopped" });
  });

  it("探している途中で表が変わったら、やめる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send, text);
    const [found] = await Promise.all([
      send({ type: "find", tableId, query: { query: "東京", regex: false } }),
      send({ type: "setCell", tableId, row: 1, columnId: "c1", input: "東京" }),
    ]);
    expect(found).toEqual({ status: "stopped" });
  });

  it("replaceCell：1つのセルを置き換える。型に合わなければ書かずに数える", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send, text);
    const query = { query: "東京", regex: false };
    const r = await send({ type: "replaceCell", tableId, row: 2, col: 2, query, replacement: "大阪" });
    expect(r).toMatchObject({ ok: true, applied: 1, rejected: 0 });
    expect((await send({ type: "getRows", tableId, start: 2, count: 1 })).columns[2]).toEqual(["大阪駅"]);
    expect(r.ok && r.workbook.undoLabel).toBe("置換");
    expect(await send({ type: "replaceCell", tableId, row: 1, col: 0, query, replacement: "x" })).toEqual({
      ok: false,
      message: "このセルには探す文字が見つかりません",
    });
    const bad = await send({ type: "replaceCell", tableId, row: 0, col: 1, query: { query: "12", regex: false }, replacement: "千二" });
    expect(bad).toMatchObject({ ok: true, applied: 0, rejected: 1 });
  });

  it("replaceAll：全部を置き換え、1回の「元に戻す」で全部戻る", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send, text);
    const r = await send({ type: "replaceAll", tableId, query: { query: "^(東)京$", regex: true }, replacement: "$1北" });
    expect(r).toMatchObject({ ok: true, applied: 2, rejected: 0, firstError: null });
    expect((await send({ type: "getRows", tableId, start: 0, count: 3 })).columns[0]).toEqual(["東北", "大阪", "東北"]);
    await send({ type: "undo" });
    expect((await send({ type: "getRows", tableId, start: 0, count: 3 })).columns[0]).toEqual(["東京", "大阪", "東京"]);
  });
});

describe("絞り込み", () => {
  // 東京・大阪・東京・名古屋・東京
  const text = "支店,金額\n東京,100\n大阪,200\n東京,300\n名古屋,400\n東京,500\n";

  async function filtered() {
    const s = setup();
    await s.send({ type: "open" });
    const { tableId } = await importSales(s.send, text);
    const r = await s.send({ type: "setFilter", tableId, columnId: "c1", condition: { kind: "values", values: ["東京"], empty: false } });
    if (!r.ok) throw new Error(r.message);
    return { ...s, tableId, info: r.workbook.tables[0]! };
  }
  const rows = async (send: ReturnType<typeof setup>["send"], tableId: string) => (await send({ type: "getRows", tableId, start: 0, count: 100 })).columns;

  it("条件に合う行だけを見せ、行数と元の行番号を返す。元に戻す記録にも、保存していない変更にもしない", async () => {
    const { send, tableId, info } = await filtered();
    expect(info.rowCount).toBe(3);
    expect(info.filter).toEqual({ conditions: [{ columnId: "c1", condition: { kind: "values", values: ["東京"], empty: false } }], totalRows: 5, stale: 0, outdated: false, version: 1 });
    const got = await send({ type: "getRows", tableId, start: 0, count: 10 });
    expect(got).toEqual({ start: 0, columns: [["東京", "東京", "東京"], ["100", "300", "500"]], rowNumbers: [1, 3, 5] });
    const wb = (await send({ type: "clearFilter", tableId })).workbook;
    expect([wb.tables[0]!.rowCount, wb.tables[0]!.filter, wb.undoLabel]).toEqual([5, undefined, null]);
  });

  it("入力・貼り付け・消去・コピー・行の削除は見えている行にだけ効き、隠れた行は変えない", async () => {
    const { send, tableId } = await filtered();
    await send({ type: "setCell", tableId, row: 1, columnId: "c2", input: "301" });
    await send({ type: "pasteCells", tableId, row: 0, col: 1, values: [["1"], ["2"], ["3"]] });
    expect((await send({ type: "copyCells", tableId, range: { rowStart: 0, rowEnd: 3, colStart: 1, colEnd: 2 } })).text).toBe("1\n2\n3");
    await send({ type: "deleteRows", tableId, start: 1, end: 2 });
    await send({ type: "clearFilter", tableId });
    expect(await rows(send, tableId)).toEqual([
      ["東京", "大阪", "名古屋", "東京"],
      ["1", "200", "400", "3"],
    ]);
    // 元に戻すと、消した行が元の場所に戻る
    await send({ type: "undo" });
    expect((await rows(send, tableId))[1]).toEqual(["1", "200", "2", "400", "3"]);
  });

  it("下の空の行への入力と行の追加は、条件に合わなくても見せ、条件に合わない行の数を返す。絞り込み直すと隠す", async () => {
    const { send, tableId } = await filtered();
    const set = await send({ type: "setCell", tableId, row: 3, columnId: "c1", input: "福岡" });
    if (!set.ok) throw new Error(set.message);
    expect([set.workbook.tables[0]!.rowCount, set.workbook.tables[0]!.filter?.stale]).toEqual([4, 1]);
    // 見えている 1 行目の前に足すと、表全体でもその行の前に入る
    await send({ type: "addRows", tableId, at: 1 });
    // 値を直して条件に合わなくなった行も、見せたまま数える
    const edited = await send({ type: "setCell", tableId, row: 0, columnId: "c1", input: "札幌" });
    if (!edited.ok) throw new Error(edited.message);
    expect(edited.workbook.tables[0]!.filter?.stale).toBe(3);
    expect((await rows(send, tableId))[0]).toEqual(["札幌", "", "東京", "東京", "福岡"]);
    const again = (await send({ type: "reapplyFilter", tableId })).workbook.tables[0]!;
    expect([again.rowCount, again.filter?.stale]).toEqual([2, 0]);
    await send({ type: "clearFilter", tableId });
    expect((await rows(send, tableId))[0]).toEqual(["札幌", "大阪", "", "東京", "名古屋", "東京", "福岡"]);
  });

  it("検索と置換は見えている行だけ。書き出しはすべての行", async () => {
    const { send, tableId } = await filtered();
    const found = await send({ type: "find", tableId, query: { query: "00", regex: false } });
    expect(found.status === "done" && Array.from(found.rows)).toEqual([0, 1, 2]);
    await send({ type: "replaceAll", tableId, query: { query: "東京", regex: false }, replacement: "江戸" });
    const file = await send({ type: "exportCsv", tableId });
    if (!file.ok) throw new Error(file.message);
    expect((await file.file.text()).replace(/^﻿/, "")).toBe("支店,金額\r\n江戸,100\r\n大阪,200\r\n江戸,300\r\n名古屋,400\r\n江戸,500\r\n");
  });

  it("並べ替えても絞り込みは残る。セルの値で絞り込める。条件の誤りは理由を返す", async () => {
    const { send, tableId } = await filtered();
    await send({ type: "sortRows", tableId, keys: [{ columnId: "c2", direction: "desc" }] });
    expect(await send({ type: "getRows", tableId, start: 0, count: 10 })).toMatchObject({ columns: [["東京", "東京", "東京"], ["500", "300", "100"]], rowNumbers: [1, 3, 5] });
    const byCell = await send({ type: "filterByCell", tableId, row: 1, columnId: "c2" });
    expect(byCell.ok && byCell.workbook.tables[0]!.rowCount).toBe(1);
    expect(await send({ type: "setFilter", tableId, columnId: "c2", condition: { kind: "range", min: "たくさん", max: "" } })).toMatchObject({
      ok: false,
      message: expect.stringContaining("「以上」の値が正しくありません"),
    });
    // 列の条件を消すと、ほかの列の条件だけで絞り込み直す
    const cleared = await send({ type: "setFilter", tableId, columnId: "c2", condition: null });
    expect(cleared.ok && cleared.workbook.tables[0]!.rowCount).toBe(3);
    expect(await send({ type: "filterValues", tableId, columnId: "c1" })).toEqual({
      ok: true,
      values: [
        { value: "東京", count: 3 },
        { value: "大阪", count: 1 },
        { value: "名古屋", count: 1 },
      ],
      empty: 0,
    });
  });
});

describe("空のテーブル・行・列と保存", () => {
  it("空の行・列・テーブルを足すだけなら「未保存」にしない。値を入れると「未保存」、元に戻すと「保存済み」に戻る", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    events.length = 0;
    await send({ type: "addRows", tableId, at: 1 });
    await send({ type: "addColumns", tableId, at: 0 });
    await send({ type: "createTable" });
    expect(events).toEqual([]);
    await send({ type: "setCell", tableId, row: 0, columnId: "c2", input: "5" });
    await send({ type: "undo" });
    expect(events).toEqual([
      { type: "saveStatus", status: "unsaved" },
      { type: "saveStatus", status: "saved" },
    ]);
  });

  it("値を入れてから空の行を100回より多く足しても、「保存済み」の知らせを出さない", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    events.length = 0;
    await send({ type: "setCell", tableId, row: 0, columnId: "c2", input: "5" });
    for (let i = 0; i < 101; i++) await send({ type: "addRows", tableId, at: 2 });
    expect(events).toEqual([{ type: "saveStatus", status: "unsaved" }]);
  });

  it("ブックのすべてが空なら、保存もダウンロードもしない", async () => {
    const { send } = setup();
    const opened = await send({ type: "open" });
    expect(opened.workbook.blank).toBe(true);
    const nothing = { ok: false, message: nothingToSave() };
    expect(await send({ type: "saveFile" })).toEqual(nothing);
    expect(await send({ type: "exportXlsx" })).toEqual(nothing);
    expect(await send({ type: "exportCsv", tableId: opened.activeTableId! })).toEqual({ ok: false, message: "このテーブルは空なので、書き出すものがありません" });
  });

  it("ダウンロードするファイルには空のテーブル・行・列を入れない。ブックの中身は変えない", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    await send({ type: "addRows", tableId, at: 1 });
    await send({ type: "addColumns", tableId, at: 1 });
    const blankId = (await send({ type: "createTable" })).tableId;
    const csvFile = await send({ type: "exportCsv", tableId });
    if (!csvFile.ok) throw new Error(csvFile.message);
    expect((await csvFile.file.text()).replace(/^\uFEFF/, "")).toBe("支店,金額\r\n東京,1200\r\n大阪,300\r\n");
    expect(await send({ type: "exportCsv", tableId: blankId })).toMatchObject({ ok: false });
    const file = await send({ type: "saveFile" });
    if (!file.ok) throw new Error(file.message);
    const opened = await send({ type: "openFile", file: file.file, fileName: "売上.frogel" });
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.workbook.tables.map((t) => [t.name, t.rowCount, t.columns.length])).toEqual([["売上", 2, 2]]);
  });
});

describe("テーブルのコピーと貼り付け", () => {
  it("copyTable でクリップボードの形にし、pasteTable で別のブックに貼る", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    const copied = await send({ type: "copyTable", tableId });
    if (!copied.ok) throw new Error(copied.message);
    expect(copied.rows).toBe(2);
    expect(copied.text).toBe("支店\t金額\n東京\t1200\n大阪\t300");
    const fresh = await send({ type: "newBook" });
    const pasted = await send({ type: "pasteTable", afterTableId: fresh.activeTableId, html: copied.html, text: copied.text });
    if (!pasted.ok) throw new Error(pasted.message);
    expect(pasted.workbook.tables.map((t) => [t.name, t.rowCount])).toEqual([["テーブル1", 1], ["売上", 2]]);
    expect(pasted.workbook.tables[1]!.columns.map((c) => c.type)).toEqual(["text", "number"]);
    expect(pasted.notice).toBeNull();
    expect(await send({ type: "getRows", tableId: pasted.tableId, start: 0, count: 2 })).toEqual({
      start: 0,
      columns: [
        ["東京", "大阪"],
        ["1200", "300"],
      ],
    });
  });

  it("Frogel のテーブルでないときは、テキストを表として読む（1行目は列名、型は値から）。空なら理由を返す", async () => {
    const { send } = setup();
    const opened = await send({ type: "open" });
    const pasted = await send({ type: "pasteTable", afterTableId: null, html: "<table><tr><td>x</td></tr></table>", text: "日付\t金額\n2026/12/07\t100\n" });
    if (!pasted.ok) throw new Error(pasted.message);
    const table = pasted.workbook.tables.find((t) => t.id === pasted.tableId)!;
    expect(table.name).toBe("テーブル2");
    expect(table.columns.map((c) => [c.name, c.type])).toEqual([
      ["日付", "date"],
      ["金額", "number"],
    ]);
    expect(await send({ type: "pasteTable", afterTableId: opened.activeTableId, html: "", text: " " })).toEqual({
      ok: false,
      message: "クリップボードに貼り付けられる表がありません",
    });
    expect(await send({ type: "pasteTable", afterTableId: null, html: '<table data-frogel="AAAA">', text: "" })).toMatchObject({ ok: false });
    expect(await send({ type: "copyTable", tableId: "t99" })).toMatchObject({ ok: false });
  });
});

describe("Excel 形式を開く", () => {
  it("書き出した .xlsx を新しいブックとして開く。シートごとにテーブルになり、型も戻る", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { result } = await importSales(send, "日付,支店,金額\n2026-11-01,東京,1200\n2026-11-02,大阪,300\n");
    await send({ type: "duplicateTable", tableId: result.activeTableId! });
    const exported = await send({ type: "exportXlsx" });
    if (!exported.ok) throw new Error(exported.message);
    const opened = await send({ type: "openExcel", file: exported.file, fileName: "売上表.xlsx" });
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.book).toEqual({ name: "売上表", named: true });
    expect(opened.workbook.tables.map((t) => [t.name, t.columns.map((c) => c.type)])).toEqual([
      ["売上", ["date", "text", "number"]],
      ["売上のコピー", ["date", "text", "number"]],
    ]);
    expect(opened.notice).toBeNull();
    expect(opened.workbook.undoLabel).toBeNull();
    const rows = await send({ type: "getRows", tableId: opened.activeTableId!, start: 0, count: 5 });
    expect(rows.columns).toEqual([
      ["2026-11-01", "2026-11-02"],
      ["東京", "大阪"],
      ["1200", "300"],
    ]);
  });

  it("開いたファイルの本文のフォントを知らせ、Excel 形式で書くときはいつも BIZ UDゴシックにする", async () => {
    const blob = csv("a\n1\n");
    const specs = (await previewCsv(blob, defaultContext())).columns.map((c) => ({ type: c.type, format: c.format, options: c.options }));
    const { table } = await importCsv(blob, specs, { id: "t1", name: "T", ctx: defaultContext() });
    const { file } = await writeXlsx([table], { font: { name: "Calibri", size: 10 } });
    const fontOf = async (b: Blob) => (await readXlsx(b)).font;

    const { send } = setup();
    await send({ type: "open" });
    expect(await send({ type: "openExcel", file, fileName: "元.xlsx" })).toMatchObject({ ok: true, font: "Calibri" });
    const saved = await send({ type: "fileContent", format: "xlsx" });
    if (!saved.ok) throw new Error(saved.message);
    expect(await fontOf(saved.file)).toEqual({ name: "BIZ UDゴシック", size: 11, family: 3, charset: 128 });
    const downloaded = await send({ type: "exportXlsx" });
    if (!downloaded.ok) throw new Error(downloaded.message);
    expect((await fontOf(downloaded.file))?.name).toBe("BIZ UDゴシック");
  });

  it("エラー値だけの行を読み飛ばしたら、空にしたセルの数に添えて行数を知らせる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const open = async (rows: string) => {
      const files: Record<string, string> = {
        "_rels/.rels": `<Relationships><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
        "xl/workbook.xml": `<workbook xmlns:r="${REL}"><sheets><sheet name="表" sheetId="1" r:id="rId1"/></sheets></workbook>`,
        "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
        "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row><c t="str"><v>a</v></c><c t="str"><v>b</v></c></row>${rows}</sheetData></worksheet>`,
      };
      const enc = new TextEncoder();
      const file = await writeZip(Object.entries(files).map(([name, xml]) => ({ name, data: enc.encode(xml) })));
      const opened = await send({ type: "openExcel", file, fileName: "表.xlsx" });
      if (!opened.ok) throw new Error(opened.message);
      return opened;
    };
    const error = '<c t="e"><v>#N/A</v></c>';
    const skipped = await open(`<row><c><v>1</v></c>${error}</row><row>${error}${error}</row><row><c><v>3</v></c><c><v>4</v></c></row>`);
    expect(skipped.workbook.tables[0]!.rowCount).toBe(2);
    expect(skipped.notice).toContain("エラー値（#DIV/0! など）のセル3件は、空にしました（エラー値だけの行1行は、読み飛ばしました）");
    const kept = await open(`<row><c><v>1</v></c>${error}</row>`);
    expect(kept.notice).toContain("エラー値（#DIV/0! など）のセル1件は、空にしました");
    expect(kept.notice).not.toContain("読み飛ばしました");
  });

  it("Excel のファイルでなければ、理由を出して今のブックのまま", async () => {
    const { send } = setup();
    await send({ type: "open" });
    expect(await send({ type: "openExcel", file: csv("a,b\n1,2\n"), fileName: "x.xlsx" })).toEqual({
      ok: false,
      message: "「x.xlsx」を開けませんでした。Excel のファイルではないようです（.xlsx・.xls のどちらの形式でもありません）",
    });
    expect(await send({ type: "openExcel", file: new Blob([new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])]), fileName: "壊れ.xlsx" })).toMatchObject({
      ok: false,
      message: expect.stringContaining("「壊れ.xlsx」を開けませんでした。"),
    });
  });
});

describe("手元のファイルに保存する", () => {
  it("形式ごとの中身を作り、書けたら保存済みにしてブックの名前をファイルの名前にする", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    await send({ type: "setCell", tableId, row: 0, columnId: "c2", input: "1500" });
    expect(events.at(-1)).toEqual({ type: "saveStatus", status: "unsaved" });

    const csvFile = await send({ type: "fileContent", format: "csv" });
    if (!csvFile.ok) throw new Error(csvFile.message);
    // UTF-8（BOM 付き）。Blob.text() は BOM を外すので、先頭のバイトで確かめる
    expect(new Uint8Array(await csvFile.file.slice(0, 3).arrayBuffer())).toEqual(new Uint8Array([0xef, 0xbb, 0xbf]));
    expect(await csvFile.file.text()).toBe("支店,金額\r\n東京,1500\r\n大阪,300\r\n");
    const tsvFile = await send({ type: "fileContent", format: "tsv" });
    if (!tsvFile.ok) throw new Error(tsvFile.message);
    expect((await tsvFile.file.text()).replace(/^\uFEFF/, "")).toBe("支店\t金額\r\n東京\t1500\r\n大阪\t300\r\n");
    const xlsx = await send({ type: "fileContent", format: "xlsx" });
    if (!xlsx.ok) throw new Error(xlsx.message);
    expect(new Uint8Array(await xlsx.file.slice(0, 2).arrayBuffer())).toEqual(new Uint8Array([0x50, 0x4b]));
    const frogel = await send({ type: "fileContent", format: "frogel" });
    if (!frogel.ok) throw new Error(frogel.message);

    const done = await send({ type: "fileSaved", revision: frogel.revision, name: "四半期" });
    expect(done).toMatchObject({ ok: true, saved: true, book: { name: "四半期" } });
    expect(events.at(-1)).toEqual({ type: "saveStatus", status: "saved" });

    // 書き出したものは開き直せる
    const reopened = await send({ type: "openFile", file: frogel.file, fileName: "四半期.frogel" });
    if (!reopened.ok) throw new Error(reopened.message);
    expect(reopened.workbook.tables.map((t) => [t.name, t.rowCount])).toEqual([["売上", 2]]);
  });

  it("書いているあいだに変わったら、保存済みにしない", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    const file = await send({ type: "fileContent", format: "frogel" });
    if (!file.ok) throw new Error(file.message);
    await send({ type: "setCell", tableId, row: 0, columnId: "c2", input: "9" });
    expect(await send({ type: "fileSaved", revision: file.revision, name: "売上" })).toMatchObject({ ok: true, saved: false });
    expect(events.at(-1)).toEqual({ type: "saveStatus", status: "unsaved" });
  });

  it("CSV・TSV にはテーブル1つだけ。空のブックは書かない", async () => {
    const { send } = setup();
    const opened = await send({ type: "open" });
    expect(await send({ type: "fileContent", format: "csv" })).toEqual({ ok: false, message: nothingToSave() });
    await fillOne(send, opened);
    const { tableId } = await importSales(send);
    await send({ type: "createTable" }).then((r) => send({ type: "setCell", tableId: r.tableId, row: 0, columnId: "c1", input: "1" }));
    expect(tableId).toBeTruthy();
    const r = await send({ type: "fileContent", format: "tsv" });
    expect(r).toMatchObject({ ok: false, message: expect.stringContaining("TSV のファイルに入るのはテーブル1つだけです（今は2つ）") });
    expect(r.ok ? "" : r.message).toContain("「名前を付けて保存」");
  });
});
