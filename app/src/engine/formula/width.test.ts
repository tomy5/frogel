import { describe, expect, it } from "vitest";
import { toFullwidth, toHalfwidth } from "./width";

describe("文字の幅を変える（FULLWIDTH・HALFWIDTH）", () => {
  it("半角の英字・数字・記号・空白を全角にする", () => {
    expect(toFullwidth("AB-012 x!~")).toBe("ＡＢ－０１２　ｘ！～");
    expect(toFullwidth("a\\b")).toBe("ａ＼ｂ");
  });

  it("半角カタカナと句読点を全角にし、濁点・半濁点は1文字にまとめる", () => {
    expect(toFullwidth("ｶﾞｽ ﾊﾟﾝ ｳﾞｧｲｵﾘﾝ")).toBe("ガス　パン　ヴァイオリン");
    expect(toFullwidth("｢ｱｲｳ｣､ﾃｽﾄ｡ｰ･")).toBe("「アイウ」、テスト。ー・");
    // 濁点を付けられない文字のあとと、濁点だけのときは記号のまま
    expect(toFullwidth("ｱﾞ ﾞ")).toBe("ア゛　゛");
  });

  it("漢字・ひらがな・全角の文字はそのまま", () => {
    expect(toFullwidth("東京 ＡＢ あいう")).toBe("東京　ＡＢ　あいう");
    expect(toFullwidth("")).toBe("");
  });

  it("全角の英字・数字・記号・空白を半角にし、カタカナなどほかの文字は変えない", () => {
    expect(toHalfwidth("ＡＢ－０１２　ｘ！～")).toBe("AB-012 x!~");
    expect(toHalfwidth("ガス　東京ｶﾅ")).toBe("ガス 東京ｶﾅ");
  });

  it("全角にしてから半角にすると、英数字は半角・カタカナは全角にそろう", () => {
    expect(toHalfwidth(toFullwidth("ｶﾞｽ代 ＡＢ12"))).toBe("ガス代 AB12");
  });
});
