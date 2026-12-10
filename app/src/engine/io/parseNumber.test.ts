import { describe, expect, it } from "vitest";
import { numberParse, parseExponent, parseNumber, plainNumber, roundSignificant, roundSignificantText, trimRange } from "./parseNumber";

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
    // 有効数字15桁までなら、小数の桁はいくつでもよい
    ["0.00000000006674", 0.00000000006674],
    ["0.12345678912", 0.12345678912],
    ["1234.12345678901", 1234.12345678901],
    ["0.000000000012345678", 0.000000000012345678],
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

  // 有効数字は15桁まで（先頭の0と、小数の末尾の0は数えない）
  it.each(["0.30000000000000004", "1.000000000000001", "1234567890.123456", "123456789012345.6", "0.00000000001234567890123456"])(
    "%s は有効数字が15桁を超えるので、数値として読まない",
    (input) => {
      expect(parse(input)).toBeNaN();
    },
  );

  it("通貨（currency）は、小数10桁までの決まりのまま", () => {
    const currency = (s: string) => parseNumber(s, 0, s.length, false, false, true);
    expect(currency("0.1234567891")).toBe(0.1234567891);
    expect(currency("0.12345678912")).toBeNaN();
    expect(currency("0.00000000006674")).toBeNaN();
    expect(parseNumber("0.12345678915", 0, 13, false, true, true)).toBe(0.1234567892);
  });

  it("ファイルを読むとき（round）は、桁の多い数を有効数字15桁に丸めて読み、丸めたことが分かる", () => {
    const read = (s: string) => {
      const n = parseNumber(s, 0, s.length, false, true);
      return [n, numberParse.rounded];
    };
    expect(read("0.30000000000000004")).toEqual([0.3, true]);
    expect(read("0.1234567891234565")).toEqual([0.123456789123457, true]);
    expect(read("-0.00000000001234567890123456")).toEqual([-0.0000000000123456789012346, true]);
    expect(read("1234567890.123456")).toEqual([1234567890.12346, true]);
    expect(read("999999999999999.5")).toEqual([1000000000000000, true]);
    expect(read("12.5")).toEqual([12.5, false]);
    // 整数の部分が15桁を超える数は、丸めずに読まない（テキストの列にする）
    expect(read("1234567890123456")).toEqual([NaN, false]);
  });

  it("roundSignificantText：文字のまま有効数字15桁に四捨五入する（指数の形も）", () => {
    expect(roundSignificantText("0.1234567890123455")).toBe(0.123456789012346);
    expect(roundSignificantText("6.6743000000000015e-11")).toBe(6.6743e-11);
    expect(roundSignificantText("-9.9999999999999999e20")).toBe(-1e21);
    expect(roundSignificantText("12.5")).toBe(12.5);
  });

  it("roundSignificant：計算の結果を有効数字15桁に丸める", () => {
    expect(roundSignificant(0.1 + 0.2)).toBe(0.3);
    expect(roundSignificant(1 / 3)).toBe(0.333333333333333);
    expect(roundSignificant(2 / 3)).toBe(0.666666666666667);
    expect(roundSignificant(-2 / 3)).toBe(-0.666666666666667);
    expect(roundSignificant(20 / 60 * 3000)).toBe(1000);
    expect(roundSignificant(6.674e-11 * 3)).toBe(2.0022e-10);
    expect(roundSignificant(1e-16)).toBe(1e-16);
    expect(Object.is(roundSignificant(-0), -0)).toBe(true);
    expect(roundSignificant(1200)).toBe(1200);
    expect(roundSignificant(123456789012345.67)).toBe(123456789012346);
    expect(roundSignificant(2 ** 60)).toBe(1.15292150460685e18);
    expect(roundSignificant(1.1 * 1.1)).toBe(1.21);
    expect(roundSignificant(99999.99999999999)).toBe(100000);
    // 速い道と文字にする道が同じ結果
    for (const v of [0.1 + 0.7, 1 / 7, 123.456 * 7.89, 1e-5 / 3, 99999.999999999995, 0.30000000000000004]) {
      expect(roundSignificant(v), String(v)).toBe(Number(v.toPrecision(15)));
    }
  });

  it("parseExponent：指数の形を読む。有効数字15桁と、指数 ±300 まで", () => {
    expect(parseExponent("6.674e-11")).toBe(6.674e-11);
    expect(parseExponent("1.5E+20")).toBe(1.5e20);
    expect(parseExponent("-2e3")).toBe(-2000);
    expect(parseExponent("0e5")).toBe(0);
    expect(parseExponent("1e300")).toBe(1e300);
    expect(parseExponent("1e301")).toBeNaN();
    expect(parseExponent("1e-301")).toBeNaN();
    expect(parseExponent("1.2345678901234567e5")).toBeNaN();
    expect(parseExponent("1.2345678901234567e5", true)).toBe(123456.789012346);
    for (const s of ["1e", "e5", "1.e5", ".5e5", "1e5.5", "12", "1,000e3", "2310009E13x"]) expect(parseExponent(s), s).toBeUndefined();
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
