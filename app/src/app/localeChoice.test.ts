import { describe, expect, it } from "vitest";
import { chooseLocale } from "./localeChoice";

describe("起動したときの言語", () => {
  it("起動の言語：URL の ?lang= → 覚えている言語 → ブラウザの言語（合わなければ英語）", () => {
    const all = ["ja", "en", "zh", "fr"];
    expect(chooseLocale("?lang=zh", "ja", ["ja"])).toEqual({ locale: "zh", choices: all });
    expect(chooseLocale("?lang=de", "ja", ["ja"]).locale).toBe("ja");
    expect(chooseLocale("", "ja", ["en-US"])).toEqual({ locale: "ja", choices: all });
    expect(chooseLocale("", null, ["fr-FR"]).locale).toBe("fr");
    expect(chooseLocale("", null, ["de-DE"]).locale).toBe("en");
    // 覚えている値が言語でなければ使わない
    expect(chooseLocale("", "de", ["zh-CN"]).locale).toBe("zh");
  });
});
