import { describe, expect, it } from "vitest";
import { isNull } from "../store/column";
import { readRows, type Table } from "../store/table";
import { CsvLoadError, detectEncoding, loadCsv, tableNameFromFile } from "./csvLoader";
import { RAW_WINDOW, uniqueNames } from "./csvTableBuilder";

function load(input: string | Uint8Array): Promise<Table> {
  const blob = new Blob([input as string | Uint8Array<ArrayBuffer>]);
  return loadCsv(blob, { id: "t1", name: "テスト" });
}

/** 小さいチャンクで少しずつ渡す Blob（チャンクの境目の扱いを確かめる） */
function chunkedBlob(text: string, chunkSize: number): Blob {
  const bytes = new TextEncoder().encode(text);
  const parts: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) parts.push(bytes.slice(i, i + chunkSize));
  const blob = new Blob(parts as Uint8Array<ArrayBuffer>[]);
  // Blob.stream() のチャンクの大きさは実装次第なので、ここでは自分で区切って渡す
  Object.defineProperty(blob, "stream", {
    value: () =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const p of parts) controller.enqueue(p);
          controller.close();
        },
      }),
  });
  return blob;
}

const types = (t: Table) => t.columns.map((c) => c.data.type);
const names = (t: Table) => t.columns.map((c) => c.name);

