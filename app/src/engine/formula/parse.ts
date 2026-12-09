// 計算列の数式を読む（字句に分け、構文木にする）。
// 書き方：列は [列名]、文字は "…"（" は "" と書く）、数は 1200 や 0.08、真偽値は TRUE・FALSE、関数は NAME(…)。
// 演算子は弱い順に OR、AND、NOT、比較（= <> < <= > >=）、&（文字をつなぐ）、+ -、* /、符号の -、^。
// 先頭の「=」は付けても読み飛ばす（Excel に慣れた人のくせ）。日本語入力で打った全角の記号・数字は半角として読む（"…" と [ ] の中はそのまま）
// ほかのテーブルの列は テーブル名[列名]（LOOKUP・EXISTS の中で使う）。テーブル名に空白や記号があるときは '売上 2026'[金額] と ' で囲む（' は '' と書く）

import type { ColumnMeta } from "../../shared/schema";
import { msg } from "../../shared/i18n";

export class FormulaError extends Error {
  constructor(
    message: string,
    /** 数式の中の位置（何文字目か。0 から）。分からなければ null */
    readonly at: number | null = null,
  ) {
    super(message);
  }
}

export type Node =
  | { k: "num"; v: number; at: number }
  | { k: "str"; v: string; at: number }
  | { k: "bool"; v: boolean; at: number }
  /** 列 [列名]。table はテーブル名を付けて書いたとき（商品[単価]）のテーブル名 */
  | { k: "col"; name: string; table?: string; at: number; end: number }
  /** 定数 {名前} */
  | { k: "const"; name: string; at: number; end: number }
  | { k: "un"; op: "-" | "+" | "NOT"; x: Node; at: number }
  | { k: "bin"; op: BinaryOp; a: Node; b: Node; at: number }
  | { k: "call"; name: string; args: Node[]; at: number };

export type BinaryOp = "+" | "-" | "*" | "/" | "^" | "&" | "=" | "<>" | "<" | "<=" | ">" | ">=" | "AND" | "OR";

type Token =
  | { t: "num"; v: number; at: number }
  | { t: "str"; v: string; at: number }
  | { t: "col"; v: string; table?: string; at: number; end: number }
  | { t: "const"; v: string; at: number; end: number }
  | { t: "ident"; v: string; at: number }
  | { t: "op"; v: string; at: number }
  | { t: "end"; at: number };

/** 全角の記号・英数字（！〜～）を半角に、全角の空白を半角に。“ ” は " に */
function halfWidth(c: string): string {
  const code = c.charCodeAt(0);
  if (code >= 0xff01 && code <= 0xff5e) return String.fromCharCode(code - 0xfee0);
  if (c === "　") return " ";
  if (c === "“" || c === "”") return '"';
  return c;
}

