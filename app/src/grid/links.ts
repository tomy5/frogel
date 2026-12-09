/**
 * テキストの列の値がリンク（Web のアドレスかメールアドレス）かを見分ける。
 * 値の全体がアドレスのときだけリンクにする（「詳しくは https://… を参照」のような文の一部は見ない）。
 * 開くのは http・https・mailto だけ（javascript: などは開かない）
 */

const WEB = /^https?:\/\/[^\s]+$/i;
const MAIL = /^[^\s@<>()"',;:]+@[^\s@<>()"',;:]+\.[^\s@<>()"',;:]+$/;

/** 値がリンクなら開く先（Web はそのまま、メールアドレスは mailto: を付けて）を返す。リンクでなければ null */
export function linkTarget(value: string): string | null {
  const first = value.charCodeAt(0);
  // 先頭が h・H でなく、@ も含まなければ、正規表現を使わずに外す（描くたびに見るので）。
  // h・H で始まっても Web のアドレスでなければ、メールアドレスか確かめる（h.sato@… や Help@… のため）
  if ((first === 104 || first === 72) && WEB.test(value)) {
    try {
      const url = new URL(value);
      return url.protocol === "http:" || url.protocol === "https:" ? value : null;
    } catch {
      return null;
    }
  }
  if (value.length > 254 || value.indexOf("@") < 0 || !MAIL.test(value)) return null;
  return `mailto:${value}`;
}
