import { describe, expect, it } from "vitest";
import { chooseLocale } from "./localeChoice";

describe("起動したときの言語", () => {
  it("起動の言語：URL の ?lang= → 覚えている言語 → ブラウザの言語。URL で選ぶと訳がそろう前の言語も一覧に出す", () => {
    expect(chooseLocale("?lang=zh", "ja", ["ja"])).toEqual({ locale: "zh", choices: ["ja", "en", "zh", "fr"] });
    expect(chooseLocale("?lang=de", "ja", ["ja"]).locale).toBe("ja");
    expect(chooseLocale("", "ja", ["en-US"])).toEqual({ locale: "ja", choices: ["ja"] });
    // まだ訳がそろっていない言語を覚えていても使わない
    expect(chooseLocale("", "fr", ["fr"]).locale).toBe("ja");
  });
});