/** 言葉（関数名・テーブル名）に使える文字。英字・数字・かな・漢字など（記号と空白は使えない） */
const NAME_CHAR = /[\p{L}\p{N}\p{M}_.・]/u;

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = source.length;
  /** i の [ から ] までを列名として読む。at は（テーブル名から書いたときは、その初めの）位置 */
  const columnToken = (at: number, table: string | undefined): Token => {
    const open = i;
    let name = "";
    i++;
    for (;;) {
      if (i >= n) throw new FormulaError(msg.formula.noCloseBracket, open);
      const ch = source[i]!;
      if (ch === "]" || ch === "］") {
        if (source[i + 1] === "]") {
          name += "]";
          i += 2;
          continue;
        }
        i++;
        break;
      }
      name += ch;
      i++;
    }
    if (name.trim() === "") throw new FormulaError(msg.formula.emptyColumnRef, open);
    return table === undefined ? { t: "col", v: name, at, end: i } : { t: "col", v: name, table, at, end: i };
  };
  // 先頭の「=」（全角も）は読み飛ばす
  while (i < n && /\s/.test(source[i]!)) i++;
  if (i < n && halfWidth(source[i]!) === "=") i++;
  while (i < n) {
    const c = halfWidth(source[i]!);
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const at = i;
    if (c === "[") {
      tokens.push(columnToken(at, undefined));
      continue;
    }
    if (c === "'") {
      // ' で囲んだテーブル名（すぐあとに [列名] が続く）。そうでなければ、文字を ' で囲んだものとみなす
      let name = "";
      let j = i + 1;
      let closed = false;
      while (j < n) {
        if (halfWidth(source[j]!) === "'") {
          if (j + 1 < n && halfWidth(source[j + 1]!) === "'") {
            name += "'";
            j += 2;
            continue;
          }
          closed = true;
          j++;
          break;
        }
        name += source[j]!;
        j++;
      }
      if (!closed || name.trim() === "" || j >= n || halfWidth(source[j]!) !== "[") throw new FormulaError(msg.formula.singleQuote, at);
      i = j;
      tokens.push(columnToken(at, name));
      continue;
    }
    if (c === '"') {
      let text = "";
      i++;
      for (;;) {
        if (i >= n) throw new FormulaError(msg.formula.noCloseQuote, at);
        const ch = halfWidth(source[i]!) === '"' ? '"' : source[i]!;
        if (ch === '"') {
          if (i + 1 < n && halfWidth(source[i + 1]!) === '"') {
            text += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        // \n（改行）・\t（タブ）・\uXXXX（文字の番号）・\\（\ そのもの）。¥ も \ と同じに扱う
        // （日本語のキーボードでは \ が ¥ で入ることがあるため）。それ以外の \・¥ はそのままの文字
        if (ch === "\\" || ch === "¥") {
          const next = source[i + 1];
          if (next === "n" || next === "t") {
            text += next === "n" ? "\n" : "\t";
            i += 2;
            continue;
          }
          if (next === ch) {
            text += ch;
            i += 2;
            continue;
          }
          if (next === "u") {
            const hex = source.slice(i + 2, i + 6);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new FormulaError(msg.formula.badUnicodeEscape(ch), i);
            text += String.fromCharCode(parseInt(hex, 16));
            i += 6;
            continue;
          }
        }
        text += ch;
        i++;
      }
      tokens.push({ t: "str", v: text, at });
      continue;
    }
    if (c === "{") {
      // 定数。} は }} と書く
      let name = "";
      i++;
      for (;;) {
        if (i >= n) throw new FormulaError(msg.formula.noCloseBrace, at);
        const ch = source[i]!;
        if (ch === "}" || ch === "｝") {
          if (source[i + 1] === "}") {
            name += "}";
            i += 2;
            continue;
          }
          i++;
          break;
        }
        name += ch;
        i++;
      }
      if (name.trim() === "") throw new FormulaError(msg.formula.emptyConstantRef, at);
      tokens.push({ t: "const", v: name, at, end: i });
      continue;
    }
    if (/[0-9.]/.test(c)) {
      let text = "";
      while (i < n && /[0-9.]/.test(halfWidth(source[i]!))) text += halfWidth(source[i++]!);
      // 指数（1.5E3）
      if (i < n && /[eE]/.test(halfWidth(source[i]!)) && /[0-9+-]/.test(halfWidth(source[i + 1] ?? ""))) {
        text += "e";
        i++;
        if (/[+-]/.test(halfWidth(source[i]!))) text += halfWidth(source[i++]!);
        while (i < n && /[0-9]/.test(halfWidth(source[i]!))) text += halfWidth(source[i++]!);
      }
      const v = Number(text);
      if (!/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/.test(text) || !Number.isFinite(v)) throw new FormulaError(msg.formula.badNumber(text), at);
      tokens.push({ t: "num", v, at });
      continue;
    }
    if (NAME_CHAR.test(c)) {
      // 言葉：すぐあとに [ があればテーブル名（商品[単価]）、英字の言葉なら関数名など
      let j = i;
      while (j < n && NAME_CHAR.test(halfWidth(source[j]!))) j++;
      const raw = source.slice(i, j);
      if (j < n && halfWidth(source[j]!) === "[") {
        i = j;
        tokens.push(columnToken(at, raw));
        continue;
      }
      const text = [...raw].map(halfWidth).join("");
      if (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(text)) {
        i = j;
        tokens.push({ t: "ident", v: text.toUpperCase(), at });
        continue;
      }
      throw new FormulaError(msg.formula.unknownWord(raw), at);
    }
    const two = c + halfWidth(source[i + 1] ?? " ");
    if (two === "<>" || two === "<=" || two === ">=") {
      tokens.push({ t: "op", v: two, at });
      i += 2;
      continue;
    }
    if (two === "!=") throw new FormulaError(msg.formula.notEqualOp, at);
    if (two === "==") throw new FormulaError(msg.formula.equalOp, at);
    if (two === "&&" || two === "||") throw new FormulaError(msg.formula.logicOp(two, two === "&&" ? "AND" : "OR"), at);
    if ("+-*/^&=<>(),".includes(c)) {
      tokens.push({ t: "op", v: c, at });
      i++;
      continue;
    }
    if (c === ";") throw new FormulaError(msg.formula.semicolon, at);
    throw new FormulaError(msg.formula.badChar(source[i]!), at);
  }
  tokens.push({ t: "end", at: n });
  return tokens;
}

/**
 * 終わりの「)」が足りなければ、足りない数だけ後ろに足す（Excel と同じ。2026-12-09 に開発者が決めた）。
 * 足すのは式の終わりだけ。字句に分けられない（閉じていない " や ] がある）ときや、「)」が多すぎるときは、そのまま返す
 * （読むときに理由を出すため）
 */
export function closeParens(source: string): string {
  let tokens: Token[];
  try {
    tokens = tokenize(source);
  } catch {
    return source;
  }
  let depth = 0;
  for (const t of tokens) {
    if (t.t !== "op") continue;
    if (t.v === "(") depth++;
    else if (t.v === ")" && --depth < 0) return source;
  }
  return depth > 0 ? source.trimEnd() + ")".repeat(depth) : source;
}

const COMPARE = new Set(["=", "<>", "<", "<=", ">", ">="]);

/** 数式を構文木にする。書き方が正しくなければ FormulaError */
export function parse(source: string): Node {
  const tokens = tokenize(source);
  if (tokens.length === 1) throw new FormulaError(msg.formula.empty, 0);
  let p = 0;
  const peek = () => tokens[p]!;
  const isOp = (v: string) => {
    const t = peek();
    return t.t === "op" && t.v === v;
  };
  const isWord = (v: string) => {
    const t = peek();
    // AND・OR・NOT は、すぐあとに ( があれば関数
    return t.t === "ident" && t.v === v && !(tokens[p + 1]?.t === "op" && (tokens[p + 1] as { v: string }).v === "(");
  };
  const describe = (t: Token) =>
    t.t === "end"
      ? msg.formula.endOfFormula
      : msg.formula.quoted(
          t.t === "num"
            ? String(t.v)
            : t.t === "str"
              ? `"${t.v}"`
              : t.t === "col"
                ? columnRefText(t.table, t.v)
                : t.t === "const"
                  ? `{${t.v}}`
                  : String(t.v),
        );

  const orExpr = (): Node => {
    let a = andExpr();
    while (isWord("OR")) {
      const at = peek().at;
      p++;
      a = { k: "bin", op: "OR", a, b: andExpr(), at };
    }
    return a;
  };
  const andExpr = (): Node => {
    let a = notExpr();
    while (isWord("AND")) {
      const at = peek().at;
      p++;
      a = { k: "bin", op: "AND", a, b: notExpr(), at };
    }
    return a;
  };
  const notExpr = (): Node => {
    if (isWord("NOT")) {
      const at = peek().at;
      p++;
      return { k: "un", op: "NOT", x: notExpr(), at };
    }
    return compare();
  };
  const compare = (): Node => {
    let a = concat();
    for (;;) {
      const t = peek();
      if (t.t !== "op" || !COMPARE.has(t.v)) return a;
      p++;
      a = { k: "bin", op: t.v as BinaryOp, a, b: concat(), at: t.at };
    }
  };
  const concat = (): Node => {
    let a = additive();
    while (isOp("&")) {
      const at = peek().at;
      p++;
      a = { k: "bin", op: "&", a, b: additive(), at };
    }
    return a;
  };
  const additive = (): Node => {
    let a = multiplicative();
    for (;;) {
      const t = peek();
      if (t.t !== "op" || (t.v !== "+" && t.v !== "-")) return a;
      p++;
      a = { k: "bin", op: t.v, a, b: multiplicative(), at: t.at };
    }
  };
  const multiplicative = (): Node => {
    let a = unary();
    for (;;) {
      const t = peek();
      if (t.t !== "op" || (t.v !== "*" && t.v !== "/")) return a;
      p++;
      a = { k: "bin", op: t.v, a, b: unary(), at: t.at };
    }
  };
  // 符号は ^ より弱い（-2^2 は -(2^2) = -4。数学の書き方に合わせる）
  const unary = (): Node => {
    const t = peek();
    if (t.t === "op" && (t.v === "-" || t.v === "+")) {
      p++;
      return { k: "un", op: t.v, x: unary(), at: t.at };
    }
    return power();
  };
  const power = (): Node => {
    const a = primary();
    if (isOp("^")) {
      const at = peek().at;
      p++;
      return { k: "bin", op: "^", a, b: unary(), at };
    }
    return a;
  };
  const primary = (): Node => {
    const t = peek();
    switch (t.t) {
      case "num":
        p++;
        return { k: "num", v: t.v, at: t.at };
      case "str":
        p++;
        return { k: "str", v: t.v, at: t.at };
      case "col":
        p++;
        return t.table === undefined ? { k: "col", name: t.v, at: t.at, end: t.end } : { k: "col", name: t.v, table: t.table, at: t.at, end: t.end };
      case "const":
        p++;
        return { k: "const", name: t.v, at: t.at, end: t.end };
      case "ident": {
        p++;
        if (isOp("(")) {
          p++;
          const args: Node[] = [];
          if (!isOp(")")) {
            for (;;) {
              args.push(orExpr());
              if (isOp(",")) {
                p++;
                continue;
              }
              break;
            }
          }
          if (!isOp(")")) throw new FormulaError(msg.formula.noCloseParenFn(String(t.v), describe(peek())), peek().at);
          p++;
          return { k: "call", name: t.v, args, at: t.at };
        }
        if (t.v === "TRUE" || t.v === "FALSE") return { k: "bool", v: t.v === "TRUE", at: t.at };
        throw new FormulaError(msg.formula.unknownWord(String(t.v)), t.at);
      }
      case "op":
        if (t.v === "(") {
          p++;
          const x = orExpr();
          if (!isOp(")")) throw new FormulaError(msg.formula.noCloseParen(describe(peek())), peek().at);
          p++;
          return x;
        }
        throw new FormulaError(msg.formula.noValueBefore(describe(t)), t.at);
      case "end":
        throw new FormulaError(msg.formula.unfinished, t.at);
    }
  };

  const tree = orExpr();
  const rest = peek();
  if (rest.t !== "end") {
    if (rest.t === "op" && rest.v === ")") throw new FormulaError(msg.formula.tooManyParens, rest.at);
    throw new FormulaError(msg.formula.noOperatorBefore(describe(rest)), rest.at);
  }
  return tree;
}

/** テーブル名を数式に書く形（空白や記号があれば ' で囲む。' は '' と書く） */
export function tableRefText(name: string): string {
  const plain = [...name].every((c) => NAME_CHAR.test(halfWidth(c))) && !/^[0-9.]/.test(halfWidth(name[0] ?? "0"));
  return plain ? name : `'${name.replaceAll("'", "''")}'`;
}

/** 列を数式に書く形（[単価]。テーブル名を付けるときは 商品[単価]） */
export function columnRefText(table: string | undefined, name: string): string {
  const col = `[${name.replaceAll("]", "]]")}]`;
  return table === undefined ? col : tableRefText(table) + col;
}

/** 数式の中の列を、rewrite が返す形に書き換える（rewrite が null を返す列はそのまま）。読めない数式はそのまま */
function rewriteColumns(source: string, rewrite: (table: string | undefined, name: string) => string | null): string {
  let tokens: Token[];
  try {
    tokens = tokenize(source);
  } catch {
    return source;
  }
  let out = "";
  let last = 0;
  for (const t of tokens) {
    if (t.t !== "col") continue;
    const next = rewrite(t.table, t.v);
    if (next === null) continue;
    out += source.slice(last, t.at) + next;
    last = t.end;
  }
  return last === 0 ? source : out + source.slice(last);
}

/**
 * 数式の中の列名を書き換える（列名を変えたとき）。from の列を参照していなければ、元の文字のまま。
 * table：列のあるテーブルの名前。own：数式がそのテーブルの列のものか（なら [列名] も書き換える）。
 * table を省くと、テーブル名を付けずに書いた [列名] だけを書き換える
 */
export function renameColumnInFormula(source: string, from: string, to: string, table?: { name: string; own: boolean }): string {
  return rewriteColumns(source, (t, name) => {
    if (name !== from) return null;
    const hit = t === undefined ? (table === undefined || table.own) : t === table?.name;
    return hit ? columnRefText(t, to) : null;
  });
}

/** 数式の中のテーブル名を書き換える（テーブルの名前を変えたとき） */
export function renameTableInFormula(source: string, from: string, to: string): string {
  return rewriteColumns(source, (t, name) => (t === from ? columnRefText(to, name) : null));
}

/** 数式が参照している列（table は、テーブル名を付けて書いたときのテーブル名。重なりは1つに） */
export function referencedColumns(source: string): { table: string | undefined; name: string }[] {
  let tokens: Token[];
  try {
    tokens = tokenize(source);
  } catch {
    return [];
  }
  const seen = new Set<string>();
  const out: { table: string | undefined; name: string }[] = [];
  for (const t of tokens) {
    if (t.t !== "col") continue;
    const key = `${t.table ?? ""}\u0000${t.table === undefined ? "0" : "1"}\u0000${t.v}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ table: t.table, name: t.v });
  }
  return out;
}

/** 数式が参照している、同じテーブルの列名（テーブル名を付けずに書いたもの。重なりは1つに） */
export function referencedNames(source: string): string[] {
  return referencedColumns(source).flatMap((r) => (r.table === undefined ? [r.name] : []));
}

/** 数式の中の定数名を書き換える（定数の名前を変えたとき）。from の定数を使っていなければ、元の文字のまま */
export function renameConstantInFormula(source: string, from: string, to: string): string {
  let tokens: Token[];
  try {
    tokens = tokenize(source);
  } catch {
    return source;
  }
  let out = "";
  let last = 0;
  for (const t of tokens) {
    if (t.t !== "const" || t.v !== from) continue;
    out += source.slice(last, t.at) + `{${to.replaceAll("}", "}}")}}`;
    last = t.end;
  }
  return last === 0 ? source : out + source.slice(last);
}

/** 数式が使っている定数名（重なりは1つに） */
export function referencedConstants(source: string): string[] {
  try {
    return [...new Set(tokenize(source).flatMap((t) => (t.t === "const" ? [t.v] : [])))];
  } catch {
    return [];
  }
}

/** 列が持つ数式（計算列の数式と、集計行の集計の式） */
export type FormulaKey = "formula" | "summaryFormula";

/** 列が持つ数式の一覧 */
export function formulasOf(meta: ColumnMeta): { key: FormulaKey; source: string }[] {
  const out: { key: FormulaKey; source: string }[] = [];
  if (meta.formula !== undefined) out.push({ key: "formula", source: meta.formula });
  if (meta.summaryFormula !== undefined) out.push({ key: "summaryFormula", source: meta.summaryFormula });
  return out;
}

/** 列が持つ数式をすべて rewrite で書き換えた列の定義（変わらなければ meta のまま） */
export function rewriteFormulas(meta: ColumnMeta, rewrite: (source: string) => string): ColumnMeta {
  let out = meta;
  for (const { key, source } of formulasOf(meta)) {
    const next = rewrite(source);
    if (next !== source) out = { ...out, [key]: next };
  }
  return out;
}
