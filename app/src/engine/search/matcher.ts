// 検索と置換の照らし合わせ。エンジンの Worker と、正規表現を受け持つ検索用の Worker の両方で使う。
//
// - 照らし合わせるのは「編集用の文字」（セルを直すときに入力欄に出る文字。数値は 1200、日付は 2026-12-06）
// - 大文字と小文字、全角と半角の英数字・記号・空白は区別しない。全角の英数字・記号（！〜～）と全角の空白は、
//   1文字ずつ半角に置き換えてから照らし合わせる。1文字が1文字になるので、見つかった位置は元の文字の位置と同じ
//   （置換で元の文字を切り貼りできる）。半角カナは区別する（濁点で文字の数が変わるため）
// - 正規表現の文法は JavaScript のもの（u フラグ付き）。^ と $ は行ごと（セルの中の改行で区切る）

import { msg } from "../../shared/i18n";

export type SearchOptions = {
  query: string;
  regex: boolean;
};

export type Matcher = {
  /** 文字に当たる所があるか */
  test(text: string): boolean;
  /** 当たる所をすべて置き換えた文字。当たる所がなければ null */
  replace(text: string, replacement: string): string | null;
};

export type CompileResult = { ok: true; matcher: Matcher } | { ok: false; message: string };

/** 探す文字の長さの上限（長い正規表現ほど重くなりやすいため） */
export const MAX_QUERY_LENGTH = 1000;

/** 全角の英数字・記号と全角の空白を半角にする（1文字を1文字に） */
export function foldWidth(text: string): string {
  let out: string[] | null = null;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    let folded = -1;
    if (code >= 0xff01 && code <= 0xff5e) folded = code - 0xfee0;
    else if (code === 0x3000) folded = 0x20;
    if (folded < 0) {
      if (out) out.push(text[i]!);
      continue;
    }
    out ??= Array.from(text.slice(0, i));
    out.push(String.fromCharCode(folded));
  }
  return out ? out.join("") : text;
}

/** 正規表現の記号をそのままの文字にする（u フラグでは「-」「/」は前に \ を付けられないので付けない） */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 計算が爆発するおそれのある正規表現なら、その理由と書き直し方。なければ null。
 * 見つけるのは「繰り返しの中にまた繰り返しがある」形（(a+)+、(.*)*、(\d+)*$ など）。
 * {1,3} のように上限のある繰り返しは数えない
 */
export function regexDanger(source: string): string | null {
  /** 開いている括弧ごとに、中に上限のない繰り返しがあるか */
  const groups: { unbounded: boolean }[] = [];
  /** 直前の「くくり」（1文字か、閉じた括弧）の中に上限のない繰り返しがあるか */
  let lastAtomUnbounded = false;
  let lastWasGroup = false;
  const markUnbounded = () => {
    for (const g of groups) g.unbounded = true;
  };
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (ch === "\\") {
      i++;
      lastAtomUnbounded = false;
      lastWasGroup = false;
      continue;
    }
    if (ch === "[") {
      // 文字の組（[...]）は1文字として読み飛ばす
      i++;
      if (source[i] === "^") i++;
      if (source[i] === "]") i++;
      while (i < source.length && source[i] !== "]") {
        if (source[i] === "\\") i++;
        i++;
      }
      lastAtomUnbounded = false;
      lastWasGroup = false;
      continue;
    }
    if (ch === "(") {
      groups.push({ unbounded: false });
      // (?: (?= (?! (?<= (?<! (?<name> の印は読み飛ばす
      if (source[i + 1] === "?") {
        i++;
        if (source[i + 1] === "<" && source[i + 2] !== "=" && source[i + 2] !== "!") {
          const close = source.indexOf(">", i);
          if (close > 0) i = close;
        } else {
          i++;
          if (source[i] === "<") i++;
        }
      }
      lastWasGroup = false;
      continue;
    }
    if (ch === ")") {
      const g = groups.pop();
      lastAtomUnbounded = g?.unbounded ?? false;
      lastWasGroup = true;
      continue;
    }
    let unbounded: boolean | null = null;
    let length = 1;
    if (ch === "*" || ch === "+") unbounded = true;
    else if (ch === "?") unbounded = false;
    else if (ch === "{") {
      const m = /^\{(\d+)(,(\d*))?\}/.exec(source.slice(i));
      if (m) {
        unbounded = m[2] !== undefined && m[3] === "";
        length = m[0].length;
      }
    }
    if (unbounded === null) {
      lastAtomUnbounded = false;
      lastWasGroup = false;
      continue;
    }
    if (unbounded && lastWasGroup && lastAtomUnbounded) {
      return msg.check.nestedRepeat;
    }
    if (unbounded) markUnbounded();
    i += length - 1;
    // 繰り返しのあとの ? や +（a*? など）はそのまま読む
    if (source[i + 1] === "?" || source[i + 1] === "+") i++;
    lastAtomUnbounded = unbounded || (lastWasGroup && lastAtomUnbounded);
    lastWasGroup = false;
  }
  return null;
}

