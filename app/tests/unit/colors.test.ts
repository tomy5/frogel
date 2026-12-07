import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CHOICE_COLORS, type ChoiceColor } from "../../src/shared/schema";
import { DARK_CHOICE_COLORS, DARK_COLORS, LIGHT_COLORS, applyColorScheme, choiceColor, theme } from "../../src/grid/theme";
import { parseColorSchemeSetting, resolveColorScheme } from "../../src/app/colorScheme";

// 画面の色（明るい・暗い）。app.css の変数と、表（Canvas）の色が食い違わないことを確かめる
const css = readFileSync(join(import.meta.dirname, "../../src/app/app.css"), "utf8");

/** セレクタのブロック（いくつあってもまとめる）にある「--名前: 値;」を集める */
function vars(selector: string): Map<string, string> {
  const found = new Map<string, string>();
  for (let start = css.indexOf(`\n${selector} {`); start >= 0; start = css.indexOf(`\n${selector} {`, start + 1)) {
    const body = css.slice(start, css.indexOf("}", start));
    for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) found.set(m[1]!, m[2]!.trim());
  }
  expect(found.size, `${selector} の変数が app.css にない`).toBeGreaterThan(0);
  return found;
}

const light = vars(":root");
const dark = vars(':root[data-theme="dark"]');
const colorVars = [...light.keys()].filter((k) => !k.startsWith("--font"));

describe("app.css の色の変数", () => {
  it("使っている変数はすべて明るい色で決めてある", () => {
    const used = new Set([...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!));
    for (const name of used) expect(light.has(name), `${name} が :root にない`).toBe(true);
  });

  it("明るい色で決めた色の変数は、暗い色でもすべて決めてある（逆も）", () => {
    for (const name of colorVars) if (/^(#|rgb)/.test(light.get(name)!)) expect(dark.has(name), `${name} が暗い色にない`).toBe(true);
    for (const name of dark.keys()) expect(light.has(name), `${name} が :root にない`).toBe(true);
  });

  it("変数を決める場所のほかに、色をじかに書いていない", () => {
    const rest = css.replace(/:root(\[data-theme="dark"\])? \{[^}]*\}/g, "");
    expect(rest.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) ?? []).toEqual([]);
  });

  it("選択肢の色は、表（Canvas）と同じ色を使う", () => {
    for (const key of Object.keys(CHOICE_COLORS) as ChoiceColor[]) {
      expect(light.get(`--choice-${key}-bg`)?.toUpperCase()).toBe(CHOICE_COLORS[key].background);
      expect(light.get(`--choice-${key}-text`)?.toUpperCase()).toBe(CHOICE_COLORS[key].text);
      expect(dark.get(`--choice-${key}-bg`)?.toUpperCase()).toBe(DARK_CHOICE_COLORS[key].background);
      expect(dark.get(`--choice-${key}-text`)?.toUpperCase()).toBe(DARK_CHOICE_COLORS[key].text);
    }
  });
});

describe("表（Canvas）の色", () => {
  it("暗い色と明るい色を切り替える。選択肢の色も合わせて変わる", () => {
    applyColorScheme("dark");
    expect(theme.colors).toEqual(DARK_COLORS);
    expect(choiceColor("blue")).toEqual(DARK_CHOICE_COLORS.blue);
    applyColorScheme("light");
    expect(theme.colors).toEqual(LIGHT_COLORS);
    expect(choiceColor("blue")).toBe(CHOICE_COLORS.blue);
  });

  it("暗い色は明るい色と同じ項目をすべて持つ", () => {
    expect(Object.keys(DARK_COLORS).sort()).toEqual(Object.keys(LIGHT_COLORS).sort());
  });
});

describe("画面の色の設定", () => {
  it("覚えている値が light・dark でなければ OS に合わせる", () => {
    expect(parseColorSchemeSetting("light")).toBe("light");
    expect(parseColorSchemeSetting("dark")).toBe("dark");
    expect(parseColorSchemeSetting(null)).toBe("system");
    expect(parseColorSchemeSetting("blue")).toBe("system");
  });

  it("OS に合わせるときは OS の設定で決まり、明るい・暗いを選んだときは OS によらない", () => {
    expect(resolveColorScheme("system", true)).toBe("dark");
    expect(resolveColorScheme("system", false)).toBe("light");
    expect(resolveColorScheme("light", true)).toBe("light");
    expect(resolveColorScheme("dark", false)).toBe("dark");
  });
});
