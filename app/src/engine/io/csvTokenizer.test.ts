import { describe, expect, it } from "vitest";
import { CsvSyntaxError, CsvTokenizer, type Delimiter } from "./csvTokenizer";

/** 直前の tokenize で、各行が空行と知らされたか */
let blanks: boolean[] = [];

/** テスト用：行の配列に組み立てる（本番のコードは行の配列を作らない） */
function tokenize(chunks: string[], delimiter: Delimiter = ","): string[][] {
  blanks = [];
  const rows: string[][] = [];
  let row: string[] = [];
  const t = new CsvTokenizer({
    field(col, text, start, end) {
      row[col] = text.slice(start, end);
    },
    endRow(fieldCount, blank) {
      expect(row.length).toBe(fieldCount);
      blanks.push(blank);
      rows.push(row);
      row = [];
    },
  }, delimiter);
  for (const c of chunks) t.push(c);
  t.end();
  return rows;
}

/** 文字列をあらゆる位置で2つに分けても、同じ結果になることを確かめる */
function expectAllSplits(input: string, expected: string[][], delimiter: Delimiter = ","): void {
  expect(tokenize([input], delimiter)).toEqual(expected);
  for (let k = 0; k <= input.length; k++) {
    expect(tokenize([input.slice(0, k), input.slice(k)], delimiter), `分割位置 ${k}`).toEqual(expected);
  }
}

describe("CsvTokenizer", () => {
  it("TSV はタブで区切り、カンマは値の一部。引用符で囲んだタブ・改行も読める。終わりのタブは空の項目", () => {
    expectAllSplits('a\tb,c\t"x\ty"\r\n1\t"2\n3"\t\r\n', [
      ["a", "b,c", "x\ty"],
      ["1", "2\n3", ""],
    ], "\t");
  });

  it("カンマと改行で区切る", () => {
    expectAllSplits("a,b,c\n1,2,3\n", [
      ["a", "b", "c"],
      ["1", "2", "3"],
    ]);
  });

  it("CRLF と CR だけの改行にも対応する", () => {
    expectAllSplits("a,b\r\n1,2\r3,4\r\n", [
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
    ]);
  });

  it("最後の行に改行がなくても読む", () => {
    expectAllSplits("a,b\n1,2", [
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("空の項目を空文字として読む", () => {
    expectAllSplits(",a,\n,,\n", [
      ["", "a", ""],
      ["", "", ""],
    ]);
  });

  it("最後がカンマで終わるとき、空の項目を足す", () => {
    expectAllSplits("a,b,", [["a", "b", ""]]);
  });

  it("引用符の中のカンマ・改行・エスケープされた引用符を扱う", () => {
    expectAllSplits('名前,メモ\n"山田, 太郎","1行目\r\n2行目"\n"say ""hi""",""\n', [
      ["名前", "メモ"],
      ["山田, 太郎", "1行目\r\n2行目"],
      ['say "hi"', ""],
    ]);
  });

  it("空行は項目が1つで空の行として渡し、空行であることを知らせる", () => {
    expectAllSplits("a\n\nb\n", [["a"], [""], ["b"]]);
    expect(blanks).toEqual([false, true, false]);
  });

  it("引用符だけの行やカンマだけの行は空行として扱わない", () => {
    tokenize(['""\n,\n']);
    expect(blanks).toEqual([false, false]);
  });

  it("多数のチャンクに分けて渡しても同じ結果になる", () => {
    const input = '日付,金額,メモ\n2026/12/01,"1,200","改行\nあり"\r\n2026/12/02,300,なし\n';
    const chunks = input.split("");
    expect(tokenize(chunks)).toEqual(tokenize([input]));
  });

  it("引用符が閉じられていなければエラーにする", () => {
    expect(() => tokenize(['a\n"abc'])).toThrow(CsvSyntaxError);
    try {
      tokenize(['a\n"abc']);
    } catch (e) {
      expect((e as CsvSyntaxError).record).toBe(1);
      expect((e as Error).message).toBe("引用符（\"）が閉じられていません");
    }
  });

  it("閉じ引用符のあとに余分な文字があればエラーにする", () => {
    expect(() => tokenize(['"ab"c,d\n'])).toThrow("引用符で囲んだ値のあとに、区切りのない文字があります");
  });
});
