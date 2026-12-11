import { describe, expect, it } from "vitest";
import { decodeWebAddress, linkTarget } from "./links";

describe("linkTarget", () => {
  it("http・https のアドレスはそのまま開く先にする", () => {
    expect(linkTarget("https://example.com")).toBe("https://example.com");
    expect(linkTarget("http://example.com/a?b=1#c")).toBe("http://example.com/a?b=1#c");
    expect(linkTarget("HTTPS://EXAMPLE.COM")).toBe("HTTPS://EXAMPLE.COM");
  });

  it("メールアドレスは mailto: を付ける", () => {
    expect(linkTarget("taro@example.co.jp")).toBe("mailto:taro@example.co.jp");
    expect(linkTarget("a.b+c@example.com")).toBe("mailto:a.b+c@example.com");
    // h・H で始まるメールアドレスも（Web のアドレスと見分ける道で外さない）
    expect(linkTarget("h.sato@example.com")).toBe("mailto:h.sato@example.com");
    expect(linkTarget("Help.Desk+frogel@example.co.jp")).toBe("mailto:Help.Desk+frogel@example.co.jp");
    expect(linkTarget("http:taro@example.com")).toBeNull();
  });

  it("値の一部だけがアドレスのものはリンクにしない", () => {
    expect(linkTarget("詳しくは https://example.com を参照")).toBeNull();
    expect(linkTarget("https://example.com 参照")).toBeNull();
    expect(linkTarget("連絡先 taro@example.com")).toBeNull();
  });

  it("ユーザー名・パスワードの入ったアドレスはリンクにしない（「@」の前の名前で別のサイトに見せかけられるため）", () => {
    expect(linkTarget("https://example-bank.com@evil.example/login")).toBeNull();
    expect(linkTarget("https://user:pass@example.com/")).toBeNull();
    expect(linkTarget("https://example.com/path@note")).toBe("https://example.com/path@note");
  });

  it("http・https・mailto 以外は開かない", () => {
    expect(linkTarget("javascript:alert(1)")).toBeNull();
    expect(linkTarget("ftp://example.com")).toBeNull();
    expect(linkTarget("file:///etc/passwd")).toBeNull();
    expect(linkTarget("mailto:taro@example.com")).toBeNull();
  });

  it("アドレスの形でないものはリンクにしない", () => {
    expect(linkTarget("")).toBeNull();
    expect(linkTarget("https://")).toBeNull();
    expect(linkTarget("http")).toBeNull();
    expect(linkTarget("hello")).toBeNull();
    expect(linkTarget("taro@example")).toBeNull();
    expect(linkTarget("@example.com")).toBeNull();
    expect(linkTarget("a@b@c.com")).toBeNull();
    expect(linkTarget("東京")).toBeNull();
  });
});

describe("decodeWebAddress", () => {
  it("日本語など ASCII 以外の文字だけを戻す", () => {
    expect(decodeWebAddress("https://ja.wikipedia.org/wiki/%E6%9D%B1%E4%BA%AC")).toBe("https://ja.wikipedia.org/wiki/東京");
    expect(decodeWebAddress("https://example.com/search?q=%e3%81%82&page=2")).toBe("https://example.com/search?q=あ&page=2");
  });

  it("記号・空白・% は %xx のまま残す（二重のエンコードは1回分だけ戻る）", () => {
    expect(decodeWebAddress("https://example.com/a%2Fb%20%E6%9D%B1%3Fx%26y%23z")).toBe("https://example.com/a%2Fb%20東%3Fx%26y%23z");
    expect(decodeWebAddress("https://example.com/%25E7%258C%25AA")).toBe("unchanged");
    expect(decodeWebAddress("https://example.com/a%20b")).toBe("unchanged");
  });

  it("戻すと空白や見えない文字になるもの（全角の空白など）は残す", () => {
    expect(decodeWebAddress("https://example.com/%E3%80%80%E6%9D%B1")).toBe("https://example.com/%E3%80%80東");
    expect(decodeWebAddress("https://example.com/%E3%80%80")).toBe("unchanged");
  });

  it("UTF-8 として読めないもの（Shift_JIS・途中で切れたもの）は failed", () => {
    expect(decodeWebAddress("https://example.com/%82%A0")).toBe("failed");
    expect(decodeWebAddress("https://example.com/%E7%8C")).toBe("failed");
  });

  it("Web のアドレスでない値・% のない値は変えない", () => {
    expect(decodeWebAddress("%E6%9D%B1")).toBe("unchanged");
    expect(decodeWebAddress("詳しくは https://example.com/%E6%9D%B1")).toBe("unchanged");
    expect(decodeWebAddress("https://example.com/東")).toBe("unchanged");
    expect(decodeWebAddress("a%E6%9D%B1@example.com")).toBe("unchanged");
  });
});
