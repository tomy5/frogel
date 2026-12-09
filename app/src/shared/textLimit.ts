// テキストの文字数の上限（1セル10万字）。入力・貼り付け・置換・CSV などの読み込みのすべてで同じ上限を使う。
// 文字数は見た目の1文字（書記素）で数える（「👨‍👩‍👧」は1文字。length だと8になる）。

import { msg } from "./i18n";

/** 1セルに入るテキストの文字数の上限 */
export const MAX_TEXT_LENGTH = 100_000;

/** 入力中に文字数を出し始める文字数 */
export const TEXT_COUNT_SHOWN_FROM = 1_000;

/** 入力中の文字数を目立つ色にする文字数（止めはしない） */
export const TEXT_COUNT_WARN_FROM = 10_000;

let segmenter: Intl.Segmenter | null = null;

/** 見た目の文字数（書記素の数） */
export function graphemeCount(text: string): number {
  // 書記素は UTF-16 の1単位以上なので、length が上限以下なら数えなくても分かる場面が多い（呼ぶ側で使い分ける）
  segmenter ??= new Intl.Segmenter();
  let n = 0;
  for (const _ of segmenter.segment(text)) n++;
  return n;
}

/** 上限を超えていれば、その文字数。超えていなければ null。length が上限以下なら数えない（速い） */
export function textOverLimit(text: string): number | null {
  if (text.length <= MAX_TEXT_LENGTH) return null;
  const n = graphemeCount(text);
  return n > MAX_TEXT_LENGTH ? n : null;
}

/** 上限の文字数に切り詰める（見た目の1文字の途中では切らない） */
export function truncateText(text: string): string {
  if (text.length <= MAX_TEXT_LENGTH) return text;
  segmenter ??= new Intl.Segmenter();
  let n = 0;
  for (const { index } of segmenter.segment(text)) {
    if (n === MAX_TEXT_LENGTH) return text.slice(0, index);
    n++;
  }
  return text;
}

/** 上限を超えたときの理由 */
export function textTooLongMessage(count: number): string {
  return msg.engineCommon.textTooLong(MAX_TEXT_LENGTH.toLocaleString("ja-JP"), count.toLocaleString("ja-JP"));
}
