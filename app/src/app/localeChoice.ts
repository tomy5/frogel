// 画面の言葉をどれにするか（src/shared/i18n）。ブックごとではなくブラウザに覚えさせる（localStorage。テーマと同じ）。
// 初めて開いたときはブラウザの言語に合わせる（訳がそろった言語の中から）。URL に ?lang=en のように書くと、その言語で開く
// （訳がそろう前の言語も選べる。言語を足すときの確かめ用）。

import { LOCALES, READY_LOCALES, detectLocale, isLocale, type Locale } from "../shared/i18n";

/** localStorage のキー */
export const LOCALE_KEY = "inoshika.locale";

export type LocaleChoice = {
  locale: Locale;
  /** 切り替えの一覧に出す言語（URL で選んだときは、訳がそろう前の言語も出す） */
  choices: readonly Locale[];
};

/** 起動したときの言語：URL の ?lang= → 覚えている言語 → ブラウザの言語 */
export function chooseLocale(search: string, saved: string | null, languages: readonly string[]): LocaleChoice {
  const fromUrl = new URLSearchParams(search).get("lang");
  if (isLocale(fromUrl)) return { locale: fromUrl, choices: LOCALES.map((l) => l.id) };
  if (isLocale(saved) && READY_LOCALES.includes(saved)) return { locale: saved, choices: READY_LOCALES };
  return { locale: detectLocale(languages), choices: READY_LOCALES };
}

export function loadLocaleChoice(): LocaleChoice {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(LOCALE_KEY);
  } catch {
    // 読めないとき（プライベートブラウズなど）はブラウザの言語
  }
  return chooseLocale(location.search, saved, navigator.languages ?? [navigator.language]);
}

export function saveLocale(locale: Locale): void {
  try {
    localStorage.setItem(LOCALE_KEY, locale);
  } catch {
    // 覚えられなくても、今の画面は切り替える
  }
}

/** ページの言語（<html lang>。読み上げや、漢字の形の選び方に使われる） */
export function applyLocaleToPage(locale: Locale): void {
  document.documentElement.lang = LOCALES.find((l) => l.id === locale)!.html;
}
