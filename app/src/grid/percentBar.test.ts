import { describe, expect, it } from "vitest";
import { percentRatio } from "./percentBar";

describe("percentRatio", () => {
  it("% の表示から割合を求める（桁区切り・マイナスも）。% でなければ null", () => {
    expect(percentRatio("12.5%")).toBe(0.125);
    expect(percentRatio("1,250%")).toBe(12.5);
    expect(percentRatio("-3%")).toBe(-0.03);
    expect(percentRatio("0.125")).toBeNull();
    expect(percentRatio("%")).toBeNull();
    expect(percentRatio("")).toBeNull();
  });
});
