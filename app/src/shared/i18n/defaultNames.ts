// 新しく作るテーブル・列・定数の名前（「テーブル3」「列2」「定数1」）。言語ごとに、Excel の既定の名前に合わせる。
//
// 文言の表（ja.ts など）とは別に、4言語ぶんをここに置く。作ったときの名前のままか（保存するときに消す空のテーブル・列か）は、
// どの言語の名前でも同じに見分けたいため（英語の画面で作った「Table1」を、日本語の画面に変えてから保存しても空と分かるように）。
// ほかの言語の文言の表は選んだときだけ読み込むので、見分けるための名前はここにまとめる

import type { Locale } from "./index";

export const DEFAULT_NAMES: Record<Locale, { table: string; column: string; constant: string; copy: string }> = {
  ja: { table: "テーブル", column: "列", constant: "定数", copy: "のコピー" },
  en: { table: "Table", column: "Column", constant: "Constant", copy: " copy" },
  zh: { table: "表", column: "列", constant: "常量", copy: " 副本" },
  fr: { table: "Tableau", column: "Colonne", constant: "Constante", copy: " copie" },
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const any = (pick: (n: (typeof DEFAULT_NAMES)[Locale]) => string) => [...new Set(Object.values(DEFAULT_NAMES).map((n) => escape(pick(n))))].join("|");

/** 作ったときの名前のままのテーブル名。空のテーブルをコピーしたときの名前（「テーブル2のコピー」「テーブル2のコピー (2)」）も含める */
const TABLE = new RegExp(`^(?:${any((n) => n.table)})\\d+(?:${any((n) => n.copy)}| \\(\\d+\\))*$`);
const COLUMN = new RegExp(`^(?:${any((n) => n.column)})\\d+$`);

export const isDefaultTableName = (name: string): boolean => TABLE.test(name);
export const isDefaultColumnName = (name: string): boolean => COLUMN.test(name);
