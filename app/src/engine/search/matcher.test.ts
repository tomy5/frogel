import { describe, expect, it } from "vitest";
import { compileSearch, foldWidth, regexDanger, type Matcher } from "./matcher";

function matcher(query: string, regex = false): Matcher {
  const compiled = compileSearch({ query, regex });
  if (!compiled.ok) throw new Error(compiled.message);
  return compiled.matcher;
}

describe("foldWidth", () => {
  it("全角の英数字・記号と全角の空白を半角にし、文字の数は変えない", () => {
    expect(foldWidth("ＡＢＣ１２３！　ｘ")).toBe("ABC123! x");
    expect(foldWidth("東京ﾃｽﾄ")).toBe("東京ﾃｽﾄ");
    const text = "ａ1東";
    expect(foldWidth(text)).toHaveLength(text.length);
  });
});

describe("compileSearch（ふつうの検索）", () => {
  it("大文字と小文字、全角と半角を区別しない", () => {
    const m = matcher("abc");
    expect(m.test("xxABCxx")).toBe(true);
    expect(m.test("ａｂｃ")).toBe(true);
    expect(matcher("ＡＢ").test("zab")).toBe(true);
    expect(m.test("ab c")).toBe(false);
  });

  it("正規表現の記号もそのままの文字として探す", () => {
    expect(matcher("a.c").test("abc")).toBe(false);
    expect(matcher("a.c").test("xa.cx")).toBe(true);
    expect(matcher("(1)").test("第(1)章")).toBe(true);
    expect(matcher("2026-12/06").test("x2026-12/06")).toBe(true);
  });

  it("置換は当たる所をすべて置き換え、元の文字（全角のまま）を残す。$1 はそのままの文字", () => {
    expect(matcher("ab").replace("ＡＢ-ab-x", "Z")).toBe("Z-Z-x");
    expect(matcher("東京").replace("東京都の東京駅", "大阪")).toBe("大阪都の大阪駅");
    expect(matcher("a").replace("abc", "$1")).toBe("$1bc");
    expect(matcher("q").replace("abc", "z")).toBeNull();
  });

  it("空の文字と長すぎる文字は探さない", () => {
    expect(compileSearch({ query: "", regex: false }).ok).toBe(false);
    expect(compileSearch({ query: "a".repeat(1001), regex: false }).ok).toBe(false);
  });
});

describe("compileSearch（正規表現）", () => {
  it("正規表現で探す。^ と $ はセルの中の行ごと", () => {
    expect(matcher("^1\\d{3}$", true).test("1200")).toBe(true);
    expect(matcher("^1\\d{3}$", true).test("12000")).toBe(false);
    expect(matcher("^b", true).test("a\nb")).toBe(true);
    expect(matcher("ABC", true).test("abc")).toBe(true);
  });

  it("書き間違えた正規表現は、日本語の理由を返す", () => {
    const r = compileSearch({ query: "(abc", regex: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/^正規表現の書き方に誤りがあります/);
  });

  it("$1・$<名前>・$&・$$ と \\n・\\t を置き換える文字の中で使える", () => {
    expect(matcher("(\\d+)-(\\d+)", true).replace("03-1234", "$2/$1")).toBe("1234/03");
    expect(matcher("(?<y>\\d{4})", true).replace("2026年", "[$<y>]")).toBe("[2026]年");
    expect(matcher("b", true).replace("abc", "<$&>$$")).toBe("a<b>$c");
    expect(matcher(",", true).replace("a,b", "\\n")).toBe("a\nb");
    expect(matcher(",", true).replace("a,b", "\\t")).toBe("a\tb");
    // 括弧がない番号は、そのままの文字
    expect(matcher("b", true).replace("abc", "$1")).toBe("a$1c");
  });

  it("当たった所の文字は、全角のまま元の文字から取る", () => {
    expect(matcher("(\\w+)", true).replace("ＡＢ 東", "[$1]")).toBe("[ＡＢ] 東");
  });

  it("長さ 0 の当たり（x* など）でも止まらず、文字の置き換えと同じ結果になる", () => {
    expect(matcher("x*", true).replace("abc", "-")).toBe("abc".replace(/x*/gu, "-"));
    expect(matcher("(?:)", true).replace("😀a", "-")).toBe("-😀-a-");
  });

  it("繰り返しの中に繰り返しがある式は、探す前に止める", () => {
    for (const q of ["(a+)+", "(.*)*", "(\\d+)*$", "((ab)+)+", "(?:a*){2,}", "(?<x>a+)+"]) {
      const r = compileSearch({ query: q, regex: true });
      expect(r.ok, q).toBe(false);
      if (!r.ok) expect(r.message).toMatch(/繰り返しの中にまた繰り返し/);
    }
  });
});

describe("regexDanger", () => {
  it("上限のある繰り返し・ふつうの繰り返し・文字の組の中の記号は止めない", () => {
    for (const q of ["a+b+", "(ab)+", "(a+){1,3}", "[(+)]+", "\\(a+\\)+", "(a|b)*", "(?=a+)b", "(a+)?", "a{2,5}"]) {
      expect(regexDanger(q), q).toBeNull();
    }
  });
});
