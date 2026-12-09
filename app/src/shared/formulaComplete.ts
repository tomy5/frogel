// 数式の入力の候補（予測変換）。セルの入力欄と、列の設定の「数式」の欄の両方が使う。
// 打っている途中の言葉（カーソルの前）から、列名と関数名の候補を作る。DOM を使わない（単体テストで確かめる）。

import { guideFunctions } from "./formulaGuide";
import { msg } from "./i18n";

/** 候補の1つ。text を from〜to（元の文字の位置）と置き換え、caret をその中のカーソルの位置にする */
export type FormulaSuggestion = {
  kind: "column" | "function" | "constant" | "table";
  /** 一覧に出す名前（列名なら [単価]、関数なら SUM、定数なら {税率}、テーブルなら 商品[） */
  label: string;
  /** 一覧で名前の右に出す説明（関数の書き方と説明） */
  detail: string;
  text: string;
  caret: number;
};

export type FormulaSuggestions = { from: number; to: number; items: FormulaSuggestion[] };

/** 一度に出す候補の数 */
const MAX_SUGGESTIONS = 8;

type FunctionInfo = { name: string; usage: string; description: string };

/** 関数の一覧（数式の書き方のヘルプと同じもの。名前の順。今の言語の表から引く） */
export const formulaFunctions = (): readonly FunctionInfo[] =>
  guideFunctions()
    .flatMap((g) => g.entries)
    .filter((e) => /^[A-Z][A-Z0-9_.]*$/.test(e.name))
    .map((e) => ({ name: e.name, usage: e.usage, description: e.description }))
    .sort((a, b) => a.name.localeCompare(b.name));

/** 全角の英数字・記号を半角にする（日本語入力のまま打った SUM なども関数として探せるように） */
function halfWidth(text: string): string {
  return text.replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/　/g, " ");
}

/** 列名を [ ] で囲む（] は ]] と書く） */
function bracket(name: string): string {
  return `[${name.replaceAll("]", "]]")}]`;
}

/** 定数名を { } で囲む（} は }} と書く） */
function brace(name: string): string {
  return `{${name.replaceAll("}", "}}")}}`;
}

/** 候補に出す定数（名前と、一覧で名前の右に出す値） */
export type ConstantHint = { name: string; display: string };

/** 候補に出すテーブル（LOOKUP・EXISTS で使う 商品[単価] のため。名前と列名） */
export type TableHint = { name: string; columns: readonly string[] };

/** 言葉（テーブル名）に使える文字（engine/formula/parse.ts と同じ） */
const NAME_CHAR = /[\p{L}\p{N}\p{M}_.・]/u;

/** テーブル名を数式に書く形（空白や記号があれば ' で囲む。engine/formula/parse.ts の tableRefText と同じ） */
export function tableRefText(name: string): string {
  const plain = [...name].every((c) => NAME_CHAR.test(halfWidth(c))) && !/^[0-9.]/.test(halfWidth(name[0] ?? "0"));
  return plain ? name : `'${name.replaceAll("'", "''")}'`;
}

/** [ のすぐ前に書いたテーブル名（商品[ の「商品」、'売上 2026'[ の「売上 2026」）。なければ null */
function tableBefore(before: string): string | null {
  const quoted = /'((?:[^']|'')+)'$/.exec(before);
  if (quoted) return quoted[1]!.replaceAll("''", "'");
  const plain = /[\p{L}\p{N}\p{M}_.・]+$/u.exec(before);
  return plain && !/^[0-9.０-９．]/.test(plain[0]) ? plain[0] : null;
}

/** 前から一致するものを先に、そのあと途中に含むものを、元の順のまま並べる */
function rank<T>(items: readonly T[], key: (item: T) => string, query: string): T[] {
  const q = query.toLowerCase();
  const starts: T[] = [];
  const contains: T[] = [];
  for (const item of items) {
    const k = halfWidth(key(item)).toLowerCase();
    if (k.startsWith(q)) starts.push(item);
    else if (q !== "" && k.includes(q)) contains.push(item);
  }
  return [...starts, ...contains];
}

/**
 * text の caret の位置で出す候補。出さないときは null。
 * - [ の後ろ（] で閉じる前）：列名。打った文字で絞る
 * - 英字を打っている途中：関数名（前から一致）と、その文字を含む列名
 * - 英字でない言葉（「単価」など）を [ ] なしで打っている途中：その文字を含む列名
 * - { の後ろ（} で閉じる前）：定数名。言葉を打っている途中でも、その文字を含む定数を列名の後ろに出す
 * - " で囲んだ文字の中では出さない
 */
/**
 * 文字（" "）の中か、閉じていない列名（[ ）・定数名（{ ）の中かを、前から順に見て決める。
 * bracketAt は [ の位置、braceAt は { の位置（なければ -1）
 */
