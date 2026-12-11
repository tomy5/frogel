import type { Book } from "frogel";

// 「売上」の電話番号の書き方（全角の数字・空白・かっこ）を、03-1234-5678 の形にそろえる。
// 分け方が決まらない番号（「不明」など）はそのまま残す。何度動かしても同じ結果になる
export default function (book: Book): void {
  const sales = book.table("売上");
  const phones = sales.column("電話番号").values();
  let changed = 0;
  const next = phones.map((phone) => {
    if (phone === null) return null;
    const formatted = formatPhone(phone);
    if (formatted !== phone) changed++;
    return formatted;
  });
  sales.column("電話番号").setValues(next);
  console.log(`${changed} 件の電話番号の書き方をそろえました`);
}

/** 数字だけを取り出して、ハイフンで区切る（例のための簡単な決まり） */
function formatPhone(text: string): string {
  // 全角の数字や記号を半角にしてから、数字だけを取り出す
  const digits = text.normalize("NFKC").replace(/\D/g, "");
  // 携帯（090・080・070）は 3-4-4
  if (/^0[789]0\d{8}$/.test(digits)) return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  // 東京（03）・大阪（06）は 2-4-4
  if (/^0[36]\d{8}$/.test(digits)) return `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6)}`;
  // ほかの10桁は 3-3-4（本当は市外局番の長さは地域で違う）
  if (/^0\d{9}$/.test(digits)) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  return text;
}
