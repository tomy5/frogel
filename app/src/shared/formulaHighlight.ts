// 数式の文字を種類ごとに分ける（入力欄で色を付けるため）。列の設定の数式の欄と、セルの入力欄の両方が使う。
// 書きかけ（閉じていない [ や "）でも止まらずに分ける。式として正しいかは見ない（確かめるのは parse.ts）。DOM を使わない。

export type FormulaPartKind = "column" | "constant" | "function" | "string" | "number" | "plain";

/** 文字のひと続きとその種類。text をつなげると元の文字になる */
export type FormulaPart = { kind: FormulaPartKind; text: string };

const DIGIT = /[0-9.０-９．]/;
const WORD_START = /[A-Za-zＡ-Ｚａ-ｚ_]/;
const WORD = /[A-Za-z0-9_.Ａ-Ｚａ-ｚ０-９]/;

export function highlightFormula(text: string): FormulaPart[] {
  const parts: FormulaPart[] = [];
  const push = (kind: FormulaPartKind, s: string) => {
    if (s === "") return;
    const last = parts[parts.length - 1];
    if (last && last.kind === kind && kind === "plain") last.text += s;
    else parts.push({ kind, text: s });
  };
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text[i]!;
    // 列名。] は ]] と書く。閉じていなければ最後まで
    if (c === "[" || c === "［") {
      let j = i + 1;
      while (j < n) {
        const d = text[j]!;
        if (d === "]" || d === "］") {
          if (text[j + 1] === "]") {
            j += 2;
            continue;
          }
          j++;
          break;
        }
        j++;
      }
      push("column", text.slice(i, j));
      i = j;
      continue;
    }
    // 定数名。} は }} と書く。閉じていなければ最後まで
    if (c === "{" || c === "｛") {
      let j = i + 1;
      while (j < n) {
        const d = text[j]!;
        if (d === "}" || d === "｝") {
          if (text[j + 1] === "}") {
            j += 2;
            continue;
          }
          j++;
          break;
        }
        j++;
      }
      push("constant", text.slice(i, j));
      i = j;
      continue;
    }
    // 文字。" は "" と書く。閉じていなければ最後まで
    if (c === '"' || c === "“" || c === "”" || c === "＂") {
      let j = i + 1;
      while (j < n) {
        const d = text[j]!;
        if (d === '"' || d === "“" || d === "”" || d === "＂") {
          const e = text[j + 1];
          if (e === '"' || e === "“" || e === "”" || e === "＂") {
            j += 2;
            continue;
          }
          j++;
          break;
        }
        j++;
      }
      push("string", text.slice(i, j));
      i = j;
      continue;
    }
    // 数（1.5E3 も）
    if (DIGIT.test(c)) {
      let j = i + 1;
      while (j < n && DIGIT.test(text[j]!)) j++;
      if (j < n && /[eEｅＥ]/.test(text[j]!) && /[0-9+\-０-９＋－]/.test(text[j + 1] ?? "")) {
        j += 2;
        while (j < n && DIGIT.test(text[j]!)) j++;
      }
      push("number", text.slice(i, j));
      i = j;
      continue;
    }
    // 英字の言葉：後ろに ( があれば関数、TRUE・FALSE は値、AND・OR・NOT などはそのまま
    if (WORD_START.test(c)) {
      let j = i + 1;
      while (j < n && WORD.test(text[j]!)) j++;
      const word = text.slice(i, j);
      let k = j;
      while (k < n && (text[k] === " " || text[k] === "　")) k++;
      const call = text[k] === "(" || text[k] === "（";
      const upper = word.replace(/[Ａ-Ｚａ-ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)).toUpperCase();
      push(call ? "function" : upper === "TRUE" || upper === "FALSE" ? "number" : "plain", word);
      i = j;
      continue;
    }
    push("plain", c);
    i++;
  }
  return parts;
}

/** 見えるようにする空白の種類：半角の空白・タブ・全角の空白 */
export type WhitespaceKind = "space" | "tab" | "wide";

const WHITESPACE: Record<string, WhitespaceKind> = { " ": "space", "\t": "tab", "　": "wide" };

/** 文字を、空白（1文字ずつ）とそれ以外のひと続きに分ける。text をつなげると元の文字になる */
export function splitWhitespace(text: string): { ws: WhitespaceKind | null; text: string }[] {
  const out: { ws: WhitespaceKind | null; text: string }[] = [];
  let run = "";
  for (const c of text) {
    const ws = WHITESPACE[c];
    if (!ws) {
      run += c;
      continue;
    }
    if (run !== "") out.push({ ws: null, text: run });
    run = "";
    out.push({ ws, text: c });
  }
  if (run !== "") out.push({ ws: null, text: run });
  return out;
}
