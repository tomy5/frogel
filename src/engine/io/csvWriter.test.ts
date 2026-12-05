import { describe, expect, it } from "vitest";
import { defaultContext } from "../types/values";
import { Workbook } from "../workbook";
import { importCsv, previewCsv } from "./csvLoader";
import { plainNumber, quoteCsv, writeCsv } from "./csvWriter";

const decode = async (blob: Blob) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(await blob.arrayBuffer());

/** 入力と同じ道で値を入れた表を作る。1行目は列名 */
function tableOf(rows: string[][]): { wb: Workbook; tableId: string } {
  const wb = new Workbook(defaultContext);
  const tableId = wb.createTable();
  wb.pasteCells(tableId, 0, 0, rows.slice(1));
  rows[0]!.forEach((name, c) => wb.updateColumn(tableId, wb.table(tableId).columns[c]!.meta.id, { name }));
  return { wb, tableId };
}

describe("CSV の書き出し", () => {
  it("BOM 付き UTF-8・CRLF で、1行目に列名、値は書式を付けない元の値で書く", async () => {
    const { wb, tableId } = tableOf([
      ["店舗", "数量", "日付", "済み", "金額"],
      ["東京", "1,200", "2026/12/1", "TRUE", "¥1,500"],
      ["大阪", "", "2026/12/02", "FALSE", "-¥600"],
      ["", "3.5", "", "", ""],
    ]);
    const t = wb.table(tableId);
    expect(t.columns.map((c) => c.meta.type)).toEqual(["text", "number", "date", "boolean", "currency"]);
    const blob = await writeCsv(t);
    expect(blob.type).toBe("text/csv;charset=utf-8");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(await decode(blob)).toBe(
      "﻿店舗,数量,日付,済み,金額\r\n東京,1200,2026-12-01,TRUE,1500\r\n大阪,,2026-12-02,FALSE,-600\r\n,3.5,,,\r\n",
    );
  });

  it("区切り文字・引用符・改行を含む値と列名は、引用符で囲む", async () => {
    const { wb, tableId } = tableOf([
      ["名前", "メモ, 備考"],
      ["株式会社\"ABC\"", "1行目\n2行目"],
      ["A,B", "ふつう"],
    ]);
    expect(await decode(await writeCsv(wb.table(tableId)))).toBe(
      '﻿名前,"メモ, 備考"\r\n"株式会社""ABC""","1行目\n2行目"\r\n"A,B",ふつう\r\n',
    );
  });

  it("選択肢は名前で書き、行は表示順に並べ、消した行は書かない", async () => {
    const { wb, tableId } = tableOf([["状態"], ["未着手"], ["完了"], ["作業中"], ["完了"]]);
    const columnId = wb.table(tableId).columns[0]!.meta.id;
    wb.changeType(tableId, columnId, "choice");
    wb.deleteRows(tableId, 1, 2);
    wb.addRows(tableId, 0, 1);
    wb.setCell(tableId, 0, columnId, "完了", false);
    expect(await decode(await writeCsv(wb.table(tableId)))).toBe("﻿状態\r\n完了\r\n未着手\r\n作業中\r\n完了\r\n");
  });

  it("値がほとんど重ならないテキスト列（辞書化していない列）も書ける。進み具合を行数で知らせる", async () => {
    const wb = new Workbook(defaultContext);
    const tableId = wb.createTable();
    wb.pasteCells(tableId, 0, 0, Array.from({ length: 20_000 }, (_, i) => [`電話,${i}`]));
    const progress: [number, number][] = [];
    const text = await decode(await writeCsv(wb.table(tableId), (done, total) => progress.push([done, total])));
    const lines = text.split("\r\n");
    expect(lines).toHaveLength(20_002);
    expect(lines[1]).toBe('"電話,0"');
    expect(lines[20_000]).toBe('"電話,19999"');
    expect(progress.at(-1)).toEqual([20_000, 20_000]);
    expect(progress.length).toBeGreaterThan(1);
  });

  it("書き出した CSV を読み込み直すと、同じ型と値に戻る", async () => {
    const { wb, tableId } = tableOf([
      ["店舗", "数量", "日付", "済み", "メモ"],
      ["東京", "1,200", "2026/12/01", "TRUE", "a,b"],
      ["大阪", "0.000001", "2026/12/02", "FALSE", '"引用"'],
      ["福岡", "-12.25", "2027/01/31", "TRUE", "改行\nあり"],
    ]);
    const blob = await writeCsv(wb.table(tableId));
    const ctx = defaultContext();
    const preview = await previewCsv(blob, ctx);
    const specs = preview.columns.map((c) => ({ type: c.type, format: c.format, options: c.options }));
    const { table, failures } = await importCsv(blob, specs, { id: "t9", name: "戻し", ctx });
    expect(failures).toEqual([]);
    const original = wb.table(tableId);
    expect(table.columns.map((c) => [c.meta.name, c.meta.type])).toEqual(original.columns.map((c) => [c.meta.name, c.meta.type]));
    for (let c = 0; c < original.columns.length; c++) {
      for (let r = 0; r < original.rowCount; r++) {
        expect(table.columns[c]!.data.get(table.slot(r))).toBe(original.columns[c]!.data.get(original.slot(r)));
      }
    }
  });
});

describe("quoteCsv", () => {
  it("区切り文字・引用符・改行があるときだけ囲む", () => {
    expect(quoteCsv("東京")).toBe("東京");
    expect(quoteCsv("")).toBe("");
    expect(quoteCsv("a,b")).toBe('"a,b"');
    expect(quoteCsv('a"b')).toBe('"a""b"');
    expect(quoteCsv("a\r\nb")).toBe('"a\r\nb"');
  });
});

describe("plainNumber", () => {
  it("指数表記にせず、元の数に戻せる桁で書く", () => {
    expect(plainNumber(1200)).toBe("1200");
    expect(plainNumber(-12.5)).toBe("-12.5");
    expect(plainNumber(0.1 + 0.2)).toBe("0.30000000000000004");
    expect(plainNumber(1e-7)).toBe("0.0000001");
    expect(plainNumber(-1.5e-7)).toBe("-0.00000015");
    expect(plainNumber(1.2345e-10)).toBe("0.00000000012345");
    expect(plainNumber(1e21)).toBe("1000000000000000000000");
    expect(plainNumber(1.5e22)).toBe("15000000000000000000000");
    expect(plainNumber(-0)).toBe("0");
    for (const n of [1e-7, 1.2345e-10, 1.5e22, 123.456e-9]) expect(Number(plainNumber(n))).toBe(n);
  });
});
