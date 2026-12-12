// 同じファイルなら、どこで分かれて読まれても同じ結果になること（文字コード・区切り文字・値・エラー）を確かめる。
import { describe, expect, it } from "vitest";
import { randomInt, randomText, seededRandom, splitBlob } from "../testing";
import { READ_BLOCK_BYTES, importCsv, previewCsv, type DelimiterChoice } from "./csvLoader";

const ctx = { currentYear: 2026 };
const utf8 = (s: string) => new TextEncoder().encode(s);
const utf16 = (s: string, littleEndian: boolean) => {
  const view = new DataView(new ArrayBuffer(s.length * 2));
  for (let i = 0; i < s.length; i++) view.setUint16(i * 2, s.charCodeAt(i), littleEndian);
  return new Uint8Array(view.buffer);
};

/** 読んだ結果（文字コードと、見出しと行）。読めなければエラーの文 */
async function parse(blob: Blob, delimiter: DelimiterChoice = "auto"): Promise<unknown> {
  try {
    const { encoding, columns } = await previewCsv(blob, ctx, delimiter);
    const { table } = await importCsv(blob, columns.map(() => ({ type: "text" as const })), { id: "t", name: "x", ctx, delimiter });
    const rows = Array.from({ length: table.rowCount }, (_, r) => table.columns.map((c) => (c.data.isNull(r) ? null : c.data.get(r))));
    return { encoding, rows: [columns.map((c) => c.name), ...rows] };
  } catch (e) {
    return `エラー：${(e as Error).message}`;
  }
}

/** 2つに分けるすべての位置と、1バイトずつに分けたときで、分けないときと同じ結果になる */
async function expectSameAtEverySplit(bytes: Uint8Array): Promise<unknown> {
  const whole = await parse(splitBlob(bytes, []));
  for (let i = 1; i < bytes.length; i++) expect(await parse(splitBlob(bytes, [i])), `${i} バイト目で分けたとき`).toEqual(whole);
  expect(await parse(splitBlob(bytes, [...bytes.keys()])), "1バイトずつに分けたとき").toEqual(whole);
  return whole;
}

const UNREADABLE = expect.stringContaining("文字コードを判別できませんでした");

describe("文字コードの判定は、分かれる位置で変わらない", () => {
  const cases: [string, Uint8Array, unknown][] = [
    ["ASCII だけ", utf8("a,b\n1,2\n"), { encoding: "UTF-8", rows: [["a", "b"], ["1", "2"]] }],
    ["UTF-8（2〜4バイトの文字）", utf8("名,値\n東京,é😀\n"), { encoding: "UTF-8", rows: [["名", "値"], ["東京", "é😀"]] }],
    ["UTF-8（BOM 付き）", utf8("﻿名,値\n東京,1\n"), { encoding: "UTF-8", rows: [["名", "値"], ["東京", "1"]] }],
    ["UTF-16LE", utf16("﻿A\tB\r\nあ\t1\r\n", true), { encoding: "UTF-16", rows: [["A", "B"], ["あ", "1"]] }],
    ["UTF-16BE", utf16("﻿A\tB\r\nあ\t1\r\n", false), { encoding: "UTF-16", rows: [["A", "B"], ["あ", "1"]] }],
    ["Shift_JIS", Uint8Array.of(0x41, 0x0a, 0x93, 0x8c, 0x8b, 0x9e, 0x0a), { encoding: "Shift_JIS", rows: [["A"], ["東京"]] }],
    // 始まりの2バイトが UTF-8 の文字としても読める Shift_JIS
    ["Shift_JIS（ﾂあ）", Uint8Array.of(0x41, 0x0a, 0xc2, 0x82, 0xa0, 0x0a), { encoding: "Shift_JIS", rows: [["A"], ["ﾂあ"]] }],
    ["Shift_JIS（ﾃｽﾄ）", Uint8Array.of(0x41, 0x0a, 0xc3, 0xbd, 0xc4, 0x0a), { encoding: "Shift_JIS", rows: [["A"], ["ﾃｽﾄ"]] }],
    ["最後の文字が途中で切れた UTF-8", Uint8Array.of(0x41, 0x0a, 0xe3, 0x81), UNREADABLE],
    ["どちらとしても読めないバイト", Uint8Array.of(...utf8("A\n東京\n"), 0xff, 0x0a), UNREADABLE],
  ];
  it.each(cases)("%s", async (_, bytes, expected) => {
    expect(await expectSameAtEverySplit(bytes)).toEqual(expected);
  });

  // 文字コードは先頭の 64KB で決めるので、その境目の前後に最初の日本語が来るファイルも確かめる
  describe("最初の日本語が、先頭の 64KB の境目にかかる", () => {
    const SJIS = [0xc2, 0x82, 0xa0, 0x0a];
    const UTF8 = [...utf8("東京\n")];
    const padded = (length: number, tail: number[]) => Uint8Array.from([...utf8("a\n"), ...new Uint8Array(length - 3).fill(0x31), 0x0a, ...tail]);
    it.each([-4, -3, -2, -1, 0, 1])("境目から %i バイトの所で始まる", async (offset) => {
      const sjis = padded(READ_BLOCK_BYTES + offset, SJIS);
      const whole = (await parse(splitBlob(sjis, []))) as { encoding: string; rows: string[][] };
      expect([whole.rows.length, whole.rows.at(-1)]).toEqual([3, ["ﾂあ"]]);
      // UTF-8 の日本語を読めたあとで壊れていれば、Shift_JIS として読まない
      const broken = padded(READ_BLOCK_BYTES + offset, [...UTF8, ...new Uint8Array(READ_BLOCK_BYTES).fill(0x31), 0xff, 0x0a]);
      expect(await parse(splitBlob(broken, []))).toEqual(UNREADABLE);
      for (const cut of [1, 1000, READ_BLOCK_BYTES - 1, READ_BLOCK_BYTES, READ_BLOCK_BYTES + 1]) {
        expect(await parse(splitBlob(sjis, [cut]))).toEqual(whole);
        expect(await parse(splitBlob(broken, [cut]))).toEqual(UNREADABLE);
      }
    });
  });
});

