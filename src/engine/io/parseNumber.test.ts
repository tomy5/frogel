import { describe, expect, it } from "vitest";
import { parseNumber, trimRange } from "./parseNumber";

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
    ["9007199254740993", 9007199254740993],
    ["1234567890123456", 1234567890123456],
  ])("%s は数値 %d として読む", (input, expected) => {
    expect(parse(input)).toBe(expected);
  });

  it.each(["007", "0120", "00", "1,23", "12,3456", ",123", "1,,234", ".5", "1.", "1e5", "¥1,200", "12a", "-", "1-2", "1.2.3", "東京"])(
    "%s は数値として読まない",
    (input) => {
      expect(parse(input)).toBeNaN();
    },
  );

  it("文字列の一部の範囲だけを読む", () => {
    expect(parseNumber("a,1234,b", 2, 6)).toBe(1234);
  });
});