function scan(before: string): { inString: boolean; bracketAt: number; braceAt: number } {
  let inString = false;
  let bracketAt = -1;
  let braceAt = -1;
  for (let i = 0; i < before.length; i++) {
    const c = halfWidth(before[i]!);
    if (braceAt >= 0) {
      if (c === "}") {
        if (before[i + 1] === "}") i++;
        else braceAt = -1;
      }
      continue;
    }
    if (bracketAt >= 0) {
      if (c === "]") {
        if (before[i + 1] === "]") i++;
        else bracketAt = -1;
      }
      continue;
    }
    if (c === '"' || before[i] === "“" || before[i] === "”") inString = !inString;
    else if (!inString && c === "[") bracketAt = i;
    else if (!inString && c === "{") braceAt = i;
  }
  return { inString, bracketAt, braceAt };
}

export function formulaSuggestions(
  text: string,
  caret: number,
  columns: readonly string[],
  constants: readonly ConstantHint[] = [],
  tables: readonly TableHint[] = [],
): FormulaSuggestions | null {
  const before = text.slice(0, caret);
  const { inString, bracketAt, braceAt } = scan(before);
  if (inString) return null;
  if (braceAt >= 0) {
    // { の後ろ（} で閉じる前）：定数名。打った文字で絞る
    const query = halfWidth(before.slice(braceAt + 1)).trim();
    const close = /^[}｝]/.test(text.slice(caret)) ? 1 : 0;
    const items = rank(constants, (c) => c.name, query).slice(0, MAX_SUGGESTIONS).map(constantItem);
    return items.length > 0 ? { from: braceAt, to: caret + close, items } : null;
  }
  // ] がカーソルのすぐ後ろにあれば、一緒に置き換える（[単|] の | で選んでも ]] にならないように）
  const closeAfter = /^[\]］]/.test(text.slice(caret)) ? 1 : 0;

  if (bracketAt >= 0) {
    const query = halfWidth(before.slice(bracketAt + 1)).trim();
    // テーブル名のすぐあとの [ なら、そのテーブルの列名
    const tableName = tableBefore(before.slice(0, bracketAt));
    const table = tableName === null ? undefined : tables.find((t) => t.name === tableName);
    const items = rank(table ? table.columns : columns, (c) => c, query).slice(0, MAX_SUGGESTIONS).map((name) => columnItem(name));
    return items.length > 0 ? { from: bracketAt, to: caret + closeAfter, items } : null;
  }

  // カーソルの前の言葉（記号・空白・数で区切る）
  const word = /[^\s+\-*/^&=<>(),"“”[\]［］{}０-９0-9.．＋－＊／＾＆＝＜＞（）、，]+$/.exec(before);
  if (!word) return null;
  const from = caret - word[0].length;
  // 数の続き（1.5E3 の E など）は言葉にしない
  if (from > 0 && /[0-9.０-９．]/.test(before[from - 1]!)) return null;
  const query = halfWidth(word[0]);
  const items: FormulaSuggestion[] = [];
  if (/^[A-Za-z_]/.test(query)) {
    const q = query.toUpperCase();
    for (const f of formulaFunctions()) {
      if (f.name.startsWith(q)) items.push({ kind: "function", label: f.name, detail: `${f.usage}　${f.description}`, text: `${f.name}(`, caret: f.name.length + 1 });
    }
  }
  for (const name of rank(columns, (c) => c, query)) {
    if (name.toLowerCase() !== query.toLowerCase() && !halfWidth(name).toLowerCase().includes(query.toLowerCase())) continue;
    items.push(columnItem(name));
  }
  for (const c of rank(constants, (c) => c.name, query)) {
    if (!halfWidth(c.name).toLowerCase().includes(query.toLowerCase())) continue;
    items.push(constantItem(c));
  }
  // テーブル名（打つと 商品[ まで入り、続けてそのテーブルの列名の候補が出る）
  const tableQuery = query.replace(/^'/, "").toLowerCase();
  for (const t of rank(tables, (t) => t.name, tableQuery)) {
    if (!halfWidth(t.name).toLowerCase().includes(tableQuery)) continue;
    const text = `${tableRefText(t.name)}[`;
    items.push({ kind: "table", label: text, detail: msg.engineCommon.suggestTable, text, caret: text.length });
  }
  return items.length > 0 ? { from, to: caret, items: items.slice(0, MAX_SUGGESTIONS) } : null;
}

function columnItem(name: string): FormulaSuggestion {
  const text = bracket(name);
  return { kind: "column", label: text, detail: msg.engineCommon.suggestColumn, text, caret: text.length };
}

function constantItem(c: ConstantHint): FormulaSuggestion {
  const text = brace(c.name);
  return { kind: "constant", label: text, detail: c.display === "" ? msg.engineCommon.suggestConstantEmpty : msg.engineCommon.suggestConstant(c.display), text, caret: text.length };
}

/** 候補を選んだあとの文字とカーソルの位置 */
export function applySuggestion(text: string, at: FormulaSuggestions, item: FormulaSuggestion): { text: string; caret: number } {
  return { text: text.slice(0, at.from) + item.text + text.slice(at.to), caret: at.from + item.caret };
}

/** 表を押して入れた列名の場所（続けて押したら、ここを置き換える）。text は入れたあとの欄の中身 */
export type ColumnPick = { from: number; to: number; text: string };

/** before の後ろに値（列名）を置けるか：先頭（「=」だけも）、( , 計算の記号、AND・OR・NOT のあと */
function valuePosition(before: string): boolean {
  const s = halfWidth(before).trimEnd();
  if (s === "") return true;
  if ("(,+-*/^&=<>、".includes(s[s.length - 1]!)) return true;
  return /(?:^|[^A-Za-z0-9_])(?:AND|OR|NOT)$/i.test(s);
}

/**
 * 数式を打っている途中で表の列を押したときに、列名を入れる場所（start〜end は欄で選んでいる範囲）。入れられなければ null。
 * - 押して列名を入れた直後（そのあと何も打っていない）なら、その列名と置き換える
 * - 閉じていない [ の中なら、[ から閉じる ] までを置き換える
 * - 値を置ける位置（valuePosition）なら、選んでいる範囲と置き換える
 * - 文字（" "）の中や、[単価] の直後のような値を置けない位置では入れない
 */
export function columnPickRange(text: string, start: number, end: number, last: ColumnPick | null): { from: number; to: number } | null {
  if (last && last.text === text && start === end && start === last.to) return { from: last.from, to: last.to };
  const { inString, bracketAt, braceAt } = scan(text.slice(0, start));
  if (inString || braceAt >= 0) return null;
  if (bracketAt >= 0) {
    if (!valuePosition(text.slice(0, bracketAt))) return null;
    // 閉じる ] まで（]] は列名の中の ]）。閉じていなければカーソルまで
    const close = /^(?:[^\]］]|\]\])*[\]］]/.exec(text.slice(end));
    return { from: bracketAt, to: end + (close ? close[0].length : 0) };
  }
  return valuePosition(text.slice(0, start)) ? { from: start, to: end } : null;
}