describe("区切り文字の判定は、分かれる位置で変わらない", () => {
  const cases: [string, string, unknown][] = [
    ["タブ区切り", "name\tvalue\nA\tB\n", [["name", "value"], ["A", "B"]]],
    ["カンマ区切り", "name,value\r\nA,B\r\n", [["name", "value"], ["A", "B"]]],
    ["見出しの引用符の中にカンマ", '"a,b,c"\tv\nA\tB\n', [["a,b,c", "v"], ["A", "B"]]],
    ["見出しの引用符の中にタブ", '"a\tb\tc",v\nA,B\n', [["a\tb\tc", "v"], ["A", "B"]]],
    ["見出しの引用符の中に改行と引用符", '"a\r\n""b"""\tv\r\nA\tB\r\n', [['a\r\n"b"', "v"], ["A", "B"]]],
    ["BOM 付き", "﻿name\tvalue\nA\tB\n", [["name", "value"], ["A", "B"]]],
    ["1列だけ", "name\nA\n", [["name"], ["A"]]],
  ];
  it.each(cases)("%s", async (_, text, rows) => {
    expect(await expectSameAtEverySplit(utf8(text))).toEqual({ encoding: "UTF-8", rows });
  });

  it("空のファイル・閉じていない引用符は、どこで分かれても同じエラーにする", async () => {
    expect(await expectSameAtEverySplit(utf8(""))).toEqual("エラー：CSVファイルが空です");
    expect(await expectSameAtEverySplit(utf8('a\tb\n"1\t2\n'))).toEqual(expect.stringContaining("閉じ"));
  });

  it("見出しの行が 64KB より長くても読める（先頭の 64KB に入っている分で決める）", async () => {
    const names = Array.from({ length: 12_000 }, (_, i) => `列${i}`);
    const bytes = utf8(`${names.join("\t")}\n${names.map((_, i) => i).join("\t")}\n`);
    expect(bytes.length).toBeGreaterThan(READ_BLOCK_BYTES * 1.5);
    for (const cuts of [[], [3], [READ_BLOCK_BYTES + 1]]) {
      expect((await previewCsv(splitBlob(bytes, cuts), ctx, "auto")).columns.map((c) => c.name)).toEqual(names);
    }
  });

  it("拡張子などで決めた区切り文字は、中身から決め直さない", async () => {
    expect(await parse(splitBlob(utf8("a\tb\tc,d\n1,2\n"), [2]), ",")).toMatchObject({ rows: [["a\tb\tc", "d"], ["1", "2"]] });
  });
});

describe("乱数で作った CSV を、乱数の位置で分ける", () => {
  it.each(Array.from({ length: 60 }, (_, i) => i + 1))("種 %i", async (seed) => {
    const random = seededRandom(seed);
    const delimiter = random() < 0.5 ? "," : "\t";
    const width = 1 + randomInt(random, 3);
    // 半分は、正しくない書き方（引用符の付け忘れなど）の混ざったもの
    const broken = random() < 0.5;
    const cell = () => {
      const s = randomText(random, 4);
      return broken ? s : `"${s.replaceAll('"', '""')}"`;
    };
    const lines = Array.from({ length: 6 }, () => Array.from({ length: width }, cell).join(delimiter));
    const bytes = utf8(lines.join("\r\n"));
    const whole = await parse(splitBlob(bytes, []));
    for (let n = 0; n < 8; n++) {
      const cuts = Array.from({ length: 1 + randomInt(random, 6) }, () => randomInt(random, bytes.length + 1)).sort((a, b) => a - b);
      expect(await parse(splitBlob(bytes, cuts)), `分けた位置 ${cuts.join(",")}`).toEqual(whole);
    }
  });
});
