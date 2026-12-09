import { afterEach, describe, expect, it } from "vitest";
import { detectLocale, locale, msg, setLocale } from ".";
import { ja } from "./ja";

/** 表のキーを、入れ子もたどって並べる（関数は引数の数も） */
function shape(value: unknown, path = ""): string[] {
  if (typeof value === "string") return [path];
  if (typeof value === "function") return [`${path}(${value.length})`];
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => shape(v, path ? `${path}.${k}` : k));
}

afterEach(() => setLocale("ja"));

describe("画面の言葉", () => {
  it("どの言語の表も、日本語の表と同じキーを持つ（型でも確かめているが、関数の引数の数も見る）", async () => {
    for (const id of ["en", "zh", "fr"] as const) {
      const table = (await import(`./${id}.ts`)) as { default: unknown };
      expect(shape(table.default), id).toEqual(shape(ja));
    }
  });

  it("空の文言がない", async () => {
    for (const id of ["ja", "en", "zh", "fr"] as const) {
      await setLocale(id);
      const empty = shape(msg).filter((key) => !key.endsWith(")") && key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], msg) === "");
      expect(empty, id).toEqual([]);
    }
  });

  it("言語を変えると msg と locale が入れ替わる", async () => {
    expect(msg.ribbon.tabs.home).toBe("ホーム");
    await setLocale("fr");
    expect(locale).toBe("fr");
    expect(msg.ribbon.tabs.home).toBe("Accueil");
    await setLocale("ja");
    expect(msg.ribbon.tabs.home).toBe("ホーム");
  });

  it("ブラウザの言語から、訳がそろった言語を選ぶ。合わなければ英語（英語がまだなら日本語）", () => {
    const all = ["ja", "en", "zh", "fr"] as const;
    expect(detectLocale(["fr-CA", "en-US"], all)).toBe("fr");
    expect(detectLocale(["zh-TW"], all)).toBe("zh");
    expect(detectLocale(["de-DE", "ja-JP"], all)).toBe("ja");
    expect(detectLocale(["de-DE"], all)).toBe("en");
    expect(detectLocale(["de-DE"], ["ja"])).toBe("ja");
    expect(detectLocale(["en-US"], ["ja"])).toBe("ja");
  });

});

describe("言語と Excel 形式のフォント", () => {
  it("日本語の画面では BIZ UDゴシック、ほかの言語では Noto Sans Mono で書き出す", async () => {
    const { recommendedFont } = await import("../../engine/file/xlsx");
    expect(recommendedFont().name).toBe("BIZ UDゴシック");
    await setLocale("en");
    expect(recommendedFont()).toMatchObject({ name: "Noto Sans Mono", charset: 0 });
  });
});
