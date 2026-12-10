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
      // ユーザー名・パスワードの入ったアドレス（https://銀行.example@偽.example/ など）は、行き先を見誤らせるのでリンクにしない。
      // http: は社内のアドレスなどで使うので開く（2026-12-11 に開発者が決めた）
      if (url.username !== "" || url.password !== "") return null;
      return url.protocol === "http:" || url.protocol === "https:" ? value : null;
    } catch {
      return null;
    }
  }
  if (value.length > 254 || value.indexOf("@") < 0 || !MAIL.test(value)) return null;
  return `mailto:${value}`;
}

const UTF8 = new TextDecoder("utf-8", { fatal: true });
/** 戻すとアドレスの中に空白や見えない文字が入るもの（%xx のまま残す） */
const KEEP_ENCODED = /[\s\p{Cc}\p{Cf}]/u;

/**
 * Web のアドレスの %xx（パーセントエンコード）のうち、日本語など ASCII 以外の文字だけを読める形に戻す
 * （https://ja.wikipedia.org/wiki/%E7%8C%AA → https://ja.wikipedia.org/wiki/猪）。
 * / ? & # などの記号と空白（%2F・%3F・%26・%23・%20）は、戻すとアドレスの意味が変わるので %xx のまま残す。
 * %25（%）も戻さないので、二重にエンコードされたものは1回分だけ戻る。
 * 戻すものがなければ "unchanged"、UTF-8 として読めない（Shift_JIS で作ったアドレス・途中で切れたもの）なら "failed"
 */
export function decodeWebAddress(value: string): string | "unchanged" | "failed" {
  if (value.indexOf("%") < 0) return "unchanged";
  const target = linkTarget(value);
  if (target === null || target.startsWith("mailto:")) return "unchanged";
  let failed = false;
  let changed = false;
  // 続いている %xx ごとに、ASCII 以外のバイトの並びを UTF-8 として読む
  const text = value.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    const tokens = run.match(/%[0-9A-Fa-f]{2}/g)!;
    let out = "";
    let bytes: number[] = [];
    let raw = "";
    const flush = () => {
      if (bytes.length === 0) return;
      try {
        for (const ch of UTF8.decode(new Uint8Array(bytes))) {
          if (KEEP_ENCODED.test(ch)) out += encodeURIComponent(ch);
          else {
            out += ch;
            changed = true;
          }
        }
      } catch {
        failed = true;
        out += raw;
      }
      bytes = [];
      raw = "";
    };
    for (const token of tokens) {
      const byte = parseInt(token.slice(1), 16);
      if (byte < 0x80) {
        flush();
        out += token;
      } else {
        bytes.push(byte);
        raw += token;
      }
    }
    flush();
    return out;
  });
  if (failed) return "failed";
  return changed ? text : "unchanged";
}
