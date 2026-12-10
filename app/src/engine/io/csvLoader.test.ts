import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnType } from "../../shared/schema";
import type { ImportColumnSpec } from "../../shared/protocol";
import type { Table } from "../store/table";
import { CsvLoadError, detectEncoding, importCsv, PREVIEW_ROWS, previewCsv, tableNameFromFile } from "./csvLoader";
import { uniqueNames } from "./csvSinks";

const ctx = { currentYear: 2026 };

function blobOf(input: string | Uint8Array): Blob {
  return new Blob([input as string | Uint8Array<ArrayBuffer>]);
}

/** 小さいチャンクで少しずつ渡す Blob（チャンクの境目の扱いを確かめる） */
function chunkedBlob(text: string, chunkSize: number): Blob {
  const bytes = new TextEncoder().encode(text);
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) parts.push(bytes.slice(i, i + chunkSize));
  const blob = new Blob(parts);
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

/** 見本で推定した型のまま読み込む */
async function load(input: string | Uint8Array | Blob, override: Partial<Record<number, ColumnType>> = {}) {
  const blob = input instanceof Blob ? input : blobOf(input);
  const preview = await previewCsv(blob, ctx);
  const specs: ImportColumnSpec[] = preview.columns.map((c, i) => {
    const type = override[i] ?? c.type;
    return type === c.type ? { type, format: c.format, options: c.options } : { type };
  });
  return importCsv(blob, specs, { id: "t1", name: "テスト", ctx });
}

const names = (t: Table) => t.columns.map((c) => c.meta.name);
const types = (t: Table) => t.columns.map((c) => c.meta.type);
const all = (t: Table) => t.readRows(0, t.rowCount);

/** ブラウザと同じく 64KB ずつ読まれる Blob（Node では1つの部品を1かたまりで読むため、部品に分けておく） */
function chunked(bytes: Uint8Array): Blob {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (let i = 0; i < bytes.length; i += 65536) parts.push(bytes.slice(i, i + 65536));
  return new Blob(parts);
}

describe("previewCsv", () => {
  it("見出しを列名にし、先頭の行から型を推定して見本の値を返す", async () => {
    const preview = await previewCsv(
      blobOf("日付,支店,金額,済\n2026/12/01,東京,\"¥1,200\",はい\n2026/12/02,大阪,¥300,いいえ\n2026/12/03,東京,¥80,はい\n2026/12/04,東京,¥10,はい\n"),
      ctx,
    );
    expect(preview.encoding).toBe("UTF-8");
    expect(preview.rowsScanned).toBe(4);
    expect(preview.columns.map((c) => [c.name, c.type])).toEqual([
      ["日付", "date"],
      ["支店", "choice"],
      ["金額", "currency"],
      ["済", "boolean"],
    ]);
    expect(preview.columns[1]!.options.map((o) => o.label)).toEqual(["東京", "大阪"]);
    expect(preview.columns[2]!.samples).toEqual(["¥1,200", "¥300", "¥80"]);
  });

  it(`先頭 ${PREVIEW_ROWS} 行だけを見る`, async () => {
    const rows = Array.from({ length: PREVIEW_ROWS + 500 }, (_, i) => String(i)).join("\n");
    const preview = await previewCsv(blobOf(`番号\n${rows}\n不明\n`), ctx);
    expect(preview.rowsScanned).toBe(PREVIEW_ROWS);
    expect(preview.columns[0]!.type).toBe("number");
  });

  it("空のファイルはエラーにする", async () => {
    await expect(previewCsv(blobOf(""), ctx)).rejects.toThrow(new CsvLoadError("CSVファイルが空です"));
  });

  it("見出しより項目が多い行はエラーにする", async () => {
    await expect(previewCsv(blobOf("a,b\n1,2\n3,4,5\n"), ctx)).rejects.toThrow(
      new CsvLoadError("2行目：列の数が見出しより多いため読み込めません（見出しは2列）"),
    );
  });
});

