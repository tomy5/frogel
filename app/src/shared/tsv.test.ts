import { describe, expect, it } from "vitest";
import { parseTsv, toTsv, transposeTsv } from "./tsv";

describe("toTsv", () => {
  it("タブと改行で区切り、特別な文字を含む値は引用符で囲む", () => {
    expect(toTsv([["a", "b"], ["1", ""]])).toBe("a\tb\n1\t");
    expect(toTsv([["タブ\tあり", "改行\nあり", 'say "hi"']])).toBe('"タブ\tあり"\t"改行\nあり"\t"say ""hi"""');
  });

  it("最後の行が空のセル1つだけなら、末尾に改行を足す（2列以上や、最後に値があるときは足さない）", () => {
    expect(toTsv([["a"], ["b"], [""]])).toBe("a\nb\n\n");
    expect(toTsv([[""]])).toBe("\n");
    expect(toTsv([["a"], [""], ["b"]])).toBe("a\n\nb");
    expect(toTsv([["a", ""], ["", ""]])).toBe("a\t\n\t");
    expect(toTsv([])).toBe("");
  });
});

describe("parseTsv", () => {
  it("Excel からコピーした形（CRLF、末尾の改行）を読む", () => {
    expect(parseTsv("日付\t金額\r\n2026/12/1\t1,200\r\n")).toEqual([
      ["日付", "金額"],
      ["2026/12/1", "1,200"],
    ]);
  });

  it("空の値と1つだけの値", () => {
    expect(parseTsv("\t\n")).toEqual([["", ""]]);
    expect(parseTsv("東京")).toEqual([["東京"]]);
    expect(parseTsv("")).toEqual([]);
  });

  it("引用符で囲んだ値の中のタブ・改行・引用符", () => {
    expect(parseTsv('"a\tb"\t"1行目\n2行目"\n"say ""hi"""\tx')).toEqual([
      ["a\tb", "1行目\n2行目"],
      ['say "hi"', "x"],
    ]);
  });

  it("途中に引用符がある値は、そのまま読む", () => {
    expect(parseTsv('5" ディスク\t"未完')).toEqual([['5" ディスク', '"未完']]);
  });

  it("toTsv と往復しても変わらない", () => {
    const rows = [
      ["a", "タブ\tあり", ""],
      ['"引用"', "改行\r\nあり", "最後"],
    ];
    expect(parseTsv(toTsv(rows))).toEqual(rows);
  });

  it("空のセルで終わる1列・空のセル1つも、toTsv と往復して行が減らない", () => {
    for (const rows of [[["a"], ["b"], [""]], [["a"], [""], [""]], [[""], [""]], [[""]], [["", ""]]]) {
      expect(parseTsv(toTsv(rows))).toEqual(rows);
    }
  });
});

describe("transposeTsv", () => {
  it("行と列を入れ替える", () => {
    expect(transposeTsv("a\tb\tc\n1\t2\t3")).toBe("a\t1\nb\t2\nc\t3");
  });
  it("1列なら1行になる", () => {
    expect(transposeTsv("1\n2\n3")).toBe("1\t2\t3");
  });
  it("改行・タブを含む値は囲んだまま保つ", () => {
    expect(transposeTsv('"x\ny"\tz')).toBe('"x\ny"\nz');
  });
  it("短い行は空の値で埋める", () => {
    expect(transposeTsv("a\tb\nc")).toBe("a\tc\nb\t");
  });
  it("最後が空の1行を入れ替えても、空のセルが抜けない", () => {
    expect(parseTsv(transposeTsv(toTsv([["a", "b", ""]])))).toEqual([["a"], ["b"], [""]]);
    expect(parseTsv(transposeTsv(toTsv([["a"], ["b"], [""]])))).toEqual([["a", "b", ""]]);
  });
  it("空なら空", () => {
    expect(transposeTsv("")).toBe("");
  });
});
