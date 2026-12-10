/**
 * 文字の幅を変える（数式の FULLWIDTH・HALFWIDTH）。
 * 英字・数字・記号（! から ~）と空白は、半角と全角（U+FF01〜FF5E、全角の空白 U+3000）を行き来する。
 * 半角カタカナと半角の句読点（｡｢｣､･ｰ）は全角にだけする（半角カタカナは文字化けや並べ替えのずれのもとなので、増やさない。2026-12-10 に開発者が決めた）
 */

/** 半角カタカナ・句読点（U+FF61〜FF9D）を全角にした文字 */
const KANA = "。「」、・ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン";
/** 半角の濁点・半濁点（ﾞﾟ）を、前の文字に付ける記号と、1文字で出すときの記号 */
const MARKS: Record<string, [combining: string, alone: string]> = { "ﾞ": ["゙", "゛"], "ﾟ": ["゚", "゜"] };

const HALF_ASCII = /[\x20-\x7E]/g;
const HALF_KANA = /[｡-ﾝ][ﾞﾟ]?|[ﾞﾟ]/g;
const FULL_ASCII = /[！-～　]/g;

/** 半角の英字・数字・記号・空白・カタカナを全角にする（ｶﾞ は ガ の1文字にまとめる） */
export function toFullwidth(s: string): string {
  return s
    .replace(HALF_ASCII, (c) => (c === " " ? "　" : String.fromCharCode(c.charCodeAt(0) + 0xfee0)))
    .replace(HALF_KANA, (m) => {
      const mark = MARKS[m[0]!];
      if (mark) return mark[1];
      const base = KANA[m.charCodeAt(0) - 0xff61]!;
      if (m.length === 1) return base;
      const [combining, alone] = MARKS[m[1]!]!;
      // 濁点を付けられる文字（カ→ガ、ハ→パ、ウ→ヴ など）は1文字に。付けられなければ記号を後ろに並べる
      const joined = (base + combining).normalize("NFC");
      return joined.length === 1 ? joined : base + alone;
    });
}

/** 全角の英字・数字・記号・空白を半角にする（カタカナなどほかの文字は変えない） */
export function toHalfwidth(s: string): string {
  return s.replace(FULL_ASCII, (c) => (c === "　" ? " " : String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
}
