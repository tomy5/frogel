import { describe, expect, it } from "vitest";
import { ELLIPSIS, TextFitter, fitText, fontSize } from "./ellipsis";

// 1文字を幅 10 として測る（「…」も 10）
const measure = (s: string) => Array.from(s).length * 10;

describe("fitText", () => {
  it("入りきれば、そのまま返す", () => {
    expect(fitText("abc", 30, measure)).toBe("abc");
    expect(fitText("", 0, measure)).toBe("");
  });

  it("入りきらなければ、入るだけ残して「…」を付ける", () => {
    expect(fitText("abcdef", 40, measure)).toBe("abc" + ELLIPSIS);
    expect(fitText("1,234,567", 50, measure)).toBe("1,23" + ELLIPSIS);
  });

  it("「…」の前の空白は残さない", () => {
    expect(fitText("ab cdef", 40, measure)).toBe("ab" + ELLIPSIS);
  });

  it("「…」だけしか入らなければ「…」、それも入らなければ空", () => {
    expect(fitText("abc", 10, measure)).toBe(ELLIPSIS);
    expect(fitText("abc", 5, measure)).toBe("");
  });

  it("絵文字（サロゲートペア）の途中では切らない", () => {
    expect(fitText("😀😀😀😀", 30, measure)).toBe("😀😀" + ELLIPSIS);
  });
});

describe("fontSize", () => {
  it("フォントの指定から文字の大きさを取り出す", () => {
    expect(fontSize("600 13px system-ui")).toBe(13);
    expect(fontSize("12.5px mono")).toBe(12.5);
    expect(fontSize("serif")).toBe(16);
  });
});

describe("TextFitter", () => {
  /** measureText を数える、偽の ctx（1文字を幅 7 とする） */
  const fakeCtx = () => {
    const ctx = { font: "13px mono", calls: 0, measureText: (s: string) => (ctx.calls++, { width: Array.from(s).length * 7 }) };
    return ctx;
  };

  it("1文字を文字の大きさと見ても入りきる文字は、測らずにそのまま返す", () => {
    const ctx = fakeCtx();
    const fitter = new TextFitter();
    expect(fitter.fit(ctx as unknown as CanvasRenderingContext2D, "abc", 39)).toBe("abc");
    expect(ctx.calls).toBe(0);
  });

  it("測った結果は覚えておき、同じ文字・幅・フォントでは測り直さない", () => {
    const ctx = fakeCtx();
    const fitter = new TextFitter();
    const c = ctx as unknown as CanvasRenderingContext2D;
    expect(fitter.fit(c, "abcdefghij", 50)).toBe("abcdef" + ELLIPSIS);
    const calls = ctx.calls;
    expect(fitter.fit(c, "abcdefghij", 50)).toBe("abcdef" + ELLIPSIS);
    expect(ctx.calls).toBe(calls);
    // 幅が変われば測り直す
    expect(fitter.fit(c, "abcdefghij", 36)).toBe("abcd" + ELLIPSIS);
    expect(ctx.calls).toBeGreaterThan(calls);
  });
});