/**
 * 置き換える文字の中の $1・$<名前>・$&・$$ と、\n・\t・\\ を、当たった所から作る（正規表現のときだけ）。
 * 当たった所の文字は元の文字（全角を半角にする前）から取る
 */
function expandReplacement(replacement: string, original: string, match: RegExpExecArray): string {
  const indices = match.indices!;
  const group = (n: number) => {
    const span = indices[n];
    return span ? original.slice(span[0], span[1]) : "";
  };
  let out = "";
  for (let i = 0; i < replacement.length; i++) {
    const ch = replacement[i]!;
    const next = replacement[i + 1];
    if (ch === "\\" && next !== undefined && "nt\\".includes(next)) {
      out += next === "n" ? "\n" : next === "t" ? "\t" : "\\";
      i++;
      continue;
    }
    if (ch !== "$" || next === undefined) {
      out += ch;
      continue;
    }
    if (next === "$") {
      out += "$";
      i++;
    } else if (next === "&") {
      out += group(0);
      i++;
    } else if (next === "<") {
      const close = replacement.indexOf(">", i);
      const name = close > 0 ? replacement.slice(i + 2, close) : "";
      const span = name && indices.groups?.[name];
      if (close > 0 && indices.groups && name in indices.groups) {
        out += span ? original.slice(span[0], span[1]) : "";
        i = close;
      } else out += ch;
    } else if (next >= "0" && next <= "9") {
      // 2桁の番号は、その番号の括弧があるときだけ2桁として読む
      const two = replacement.slice(i + 1, i + 3);
      const count = match.length - 1;
      if (/^\d\d$/.test(two) && Number(two) >= 1 && Number(two) <= count) {
        out += group(Number(two));
        i += 2;
      } else if (Number(next) >= 1 && Number(next) <= count) {
        out += group(Number(next));
        i++;
      } else out += ch;
    } else out += ch;
  }
  return out;
}

/** 探す文字から、照らし合わせの道具を作る。正規表現が書き間違いや危ない形なら、理由を返す */
export function compileSearch({ query, regex }: SearchOptions): CompileResult {
  if (query === "") return { ok: false, message: msg.check.emptyQuery };
  if (query.length > MAX_QUERY_LENGTH) {
    return { ok: false, message: msg.check.queryTooLong(MAX_QUERY_LENGTH.toLocaleString("ja-JP")) };
  }
  const source = regex ? foldWidth(query) : escapeRegExp(foldWidth(query));
  if (regex) {
    const danger = regexDanger(source);
    if (danger) return { ok: false, message: danger };
  }
  let pattern: RegExp;
  try {
    pattern = new RegExp(source, "dgimu");
  } catch (e) {
    const detail = e instanceof Error ? e.message.replace(/^Invalid regular expression: /, "") : String(e);
    return { ok: false, message: msg.check.badRegex(detail) };
  }
  const tester = new RegExp(source, "imu");
  return {
    ok: true,
    matcher: {
      test: (text) => tester.test(foldWidth(text)),
      replace(text, replacement) {
        const folded = foldWidth(text);
        pattern.lastIndex = 0;
        let out = "";
        let last = 0;
        let found = false;
        for (let m = pattern.exec(folded); m; m = pattern.exec(folded)) {
          found = true;
          const [start, end] = m.indices![0]!;
          out += text.slice(last, start) + (regex ? expandReplacement(replacement, text, m) : replacement);
          last = end;
          // 長さ 0 の当たり（a* など）で止まらないよう、1文字（サロゲートペアは2つ分）進める
          if (start === end) {
            if (end >= folded.length) break;
            const code = folded.codePointAt(end)!;
            pattern.lastIndex = end + (code > 0xffff ? 2 : 1);
          }
        }
        return found ? out + text.slice(last) : null;
      },
    },
  };
}
