// App.tsx で使う短い文言の組み立て（文言そのものは src/shared/i18n の msg が持つ）

import { msg } from "../shared/i18n";
import type { SaveStatus } from "../shared/protocol";
import { MAX_TEXT_LENGTH } from "../shared/textLimit";
import { IS_MAC } from "./shortcuts";

/** ショートカットの表示で、キーの前に付けるもの */
export const MOD = IS_MAC ? "⌘" : "Ctrl+";

export const nf = new Intl.NumberFormat("ja-JP");

export const saveLabel = (status: SaveStatus): string => (status === "saved" ? msg.app.saved : msg.app.unsaved);

/** 誤りの中身を、画面に出す1つの文にする */
export function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 10万字を超えるため入れなかったセルの知らせ（「2セルは100,000字を超えるため貼り付けませんでした（3行目の「メモ」：123,456字）」） */
export const tooLongMessage = (count: number, first: string | null, what: "paste" | "replace") =>
  (what === "paste" ? msg.app.tooLongPaste : msg.app.tooLongReplace)(nf.format(count), nf.format(MAX_TEXT_LENGTH), first ?? "");

/** 2つ以上なら数（「3行を削除」の 3）。1つなら null（「行を削除」） */
export const many = (n: number): string | null => (n > 1 ? nf.format(n) : null);

/** 行と列を入れ替えた表示（読み取りのみ）で、値を変える操作をしようとしたときの理由と戻し方 */
export const transposedMessage = (): string => msg.app.transposed;

/** ブックを切り替えているあいだに、表を変える操作をしようとしたときの理由 */
export const switchingMessage = (): string => msg.app.switching;
