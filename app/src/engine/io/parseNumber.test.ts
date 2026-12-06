import { describe, expect, it } from "vitest";
import { numberParse, parseNumber, plainNumber, roundFraction, trimRange } from "./parseNumber";

function parse(s: string): number {
  const [start, end] = trimRange(s, 0, s.length);
  return parseNumber(s, start, end);
}

describe("parseNumber", () => {
  it.each([
    ["0", 0],
    ["1234", 1234],
    ["-12", -12],
    ["12.5", 12.5],
    ["-0.25", -0.25],
    ["0.1", 0.1],
    ["1,234", 1234],
    ["1,234,567.89", 1234567.89],
    ["  42 ", 42],
    ["　100　", 100],
    ["999999999999999", 999999999999999],
    ["-123,456,789,012,345", -123456789012345],
    ["0.1234567891", 0.1234567891],
    ["12345.1234567891", 12345.1234567891],
    ["0.0000012345", 0.0000012345],
    ["1.5000000000000000", 1.5],
  ])("%s は数値 %d として読む", (input, expected) => {
    expect(parse(input)).toBe(expected);
  });

  it.each(["007", "0120", "00", "1,23", "12,3456", ",123", "1,,234", ".5", "1.", "1e5", "¥1,200", "12a", "-", "1-2", "1.2.3", "東京"])(
    "%s は数値として読まない",
    (input) => {
      expect(parse(input)).toBeNaN();
    },
  );

  // 整数の部分が15桁を超える数は、下の桁が 0 に変わってしまうので読まない（番号やコードはテキストの列で持つ）
  it.each(["1234567890123456", "9007199254740993", "12345678901234567890", "-1,234,567,890,123,456", "1000000000000000.5"])(
    "%s は整数の部分が15桁を超えるので、数値として読まない",
    (input) => {
      expect(parse(input)).toBeNaN();
    },
  );

  // 小数は10桁まで、整数と小数を合わせて15桁まで（先頭の0と、小数の末尾の0は数えない）
  it.each(["0.12345678912", "0.30000000000000004", "1.00000000001", "1234567890.123456", "123456789012345.6", "0.000000000012345678"])(
    "%s は桁が多いので、数値として読まない",
    (input) => {
      expect(parse(input)).toBeNaN();
    },
  );

  it("ファイルを読むとき（round）は、桁の多い数を小数10桁に丸めて読み、丸めたことが分かる", () => {
    const read = (s: string) => {
      const n = parseNumber(s, 0, s.length, false, true);
      return [n, numberParse.rounded];
    };
    expect(read("0.30000000000000004")).toEqual([0.3, true]);
    expect(read("0.12345678915")).toEqual([0.1234567892, true]);
    expect(read("-0.00000000001")).toEqual([0, true]);
    expect(read("1234567890.123456")).toEqual([1234567890.123456, true]);
    expect(read("12.5")).toEqual([12.5, false]);
    // 整数の部分が15桁を超える数は、丸めずに読まない（テキストの列にする）
    expect(read("1234567890123456")).toEqual([NaN, false]);
  });

  it("roundFraction：計算の結果を小数10桁に四捨五入する", () => {
    expect(roundFraction(0.1 + 0.2)).toBe(0.3);
    expect(roundFraction(1 / 3)).toBe(0.3333333333);
    expect(roundFraction(2 / 3)).toBe(0.6666666667);
    expect(roundFraction(-2 / 3)).toBe(-0.6666666667);
    expect(roundFraction(1e-16)).toBe(0);
    expect(Object.is(roundFraction(-1e-16), 0)).toBe(true);
    expect(roundFraction(0.00000000005)).toBe(0.0000000001);
    expect(roundFraction(1200)).toBe(1200);
  });

  it("先頭の0は桁に数えない（人が入力した値のとき）", () => {
    expect(parseNumber("000123456789012345", 0, 18, true)).toBe(123456789012345);
    expect(parseNumber("0001234567890123456", 0, 19, true)).toBeNaN();
  });

  it("文字列の一部の範囲だけを読む", () => {
    expect(parseNumber("a,1234,b", 2, 6)).toBe(1234);
  });
});

describe("plainNumber", () => {
  it("指数の形にせず、読み直せる10進数にする", () => {
    expect(plainNumber(1200)).toBe("1200");
    expect(plainNumber(1e21)).toBe("1000000000000000000000");
    expect(plainNumber(1e-7)).toBe("0.0000001");
  });
});