describe("loadCsv", () => {
  it("見出しを列名にし、数値の列とテキストの列を見分ける", async () => {
    const t = await load("日付,支店,金額\n2026/12/01,東京,\"1,200\"\n2026/12/02,大阪,300\n");
    expect(names(t)).toEqual(["日付", "支店", "金額"]);
    expect(types(t)).toEqual(["text", "text", "number"]);
    expect(t.rowCount).toBe(2);
    expect(readRows(t, 0, 2)).toEqual([
      ["2026/12/01", "2026/12/02"],
      ["東京", "大阪"],
      ["1,200", "300"],
    ]);
  });

  it("空の項目は空値にし、項目が足りない行は残りを空値にする", async () => {
    const t = await load("a,b,c\n1,,x\n2\n");
    expect(t.rowCount).toBe(2);
    const [a, b, c] = t.columns.map((col) => col.data);
    expect(isNull(a!, 1)).toBe(false);
    expect(isNull(b!, 0)).toBe(true);
    expect(isNull(b!, 1)).toBe(true);
    expect(isNull(c!, 1)).toBe(true);
  });

  it("空行は読み飛ばす", async () => {
    const t = await load("a\n1\n\n2\n\n");
    expect(t.rowCount).toBe(2);
  });

  it("値が1つもない列はテキストの列にする", async () => {
    const t = await load("a,b\n1,\n2,\n");
    expect(types(t)).toEqual(["number", "text"]);
  });

  it("先頭が0のコードはテキストとして元の表記のまま残す", async () => {
    const t = await load("コード\n007\n120\n");
    expect(types(t)).toEqual(["text"]);
    expect(readRows(t, 0, 2)).toEqual([["007", "120"]]);
  });

  it(`先頭${RAW_WINDOW}行より後で数値でない値が出たら、テキストとして読み直し、元の表記を保つ`, async () => {
    const rows = Array.from({ length: RAW_WINDOW + 10 }, (_, i) => `"1,${String(i % 1000).padStart(3, "0")}",${i}`);
    rows.push("不明,9999");
    const t = await load(`金額,番号\n${rows.join("\n")}\n`);
    expect(types(t)).toEqual(["text", "number"]);
    expect(readRows(t, 0, 1)).toEqual([["1,000"], ["0"]]);
    expect(readRows(t, RAW_WINDOW + 10, 1)).toEqual([["不明"], ["9,999"]]);
  });

  it("先頭の行のうちに数値でない値が出たら、切り替える前の値と空値をそのまま保ってテキストにする", async () => {
    const t = await load('a\n"1,200"\n\n""\nabc\n');
    expect(types(t)).toEqual(["text"]);
    expect(t.rowCount).toBe(3);
    expect(readRows(t, 0, 3)).toEqual([["1,200", "", "abc"]]);
    expect(isNull(t.columns[0]!.data, 1)).toBe(true);
  });

  it("見出しの空欄と重複に名前を付ける", async () => {
    const t = await load("金額,,金額\n1,2,3\n");
    expect(names(t)).toEqual(["金額", "列2", "金額 (2)"]);
  });

  it("見出しより項目が多い行はエラーにする（空の項目だけなら無視する）", async () => {
    await expect(load("a,b\n1,2,\n3,4\n")).resolves.toBeDefined();
    await expect(load("a,b\n1,2\n3,4,5\n")).rejects.toThrow(
      new CsvLoadError("2行目：列の数が見出しより多いため読み込めません（見出しは2列）"),
    );
  });

  it("引用符が閉じられていなければ、行番号を付けてエラーにする", async () => {
    await expect(load('a\n1\n"abc\n')).rejects.toThrow(
      new CsvLoadError("2行目：引用符（\"）が閉じられていません"),
    );
  });

  it("空のファイルはエラーにする", async () => {
    await expect(load("")).rejects.toThrow(new CsvLoadError("CSVファイルが空です"));
  });

  it("チャンクの境目で文字や項目が分かれても同じ結果になる", async () => {
    const text = '日付,支店,金額,メモ\r\n2026/12/01,東京,1200,"改行\nあり"\r\n2026/12/02,名古屋,-3.5,"""引用"""\r\n';
    const whole = await load(text);
    for (const size of [1, 2, 3, 5, 7]) {
      const t = await loadCsv(chunkedBlob(text, size), { id: "t1", name: "テスト" });
      expect(readRows(t, 0, 2), `チャンク ${size} バイト`).toEqual(readRows(whole, 0, 2));
    }
  });

  it("UTF-8 の BOM を取り除く", async () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("名前\n東京\n")]);
    const t = await load(bytes);
    expect(names(t)).toEqual(["名前"]);
  });

  it("Shift_JIS のファイルを読む", async () => {
    // "名前,値\r\n東京,1\r\n" を Shift_JIS で表したもの
    const bytes = new Uint8Array([
      0x96, 0xbc, 0x91, 0x4f, 0x2c, 0x92, 0x6c, 0x0d, 0x0a, 0x93, 0x8c, 0x8b, 0x9e, 0x2c, 0x31, 0x0d, 0x0a,
    ]);
    const t = await load(bytes);
    expect(names(t)).toEqual(["名前", "値"]);
    expect(readRows(t, 0, 1)).toEqual([["東京"], ["1"]]);
  });

  it("進み具合を知らせ、最後に全体の大きさを知らせる", async () => {
    const calls: [number, number][] = [];
    const blob = new Blob(["a\n1\n"]);
    await loadCsv(blob, { id: "t1", name: "テスト", onProgress: (l, t) => calls.push([l, t]) });
    expect(calls.at(-1)).toEqual([blob.size, blob.size]);
  });
});

describe("detectEncoding", () => {
  it("BOM と UTF-8 として正しいかで判別する", () => {
    expect(detectEncoding(new Uint8Array([0xef, 0xbb, 0xbf, 0x41]))).toBe("utf-8");
    expect(detectEncoding(new Uint8Array([0xff, 0xfe, 0x41, 0x00]))).toBe("utf-16le");
    expect(detectEncoding(new TextEncoder().encode("東京"))).toBe("utf-8");
    expect(detectEncoding(new Uint8Array([0x93, 0x8c, 0x8b, 0x9e]))).toBe("shift_jis");
  });

  it("末尾で文字が途中で切れていても UTF-8 と判別する", () => {
    const bytes = new TextEncoder().encode("東京");
    expect(detectEncoding(bytes.slice(0, 4))).toBe("utf-8");
  });
});

describe("uniqueNames / tableNameFromFile", () => {
  it("名前を整える", () => {
    expect(uniqueNames(["a", "a", "a"])).toEqual(["a", "a (2)", "a (3)"]);
    expect(tableNameFromFile("売上2026.csv")).toBe("売上2026");
    expect(tableNameFromFile(".csv")).toBe("無題");
  });
});
