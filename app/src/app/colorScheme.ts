// 画面の色（明るい・暗い）。設定は「OS に合わせる」「明るい」「暗い」の3つで、ブックごとではなくブラウザに覚えさせる（localStorage）。
// 起動してすぐ（画面を描く前）に読めるよう、IndexedDB ではなく localStorage を使う。
// 同じ決め方を index.html の先頭の小さなスクリプトでも行い、読み込み中に明るい色が一瞬見えないようにしている。

import { applyColorScheme } from "../grid/theme";

export type ColorSchemeSetting = "system" | "light" | "dark";
export type ColorScheme = "light" | "dark";

/** localStorage のキー（index.html のスクリプトと同じ） */
export const COLOR_SCHEME_KEY = "inoshika.colorScheme";

export const COLOR_SCHEME_LABELS: Record<ColorSchemeSetting, string> = {
  system: "OS に合わせる",
  light: "明るい",
  dark: "暗い",
};

/** 覚えている値を読む。なければ（初めて・読めないときも）OS に合わせる */
export function parseColorSchemeSetting(value: string | null): ColorSchemeSetting {
  return value === "light" || value === "dark" ? value : "system";
}

export function resolveColorScheme(setting: ColorSchemeSetting, prefersDark: boolean): ColorScheme {
  return setting === "system" ? (prefersDark ? "dark" : "light") : setting;
}

export function loadColorSchemeSetting(): ColorSchemeSetting {
  try {
    return parseColorSchemeSetting(localStorage.getItem(COLOR_SCHEME_KEY));
  } catch {
    return "system";
  }
}

export function saveColorSchemeSetting(setting: ColorSchemeSetting): void {
  try {
    if (setting === "system") localStorage.removeItem(COLOR_SCHEME_KEY);
    else localStorage.setItem(COLOR_SCHEME_KEY, setting);
  } catch {
    // 覚えられないとき（プライベートブラウズなど）は、開いているあいだだけ効く
  }
}

export const prefersDarkQuery = (): MediaQueryList | null =>
  typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;

/** 画面全体（app.css の変数とブラウザの部品）と表（Canvas）の色を切り替える。表は呼んだ側で描き直す */
export function applyColorSchemeToPage(scheme: ColorScheme): void {
  document.documentElement.dataset["theme"] = scheme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", scheme === "dark" ? "#22272e" : "#ffffff");
  applyColorScheme(scheme);
}