describe("importCsv", () => {
  it("型ごとに値を読み、表示できる", async () => {
    const { table, failures } = await load(
      "日付,支店,金額,済,メモ\n2026/12/01,東京,\"¥1,200\",はい,急ぎ\n2026/12/02,大阪,¥300,いいえ,\n2026/12/03,東京,¥80,はい,\n2026/12/04,東京,¥10,はい,\n",
    );
    expect(failures).toEqual([]);
    expect(types(table)).toEqual(["date", "choice", "currency", "boolean", "text"]);
    expect(table.rowCount).toBe(4);
    expect(table.readRows(0, 2)).toEqual([
      ["2026-12-01", "2026-12-02"],
      ["東京", "大阪"],
      ["¥1,200", "¥300"],
      ["TRUE", "FALSE"],
      ["急ぎ", ""],
    ]);
  });

  it("型に合わない値は空値にし、列ごとの件数と例（行番号付き）を返す", async () => {
    const rows = Array.from({ length: PREVIEW_ROWS + 10 }, (_, i) => `${i},2026/1/1`);
    rows.push("不明,あした", "9999,2026/2/30");
    const { table, failures } = await load(`番号,日付\n${rows.join("\n")}\n`);
    expect(types(table)).toEqual(["number", "date"]);
    expect(failures).toEqual([
      { columnName: "番号", type: "number", count: 1, examples: [{ row: PREVIEW_ROWS + 11, value: "不明" }] },
      {
        columnName: "日付",
        type: "date",
        count: 2,
        examples: [
          { row: PREVIEW_ROWS + 11, value: "あした" },
          { row: PREVIEW_ROWS + 12, value: "2026/2/30" },
        ],
      },
    ]);
    expect(table.readRows(PREVIEW_ROWS + 10, 1)).toEqual([[""], [""]]);
  });

  it("選択肢にない値は、選択肢に足して読む", async () => {
    const lines = ["状態", ...Array(10).fill("完了"), "対応中", "完了", "保留"];
    const blob = blobOf(lines.join("\n") + "\n");
    const preview = await previewCsv(blob, ctx);
    const spec: ImportColumnSpec = { type: "choice", format: DEFAULT_FORMAT, options: preview.columns[0]!.options.slice(0, 1) };
    const { table, failures } = await importCsv(blob, [spec], { id: "t1", name: "x", ctx });
    expect(failures).toEqual([]);
    expect(table.columns[0]!.meta.options.map((o) => o.label)).toEqual(["完了", "対応中", "保留"]);
    expect(all(table)[0]!.slice(-3)).toEqual(["対応中", "完了", "保留"]);
  });

  it("推定と違う型を選んだら、その型で読む（コードを数値にすると先頭の0は消える）", async () => {
    const { table } = await load("コード\n007\n120\n", { 0: "number" });
    expect(types(table)).toEqual(["number"]);
    expect(all(table)).toEqual([["7", "120"]]);
  });

  it("整数の部分が15桁を超える数の列は、0 に化けないようテキストの列として読む（カード番号・長い ID など）", async () => {
    const { table } = await load("ID,金額\n1234567890123456,100\n9876543210987654321,200\n");
    expect(types(table)).toEqual(["text", "number"]);
    expect(all(table)).toEqual([
      ["1234567890123456", "9876543210987654321"],
      ["100", "200"],
    ]);
  });

  it("ミリ秒付きの日時は日時の列として読み、ミリ秒より細かい時刻の列は切り捨てないようテキストの列として読む", async () => {
    const { table } = await load("ログ,計測\n2026-12-05 09:05:07.250,2026-12-05 09:05:07.123456\n2026-12-05T09:05:08.5,2026-12-05 09:05:08.000001\n");
    expect(types(table)).toEqual(["datetime", "text"]);
    const log = table.columns[0]!.data;
    expect(log.get(table.slot(1)) as number).toBe((log.get(table.slot(0)) as number) + 1250);
    expect(all(table)[1]).toEqual(["2026-12-05 09:05:07.123456", "2026-12-05 09:05:08.000001"]);
  });

  it("日時の列は、秒やミリ秒の入った値があれば、それが見える表示の形で開く", async () => {
    const { table } = await load("分まで,秒,ミリ秒\n2026-12-05 09:05,2026-12-05 09:05,2026-12-05 09:05\n2026-12-05 09:06,2026-12-05 09:06:30,2026-12-05 09:06:30.5\n");
    expect(types(table)).toEqual(["datetime", "datetime", "datetime"]);
    expect(table.columns.map((c) => c.meta.format.datetimePattern)).toEqual(["yyyy-MM-dd HH:mm", "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd HH:mm:ss.SSS"]);
    expect(all(table)[2]).toEqual(["2026-12-05 09:05:00.000", "2026-12-05 09:06:30.500"]);
  });

  it("指数の形の値は、部品番号などを数に化けさせないようテキストの列として読む。小さな数は有効数字15桁まで数値で読み、指数の形で見せる", async () => {
    const { table } = await load("部品,定数,割合\n2310009E13,0.00000000006674,0.333333333333333\n6.674e-11,0.0000000000123,0.5\n");
    expect(types(table)).toEqual(["text", "number", "number"]);
    expect(all(table)[0]).toEqual(["2310009E13", "6.674e-11"]);
    expect(all(table)[1]).toEqual(["6.674E-11", "1.230E-11"]);
    expect(table.autoExponent(table.columns[1]!)).toBe(true);
    // 1/3 のような普通の大きさの数は、小数が多くても指数にしない（小数10桁で見せる）
    expect(table.autoExponent(table.columns[2]!)).toBe(false);
    expect(all(table)[2]).toEqual(["0.3333333333", "0.5000000000"]);
  });

  it("テキストの列は元の表記のまま残す（先頭が0のコード）", async () => {
    const { table } = await load("コード\n007\n120\n");
    expect(types(table)).toEqual(["text"]);
    expect(all(table)).toEqual([["007", "120"]]);
  });

  it("空の項目は空値にし、項目が足りない行は残りを空値にする", async () => {
    const { table } = await load("a,b,c\n1,,x\n2\n");
    expect(table.rowCount).toBe(2);
    const [a, b, c] = table.columns.map((col) => col.data);
    expect(a!.isNull(table.slot(1))).toBe(false);
    expect(b!.isNull(table.slot(0))).toBe(true);
    expect(c!.isNull(table.slot(1))).toBe(true);
  });

  it("空行は読み飛ばし、引用符だけの行は空値の行として残す", async () => {
    const { table } = await load('a\n1\n\n""\n2\n\n');
    expect(table.rowCount).toBe(3);
  });

  it("見出しの空欄と重複に名前を付ける", async () => {
    const { table } = await load("金額,,金額\n1,2,3\n");
    expect(names(table)).toEqual(["金額", "列2", "金額 (2)"]);
  });

  it("見出しより項目が多い行はエラーにする（空の項目だけなら無視する）", async () => {
    await expect(load("a,b\n1,2,\n3,4\n")).resolves.toBeDefined();
    const blob = blobOf("a,b\n1,2\n3,4,5\n");
    await expect(importCsv(blob, [{ type: "number" }, { type: "number" }], { id: "t", name: "x", ctx })).rejects.toThrow(
      new CsvLoadError("2行目：列の数が見出しより多いため読み込めません（見出しは2列）"),
    );
  });

  it("引用符が閉じられていなければ、行番号を付けてエラーにする", async () => {
    await expect(load('a\n1\n"abc\n')).rejects.toThrow(new CsvLoadError("2行目：引用符（\"）が閉じられていません"));
  });

  it("チャンクの境目で文字や項目が分かれても同じ結果になる", async () => {
    const text = '日付,支店,金額,メモ\r\n2026/12/01,東京,1200,"改行\nあり"\r\n2026/12/02,名古屋,-3.5,"""引用"""\r\n';
    const whole = all((await load(text)).table);
    for (const size of [1, 2, 3, 5, 7]) {
      const { table } = await load(chunkedBlob(text, size));
      expect(all(table), `チャンク ${size} バイト`).toEqual(whole);
    }
  });

  it("UTF-8 の BOM を取り除く", async () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("名前\n東京\n")]);
    const { table } = await load(bytes);
    expect(names(table)).toEqual(["名前"]);
  });

  it("Shift_JIS のファイルを読む", async () => {
    // "名前,値\r\n東京,1\r\n" を Shift_JIS で表したもの
    const bytes = new Uint8Array([
      0x96, 0xbc, 0x91, 0x4f, 0x2c, 0x92, 0x6c, 0x0d, 0x0a, 0x93, 0x8c, 0x8b, 0x9e, 0x2c, 0x31, 0x0d, 0x0a,
    ]);
    expect((await previewCsv(blobOf(bytes), ctx)).encoding).toBe("Shift_JIS");
    const { table } = await load(bytes);
    expect(names(table)).toEqual(["名前", "値"]);
    expect(all(table)).toEqual([["東京"], ["1"]]);
  });

  it("先頭が ASCII だけで、あとに日本語のある Shift_JIS のファイルは、先頭から Shift_JIS で読み直す", async () => {
    // 10万行の ASCII のあとに、Shift_JIS の「あ,3」（最初に読むかたまりには日本語が入らない）
    const head = new TextEncoder().encode("a,b\n" + "1,2\n".repeat(100_000));
    const bytes = new Uint8Array([...head, 0x82, 0xa0, 0x2c, 0x33, 0x0a]);
    const preview = await previewCsv(chunked(bytes), ctx);
    expect(preview.columns.map((c) => c.name)).toEqual(["a", "b"]);
    const { table } = await importCsv(chunked(bytes), [{ type: "text" }, { type: "number" }], { id: "t", name: "x", ctx });
    expect(table.rowCount).toBe(100_001);
    expect(all(table).map((c) => c.at(-1))).toEqual(["あ", "3"]);
  });

  it("UTF-8 の日本語を読んだあとで壊れたバイトがあれば、Shift_JIS で読み直さず、読めないと知らせる", async () => {
    const head = new TextEncoder().encode("名前\n" + "東京\n".repeat(50_000));
    const bytes = new Uint8Array([...head, 0xff, 0x0a]);
    await expect(importCsv(chunked(bytes), [{ type: "text" }], { id: "t", name: "x", ctx })).rejects.toThrow(CsvLoadError);
  });

  it("CSV の書き方の誤りは、文字コードを変えて読み直さない", async () => {
    const bytes = new TextEncoder().encode("a\n" + "1\n".repeat(100_000) + '"abc\n');
    await expect(importCsv(chunked(bytes), [{ type: "text" }], { id: "t", name: "x", ctx })).rejects.toThrow(/閉じ/);
  });

  it("進み具合を知らせ、最後に全体の大きさを知らせる", async () => {
    const calls: [number, number][] = [];
    const blob = blobOf("a\n1\n");
    await importCsv(blob, [{ type: "number" }], { id: "t", name: "x", ctx, onProgress: (l, t) => calls.push([l, t]) });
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

describe("値がひとつもない列", () => {
  it("型がまだ決まっていない列にする（見出しが空欄で名前が「列N」の列は除く）", async () => {
    const { table } = await load("商品,金額,,備考\nりんご,,,\nみかん,,,メモ\n");
    expect(names(table)).toEqual(["商品", "金額", "列3", "備考"]);
    expect(table.columns.map((c) => c.meta.autoType === true)).toEqual([false, true, false, false]);
    expect(table.info().undecided).toEqual([table.columns[1]!.meta.id]);
  });
});
