// テーマ（ライト・ダーク）。選べるのはこの2つだけで、ブックごとではなくブラウザに覚えさせる（localStorage）。
// 一度もスイッチを触っていないとき（初めて開いたとき）だけ OS の色に合わせ、その色を覚える。あとは OS が変わっても合わせない
// （「OS に合わせる」の設定は置かない。2026-12-08 に開発者が決めた）。
// 起動してすぐ（画面を描く前）に読めるよう、IndexedDB ではなく localStorage を使う。
// 同じ決め方を index.html の先頭の小さなスクリプトでも行い、読み込み中に明るい色が一瞬見えないようにしている。

import { applyColorScheme } from "../grid/theme";
import { msg } from "../shared/i18n";

export type ColorScheme = "light" | "dark";

/** localStorage のキー（index.html のスクリプトと同じ） */
export const COLOR_SCHEME_KEY = "inoshika.colorScheme";

/** テーマの名前（画面の言語で変わる） */
export function colorSchemeLabel(scheme: ColorScheme): string {
  return scheme === "light" ? msg.shell.themeLight : msg.shell.themeDark;
}

/** 覚えている値から決める。覚えていなければ（初めて・読めないときも）OS の色 */
export function parseColorScheme(value: string | null, prefersDark: boolean): ColorScheme {
  return value === "light" || value === "dark" ? value : prefersDark ? "dark" : "light";
}

/** 起動したときのテーマ。初めてなら OS の色にして、その色を覚える */
export function loadColorScheme(): ColorScheme {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(COLOR_SCHEME_KEY);
  } catch {
    // 読めないとき（プライベートブラウズなど）は OS の色
  }
  const scheme = parseColorScheme(saved, !!prefersDarkQuery()?.matches);
  if (saved !== scheme) saveColorScheme(scheme);
  return scheme;
}

export function saveColorScheme(scheme: ColorScheme): void {
  try {
    localStorage.setItem(COLOR_SCHEME_KEY, scheme);
  } catch {
    // 覚えられないとき（プライベートブラウズなど）は、開いているあいだだけ効く
  }
}

const prefersDarkQuery = (): MediaQueryList | null =>
  typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;

/** 画面全体（app.css の変数とブラウザの部品）と表（Canvas）の色を切り替える。表は呼んだ側で描き直す */
export function applyColorSchemeToPage(scheme: ColorScheme): void {
  document.documentElement.dataset["theme"] = scheme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", scheme === "dark" ? "#22272e" : "#ffffff");
  applyColorScheme(scheme);
}
