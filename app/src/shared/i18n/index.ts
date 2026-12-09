// 画面の言葉の切り替え（日本語・英語・中国語（簡体字）・フランス語）。2026-12-10 に開発者が決めた。
//
// - 文言は言語ごとのファイル（ja.ts・en.ts・zh.ts・fr.ts）に、同じ形のオブジェクトで書く。ja.ts が元で、
//   ほかの言語は `satisfies Messages` で、キーの書き忘れ・余分を型チェックで見つける
// - 値を差し込む文は関数にする（語順が言語で違うため）。例：saved: (name: string) => `「${name}」に保存しました`
// - 日本語はいつも読み込んでおき（初めの画面を待たせない）、ほかの言語は選んだときだけ読み込む（import()）
// - 画面（React）と計算エンジン（Worker）は別々にこのモジュールを持つ。画面で言語を変えたら、Worker にも setLocale で伝える
// - 変えるのは言葉だけ。並べ替えの順・数の見せ方・日付の形は言語によらない（同じファイルはだれが開いても同じに見える）
// - ライブラリ（i18next など）は使わない（依存を増やさない。必要なのは文言の表と切り替えだけ）

import { ja } from "./ja";
import { DEFAULT_NAMES } from "./defaultNames";

export { isDefaultColumnName, isDefaultTableName } from "./defaultNames";

export type Locale = "ja" | "en" | "zh" | "fr";

/** 言語の一覧（切り替えの一覧に出す名前は、その言語での名前） */
export const LOCALES: readonly { id: Locale; name: string; html: string }[] = [
  { id: "ja", name: "日本語", html: "ja" },
  { id: "en", name: "English", html: "en" },
  { id: "zh", name: "简体中文", html: "zh-Hans" },
  { id: "fr", name: "Français", html: "fr" },
];

/**
 * 訳がそろった言語。切り替えの一覧とブラウザの言語に合わせるときは、ここにある言語だけを使う。
 * 2026-12-10 に4言語ともそろえた。言語を足すときは、訳がそろうまでここに入れない（半分だけ訳された画面を出さないため。
 * それまでは URL の ?lang= で開いて確かめる）
 */
export const READY_LOCALES: readonly Locale[] = ["ja", "en", "zh", "fr"];

/** 文言の表の形（ja.ts の文字列は string に広げる。関数は引数の形をそのまま） */
type Widen<T> = T extends string ? string : T extends (...args: infer A) => string ? (...args: A) => string : { readonly [K in keyof T]: Widen<T[K]> };
export type Messages = Widen<typeof ja>;

const loaders: Record<Exclude<Locale, "ja">, () => Promise<{ default: Messages }>> = {
  en: () => import("./en"),
  zh: () => import("./zh"),
  fr: () => import("./fr"),
};

/** 今の言語の文言。`msg.ribbon.home` のように使う（言語を変えると中身が入れ替わる） */
export let msg: Messages = ja;
/** 今の言語 */
export let locale: Locale = "ja";

/** 言語を変える（日本語以外は文言を読み込んでから） */
export async function setLocale(next: Locale): Promise<void> {
  msg = next === "ja" ? ja : (await loaders[next]()).default;
  locale = next;
}

/** 新しく作るテーブル・列・定数の名前（今の言語。「テーブル3」「Table3」） */
export const defaultTableName = (n: number): string => `${DEFAULT_NAMES[locale].table}${n}`;
export const defaultColumnName = (n: number): string => `${DEFAULT_NAMES[locale].column}${n}`;
export const defaultConstantName = (n: number): string => `${DEFAULT_NAMES[locale].constant}${n}`;
/** コピーしたテーブルの名前（「テーブル2のコピー」） */
export const copiedTableName = (name: string): string => `${name}${DEFAULT_NAMES[locale].copy}`;

export const isLocale = (value: unknown): value is Locale => LOCALES.some((l) => l.id === value);

/**
 * ブラウザの言語（navigator.languages。好きな順）から、使える言語を選ぶ。
 * 中国語は繁体字の地域（zh-TW など）でも簡体字にする。合うものがなければ英語（英語がまだなら日本語）
 */
export function detectLocale(languages: readonly string[], ready: readonly Locale[] = READY_LOCALES): Locale {
  for (const tag of languages) {
    const base = tag.toLowerCase().split("-")[0];
    if (isLocale(base) && ready.includes(base)) return base;
  }
  return ready.includes("en") ? "en" : "ja";
}
