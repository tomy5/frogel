import { describe, expect, it } from "vitest";
import { defaultContext } from "../types/values";
import { Workbook } from "../workbook";
import { delimiterFromFileName, detectDelimiter, importCsv, previewCsv } from "./csvLoader";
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

  it("日時は 2026-12-05 09:05:00 の形で書き、読み込み直すと日時の列に戻る", async () => {
    const { wb, tableId } = tableOf([["受付", "メモ"], ["2026/12/5 9:05", "a"], ["2026/12/6 18:30:15", "b"], ["", "c"], ["2026-12-07 07:00:00.05", "d"]]);
    const t = wb.table(tableId);
    expect(t.columns[0]!.meta.type).toBe("datetime");
    const blob = await writeCsv(t);
    expect(await decode(blob)).toBe("\uFEFF受付,メモ\r\n2026-12-05 09:05:00,a\r\n2026-12-06 18:30:15,b\r\n,c\r\n2026-12-07 07:00:00.050,d\r\n");
    const ctx = defaultContext();
    const preview = await previewCsv(blob, ctx);
    expect(preview.columns[0]!.type).toBe("datetime");
    const specs = preview.columns.map((c) => ({ type: c.type, format: c.format, options: c.options }));
    const { table, failures } = await importCsv(blob, specs, { id: "t9", name: "戻し", ctx });
    expect(failures).toEqual([]);
    for (let r = 0; r < 4; r++) expect(table.columns[0]!.data.get(table.slot(r))).toBe(t.columns[0]!.data.get(t.slot(r)));
    expect(table.columns[0]!.data.isNull(table.slot(2))).toBe(true);
  });

  it("TSV はタブで区切る。タブ・引用符・改行を含む値は囲み、カンマは囲まない", async () => {
    const { wb, tableId } = tableOf([
      ["名前", "メモ\t備考"],
      ["A,B", "1行目\n2行目"],
      ["a\tb", '株式会社"ABC"'],
    ]);
    const blob = await writeCsv(wb.table(tableId), undefined, "\t");
    expect(blob.type).toBe("text/tab-separated-values;charset=utf-8");
    expect(await decode(blob)).toBe('﻿名前\t"メモ\t備考"\r\nA,B\t"1行目\n2行目"\r\n"a\tb"\t"株式会社""ABC"""\r\n');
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
    // TSV ではタブのときに囲み、カンマでは囲まない
    expect(quoteCsv("a\tb", "\t")).toBe('"a\tb"');
    expect(quoteCsv("a,b", "\t")).toBe("a,b");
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

describe("TSV の読み込み", () => {
  it("書き出した TSV を読み込み直すと、同じ型と値に戻る。.txt でも1行目から区切りを見分ける", async () => {
    const { wb, tableId } = tableOf([
      ["店舗", "数量", "メモ"],
      ["東京", "1,200", "a,b"],
      ["大阪", "-12.25", "タブ\tあり"],
    ]);
    const blob = await writeCsv(wb.table(tableId), undefined, "\t");
    const ctx = defaultContext();
    for (const delimiter of [delimiterFromFileName("売上.tsv"), delimiterFromFileName("売上.txt")]) {
      const preview = await previewCsv(blob, ctx, delimiter);
      expect(preview.columns.map((c) => [c.name, c.type])).toEqual([
        ["店舗", "text"],
        ["数量", "number"],
        ["メモ", "text"],
      ]);
      const specs = preview.columns.map((c) => ({ type: c.type, format: c.format, options: c.options }));
      const { table } = await importCsv(blob, specs, { id: "t9", name: "戻し", ctx, delimiter });
      expect(table.readRows(0, 2)).toEqual([
        ["東京", "大阪"],
        // 表示は小数の桁を列でそろえる
        ["1200.00", "-12.25"],
        ["a,b", "タブ\tあり"],
      ]);
    }
  });

  it("区切りはファイル名で決め、.txt などは1行目（引用符の中は数えない）のタブとカンマの多いほう", () => {
    expect(delimiterFromFileName("a.TSV")).toBe("\t");
    expect(delimiterFromFileName("a.csv")).toBe(",");
    expect(delimiterFromFileName("a.txt")).toBe("auto");
    expect(detectDelimiter("名前\t金額\n1,2,3")).toBe("\t");
    expect(detectDelimiter("名前,金額\tメモ,日付")).toBe(",");
    expect(detectDelimiter('"a\tb\tc",d\n')).toBe(",");
    expect(detectDelimiter("")).toBe(",");
  });
});