/** columnPickRange の場所に列名を入れたあとの欄の中身・カーソルの位置・入れた場所 */
export function applyColumnPick(text: string, at: { from: number; to: number }, name: string): { text: string; caret: number; pick: ColumnPick } {
  const ref = bracket(name);
  const next = text.slice(0, at.from) + ref + text.slice(at.to);
  const caret = at.from + ref.length;
  return { text: next, caret, pick: { from: at.from, to: caret, text: next } };
}

/** 関数の書き方の1つ分（引数の説明を出すとき、今打っている引数は active） */
export type HintPart = { text: string; active: boolean };

/** カーソルのある関数の括弧の中で出す、引数の説明 */
export type ArgumentHint = { name: string; description: string; parts: HintPart[] };

/**
 * text の caret の位置が関数の括弧の中なら、その関数の書き方を、今打っている引数に印を付けて返す。そうでなければ null。
 * 入れ子なら、いちばん内側の関数。" " の中・[ ] の中・{ } の中の記号は数えない
 */
export function argumentHint(text: string, caret: number): ArgumentHint | null {
  const before = text.slice(0, caret);
  const stack: { name: string | null; arg: number }[] = [];
  let inString = false;
  for (let i = 0; i < before.length; i++) {
    const raw = before[i]!;
    const c = halfWidth(raw);
    if (inString) {
      if (c === '"' || raw === "“" || raw === "”") inString = false;
      continue;
    }
    if (c === '"' || raw === "“" || raw === "”") inString = true;
    else if (c === "[" || c === "{") {
      // 閉じるまで飛ばす（]] と }} は閉じ記号そのもの）
      const close = c === "[" ? "]" : "}";
      let j = i + 1;
      for (; j < before.length; j++) {
        if (halfWidth(before[j]!) !== close) continue;
        if (before[j + 1] === before[j]) j++;
        else break;
      }
      i = j;
    } else if (c === "(") {
      const word = /([A-Za-zＡ-Ｚａ-ｚ][A-Za-z0-9_.Ａ-Ｚａ-ｚ０-９]*)\s*$/.exec(before.slice(0, i));
      stack.push({ name: word ? halfWidth(word[1]!).toUpperCase() : null, arg: 0 });
    } else if (c === ")") stack.pop();
    else if ((c === "," || raw === "、") && stack.length > 0) stack[stack.length - 1]!.arg++;
  }
  if (inString && stack.length === 0) return null;
  const top = stack.at(-1);
  if (!top?.name) return null;
  const fn = formulaFunctions().find((f) => f.name === top.name);
  if (!fn) return null;
  const m = /^([A-Z0-9_.]+)\((.*)\)$/.exec(fn.usage);
  if (!m) return { name: fn.name, description: fn.description, parts: [{ text: fn.usage, active: false }] };
  // 「値[, 条件]」は「値, [条件]」として1つずつに分ける
  const args = m[2] === "" ? [] : m[2]!.replace(/\[, /g, ", [").split(", ");
  const variadic = args.at(-1) === "…";
  const active = top.arg < args.length ? top.arg : variadic ? args.length - 1 : -1;
  const parts: HintPart[] = [{ text: `${m[1]}(`, active: false }];
  args.forEach((a, i) => {
    if (i > 0) parts.push({ text: ", ", active: false });
    parts.push({ text: a, active: i === active });
  });
  parts.push({ text: ")", active: false });
  return { name: fn.name, description: fn.description, parts };
}
