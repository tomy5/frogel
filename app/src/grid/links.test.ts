import { describe, expect, it } from "vitest";
import { linkTarget } from "./links";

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
    expect(linkTarget("Help.Desk+inoshika@example.co.jp")).toBe("mailto:Help.Desk+inoshika@example.co.jp");
    expect(linkTarget("http:taro@example.com")).toBeNull();
  });

  it("値の一部だけがアドレスのものはリンクにしない", () => {
    expect(linkTarget("詳しくは https://example.com を参照")).toBeNull();
    expect(linkTarget("https://example.com 参照")).toBeNull();
    expect(linkTarget("連絡先 taro@example.com")).toBeNull();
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
