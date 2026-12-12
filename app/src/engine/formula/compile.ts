// 計算列の数式の型を確かめ、1行ずつ計算する関数にする。
// 型は保存の前に確かめる（[日付] + [テキスト] のような式は、行を計算する前にエラーにする）。
// 行ごとの計算で起きたこと（空の値・0 で割る など）は、その行だけのエラー（RowError）にして、理由を日本語で持つ。

import type { ColumnMeta, ColumnType, CurrencyCode, DatePattern, DatetimePattern } from "../../shared/schema";
import { CURRENCIES, DATETIME_PATTERNS, DATE_PATTERNS, DEFAULT_FORMAT } from "../../shared/schema";
import type { Column } from "../store/column";
import { MS_PER_DAY, daysFromYmd, formatDate, formatDatetime, formatValue, isoDatetime, partsFromDatetime, ymdFromDays } from "../types/values";
import { roundAgainst, roundSignificant } from "../io/parseNumber";
import { FormulaError, columnRefText, parse, type BinaryOp, type Node } from "./parse";
import { msg } from "../../shared/i18n";
import { aggregateUsage, functionUsage } from "../../shared/formulaGuide";
import { toFullwidth, toHalfwidth } from "./width";


/** 式の値の型。通貨は通貨の種類まで持つ */
export type ValueType =
  | { kind: "number" }
  | { kind: "currency"; code: CurrencyCode }
  | { kind: "date" }
  | { kind: "datetime" }
  | { kind: "text" }
  | { kind: "boolean" }
  /** IF の省いた「そうでないとき」など、空だけの値（ほかの型と合わせると、その型になる） */
  | { kind: "empty" };

/** 1行の計算で、その行だけ計算できなかった理由 */
export class RowError {
  constructor(readonly message: string) {}
}

/**
 * 空の値のために計算できなかった（[数量] が空 など）。行の計算ではほかのエラーと同じだが、
 * 集計の関数の中では空の値と同じに扱う（値なら飛ばし、条件なら合わない行にする。SQL の NULL と同じ）
 */
export class EmptyError extends RowError {}

/** 計算の途中の値。日付は日数、日時はミリ秒、空は null */
export type Value = number | string | boolean | null | RowError;

type Eval = (slot: number) => Value;

/** 数式から見える列 */
export type FormulaColumn = {
  meta: ColumnMeta;
  data: Column;
  /** 計算列なら、その行のエラーの理由（なければ null） */
  errorAt?: (slot: number) => string | null;
};

/** 数式から見えるテーブル（テーブル名を付けて書いた列 商品[単価] のため） */
export type FormulaTable = {
  id: string;
  name: string;
  /** 数式のあるテーブルそのものか */
  own: boolean;
  column(name: string): FormulaColumn | null;
  /** 行の数と、行のスロット（LOOKUP・EXISTS は絞り込みにかかわらず、すべての行から探す） */
  rowCount: number;
  slot(row: number): number;
  /** 行を足す・消す・並べ替えるたびに増える番号（LOOKUP・EXISTS の値から行への表を取っておくため。なければ取っておかない） */
  orderVersion?: number;
};

export type FormulaEnv = {
  /** 名前で列を探す（同じテーブルの列だけ） */
  column(name: string): FormulaColumn | null;
  /** 名前でテーブルを探す（なければ、ほかのテーブルの列は使えない） */
  table?(name: string): FormulaTable | null;
  /** 名前で定数を探す（ブックの定数。値は data の 0 番目に1つだけ持つ） */
  constant?(name: string): FormulaColumn | null;
  /** 今日（TODAY()）の日数 */
  today: number;
  /** 集計の関数（SUM など）で集める行。なければ集計の関数は使えない */
  rows?: AggregateRows;
  /** 集計行の式：列は集計の関数の中にしか書けない（どの行にも属さないため） */
  summary?: boolean;
};

/** 集計の関数で集める行 */
export type AggregateRows = {
  count: number;
  slot(row: number): number;
  /** エラーの理由に出す行番号（1 から） */
  rowNumber(row: number): number;
};

export type Compiled = {
  type: ValueType;
  /** 1行を計算する */
  evaluate: Eval;
  /** 参照している列の id */
  refs: Set<string>;
  /** 使っている定数の id */
  constRefs: Set<string>;
  /** 使っている、ほかのテーブルの列（tableRefKey の形） */
  tableRefs: Set<string>;
  /** TODAY() を使うか（日付が変わると値が変わる） */
  volatile: boolean;
};

const NUMBER: ValueType = { kind: "number" };
const TEXT: ValueType = { kind: "text" };
const BOOLEAN: ValueType = { kind: "boolean" };
const DATE: ValueType = { kind: "date" };
const DATETIME: ValueType = { kind: "datetime" };
const EMPTY: ValueType = { kind: "empty" };

/** 型の名前（読むたびに今の言語の表から引く） */
export function typeName(t: ValueType): string {
  if (t.kind === "currency") return msg.types.withSymbol(msg.types.currency, CURRENCIES[t.code].symbol);
  return t.kind === "empty" ? msg.formulaCheck.typeEmpty : msg.types[t.kind];
}

/** 列の型を、式の値の型にする（選択肢はテキストとして扱う） */
function columnValueType(meta: ColumnMeta): ValueType {
  switch (meta.type) {
    case "number":
      return NUMBER;
    case "currency":
      return { kind: "currency", code: meta.format.currency };
    case "date":
      return DATE;
    case "datetime":
      return DATETIME;
    case "boolean":
      return BOOLEAN;
    case "choice":
    case "text":
      return TEXT;
  }
}

/** 式の値の型を、計算列の型にする */
export function columnTypeOf(t: ValueType): ColumnType {
  switch (t.kind) {
    case "number":
    case "currency":
    case "date":
    case "datetime":
    case "text":
    case "boolean":
      return t.kind;
    case "empty":
      return "text";
  }
}

/** ほかのテーブルの列を表す文字（Compiled.tableRefs の要素） */
export const tableRefKey = (tableId: string, columnId: string): string => `${tableId}\u0000${columnId}`;

/**
 * 計算の途中の数を確かめる。数として表せなければ RowError。途中では丸めない
 * （1回ごとに丸めると、20 / 60 * 3000 が 0.333333333333333 * 3000 = 999.999999999999 になるため。2026-12-10 に直した）
 */
export function finish(v: number): number | RowError {
  if (!Number.isFinite(v)) return new RowError(msg.formulaCheck.notFinite);
  return Object.is(v, -0) ? 0 : v;
}

/**
 * 数を有効数字15桁に丸める。計算の結果を列に入れるとき（recalc.ts）と、数式の中で数を比べる・文字にする・探すとき、
 * FLOOR・MOD などで切り捨てる前に使う（0.1 + 0.2 を 0.3 として扱う）
 */
export function roundResult(v: number): number {
  // 整数（15桁まで）と NaN はそのまま（100万行で呼ぶので、関数を呼ばずに返す）
  if ((Math.floor(v) === v && v < 1e15 && v > -1e15) || v !== v) return v;
  return roundSignificant(v);
}

const isNum = (t: ValueType) => t.kind === "number" || t.kind === "currency";
const isTime = (t: ValueType) => t.kind === "date" || t.kind === "datetime";

/** 2つの型を、IF の結果などで1つにまとめる。まとまらなければ null */
function unify(a: ValueType, b: ValueType): ValueType | null {
  if (a.kind === "empty") return b;
  if (b.kind === "empty") return a;
  if (a.kind === "currency" && b.kind === "currency") return a.code === b.code ? a : null;
  if (a.kind === "currency" && b.kind === "number") return a;
  if (a.kind === "number" && b.kind === "currency") return b;
  if (isTime(a) && isTime(b)) return a.kind === b.kind ? a : DATETIME;
  return a.kind === b.kind ? a : null;
}

/** 日付の値（日数）を日時（ミリ秒）にそろえる */
function asMs(from: ValueType, e: Eval): Eval {
  if (from.kind !== "date") return e;
  return (s) => {
    const v = e(s);
    return typeof v === "number" ? v * MS_PER_DAY : v;
  };
}

/** 値を & でつなぐときの文字 */
function textOf(t: ValueType, v: Exclude<Value, RowError>): string {
  if (v === null) return "";
  switch (t.kind) {
    case "date":
      return formatDate(v as number, { decimals: null, thousands: false, currency: "JPY", datePattern: "yyyy-MM-dd" });
    case "datetime":
      return isoDatetime(v as number);
    case "boolean":
      return v ? "TRUE" : "FALSE";
    case "number":
    case "currency":
      return String(roundResult(v as number));
    default:
      return String(v);
  }
}

/** 今日の日数（その環境の日付） */
export function todayDays(now = new Date()): number {
  return daysFromYmd(now.getFullYear(), now.getMonth() + 1, now.getDate())!;
}

/** 計算列の数式を読み、型を確かめて、行を計算する関数にする。正しくなければ FormulaError */
export function compileFormula(source: string, env: FormulaEnv): Compiled {
  const tree = parse(source);
  const refs = new Set<string>();
  const constRefs = new Set<string>();
  const tableRefs = new Set<string>();
  let volatile = false;
  /** いま集計の関数の括弧の中にいるか（中では [列名] が列全体の値になる） */
  let aggregateDepth = 0;

  /** 空の値のときの理由（列なら列名を出す） */
  const emptyError = (node: Node) =>
    new EmptyError(
      node.k === "col"
        ? msg.formulaCheck.emptyColumn(node.name)
        : node.k === "const"
          ? msg.formulaCheck.emptyConstant(node.name)
          : msg.formulaCheck.emptyValue,
    );

  const compile = (node: Node): { type: ValueType; e: Eval } => {
    switch (node.k) {
      case "num":
        return { type: NUMBER, e: () => node.v };
      case "str":
        return { type: TEXT, e: () => node.v };
      case "bool":
        return { type: BOOLEAN, e: () => node.v };
      case "col": {
        if (node.table !== undefined) throw new FormulaError(msg.formulaCheck.tableRefOnlyInLookup(columnRefText(node.table, node.name)), node.at);
        const c = env.column(node.name);
        if (!c) throw new FormulaError(msg.formulaCheck.noSuchColumn(node.name), node.at);
        if (env.summary && aggregateDepth === 0) {
          throw new FormulaError(msg.formulaCheck.aggregateRowColumn(node.name.replaceAll("]", "]]")), node.at);
        }
        refs.add(c.meta.id);
        return { type: columnValueType(c.meta), e: readColumn(c, node.name) };
      }
      case "const": {
        const c = env.constant?.(node.name) ?? null;
        if (!c) throw new FormulaError(msg.formulaCheck.noSuchConstant(node.name), node.at);
        constRefs.add(c.meta.id);
        // 定数の値は1つだけ（どの行でも同じ）
        const read = readColumn(c, node.name);
        return { type: columnValueType(c.meta), e: () => read(0) };
      }
      case "un": {
        const x = compile(node.x);
        if (node.op === "NOT") {
          need(x.type, BOOLEAN, node.x, msg.formulaCheck.afterNot);
          return { type: BOOLEAN, e: strict1(x.e, node.x, (v) => !v) };
        }
        if (!isNum(x.type)) throw new FormulaError(msg.formulaCheck.signOnlyNumbers(node.op, typeName(x.type)), node.at);
        return { type: x.type, e: node.op === "-" ? strict1(x.e, node.x, (v) => -(v as number)) : x.e };
      }
      case "bin":
        return binary(node.op, node.a, node.b, node.at);
      case "call":
        return call(node);
    }
  };

  /** 列の値を読む */
  const readColumn = (c: FormulaColumn, name: string): Eval => {
    const { data, meta } = c;
    const errorAt = c.errorAt;
    const failed = (slot: number) => {
      const reason = errorAt?.(slot);
      return reason === null || reason === undefined ? null : new RowError(msg.formulaCheck.dependsOnFailed(name, reason));
    };
    if (meta.type === "boolean") return (s) => failed(s) ?? (data.isNull(s) ? null : data.get(s) === 1);
    if (meta.type === "choice") {
      const labels = new Map(meta.options.map((o) => [o.id, o.label]));
      return (s) => failed(s) ?? (data.isNull(s) ? null : (labels.get(data.get(s) as number) ?? null));
    }
    if (errorAt) return (s) => failed(s) ?? (data.isNull(s) ? null : data.get(s));
    return (s) => (data.isNull(s) ? null : data.get(s));
  };

  /** 型が want でなければ FormulaError */
  const need = (got: ValueType, want: ValueType, node: Node, where: string) => {
    if (got.kind === want.kind || got.kind === "empty") return;
    throw new FormulaError(msg.formulaCheck.needType(where, typeName(want), typeName(got)), node.at);
  };

  /** 1つの値の計算。空やエラーならそのまま返す */
  const strict1 = (e: Eval, node: Node, f: (v: number | string | boolean) => Value): Eval => (s) => {
    const v = e(s);
    if (v === null) return emptyError(node);
    if (v instanceof RowError) return v;
    return f(v);
  };

  const strict2 =
    (ea: Eval, a: Node, eb: Eval, b: Node, f: (x: number | string | boolean, y: number | string | boolean) => Value): Eval =>
    (s) => {
      const x = ea(s);
      if (x instanceof RowError) return x;
      if (x === null) return emptyError(a);
      const y = eb(s);
      if (y instanceof RowError) return y;
      if (y === null) return emptyError(b);
      return f(x, y);
    };

  const binary = (op: BinaryOp, an: Node, bn: Node, at: number): { type: ValueType; e: Eval } => {
    const a = compile(an);
    const b = compile(bn);
    const mismatch = (what: string) =>
      new FormulaError(msg.formulaCheck.cantOperate(typeName(a.type), typeName(b.type), what), at);
    switch (op) {
      case "&":
        return {
          type: TEXT,
          e: (s) => {
            const x = a.e(s);
            if (x instanceof RowError) return x;
            const y = b.e(s);
            if (y instanceof RowError) return y;
            return textOf(a.type, x) + textOf(b.type, y);
          },
        };
      case "AND":
      case "OR":
        need(a.type, BOOLEAN, an, msg.formulaCheck.leftOf(op));
        need(b.type, BOOLEAN, bn, msg.formulaCheck.rightOf(op));
        return { type: BOOLEAN, e: op === "AND" ? strict2(a.e, an, b.e, bn, (x, y) => !!x && !!y) : strict2(a.e, an, b.e, bn, (x, y) => !!x || !!y) };
      case "=":
      case "<>":
      case "<":
      case "<=":
      case ">":
      case ">=":
        return comparison(op, a, an, b, bn, at);
      case "+":
      case "-": {
        const sign = op === "+" ? 1 : -1;
        if (isNum(a.type) && isNum(b.type)) {
          const type = unify(a.type, b.type);
          if (!type) throw mismatch(op === "+" ? msg.formulaCheck.opAdd : msg.formulaCheck.opSubtract);
          // 元の数より15桁以上小さい差は計算の誤差として 0 にする（0.3 - 0.1 * 3 は 0）
          return {
            type,
            e: strict2(a.e, an, b.e, bn, (x, y) => finish(roundAgainst((x as number) + sign * (y as number), Math.max(Math.abs(x as number), Math.abs(y as number))))),
          };
        }
        // 日付 ± 日数、日時 ± 日数（小数で時刻も）
        if (isTime(a.type) && b.type.kind === "number") {
          if (a.type.kind === "date") {
            return {
              type: DATE,
              e: strict2(a.e, an, b.e, bn, (x, y) => {
                if (!Number.isInteger(y)) return new RowError(msg.formulaCheck.dateAddInteger);
                const days = (x as number) + sign * (y as number);
                return outsideYears(days) ? new RowError(msg.formulaCheck.dateRange) : days;
              }),
            };
          }
          return {
            type: DATETIME,
            e: strict2(a.e, an, b.e, bn, (x, y) => {
              const ms = Math.round((x as number) + sign * (y as number) * MS_PER_DAY);
              return outsideYears(Math.floor(ms / MS_PER_DAY)) ? new RowError(msg.formulaCheck.dateRange) : ms;
            }),
          };
        }
        if (op === "+" && a.type.kind === "number" && isTime(b.type)) return binary("+", bn, an, at);
        // 日付 - 日付 = 日数（日時が混ざれば、小数の日数）
        if (op === "-" && isTime(a.type) && isTime(b.type)) {
          if (a.type.kind === "date" && b.type.kind === "date") return { type: NUMBER, e: strict2(a.e, an, b.e, bn, (x, y) => (x as number) - (y as number)) };
          return {
            type: NUMBER,
            e: strict2(asMs(a.type, a.e), an, asMs(b.type, b.e), bn, (x, y) => finish(((x as number) - (y as number)) / MS_PER_DAY)),
          };
        }
        if (a.type.kind === "text" || b.type.kind === "text") {
          throw new FormulaError(msg.formulaCheck.textArithmetic(op === "+" ? msg.formulaCheck.opAdd : msg.formulaCheck.opSubtract), at);
        }
        throw mismatch(op === "+" ? msg.formulaCheck.opAdd : msg.formulaCheck.opSubtract);
      }
      case "*": {
        if (!isNum(a.type) || !isNum(b.type)) throw mismatch(msg.formulaCheck.opMultiply);
        if (a.type.kind === "currency" && b.type.kind === "currency") throw new FormulaError(msg.formulaCheck.currencyTimesCurrency, at);
        const type = a.type.kind === "currency" ? a.type : b.type;
        return { type, e: strict2(a.e, an, b.e, bn, (x, y) => finish((x as number) * (y as number))) };
      }
      case "/": {
        if (!isNum(a.type) || !isNum(b.type)) throw mismatch(msg.formulaCheck.opDivide);
        if (a.type.kind === "number" && b.type.kind === "currency") throw new FormulaError(msg.formulaCheck.numberDivCurrency, at);
        if (a.type.kind === "currency" && b.type.kind === "currency" && a.type.code !== b.type.code) throw mismatch(msg.formulaCheck.opDivide);
        const type = a.type.kind === "currency" && b.type.kind === "number" ? a.type : NUMBER;
        return {
          type,
          e: strict2(a.e, an, b.e, bn, (x, y) => ((y as number) === 0 ? new RowError(msg.formulaCheck.divByZero) : finish((x as number) / (y as number)))),
        };
      }
      case "^": {
        if (a.type.kind !== "number" || b.type.kind !== "number") throw new FormulaError(msg.formulaCheck.powerNumbersOnly, at);
        return { type: NUMBER, e: strict2(a.e, an, b.e, bn, (x, y) => finish((x as number) ** (y as number))) };
      }
    }
  };

  const comparison = (
    op: "=" | "<>" | "<" | "<=" | ">" | ">=",
    a: { type: ValueType; e: Eval },
    an: Node,
    b: { type: ValueType; e: Eval },
    bn: Node,
    at: number,
  ): { type: ValueType; e: Eval } => {
    // 日付・日時と "2026-12-01" のような文字を比べるときは、文字を日付として読む
    a = literalAsTime(an, b.type) ?? a;
    b = literalAsTime(bn, a.type) ?? b;
    let ea = a.e;
    let eb = b.e;
    if (isTime(a.type) && isTime(b.type) && a.type.kind !== b.type.kind) {
      ea = asMs(a.type, ea);
      eb = asMs(b.type, eb);
    } else if (!unify(a.type, b.type)) {
      throw new FormulaError(msg.formulaCheck.cantCompare(typeName(a.type), typeName(b.type)), at);
    }
    const test = (c: number): boolean => {
      switch (op) {
        case "=":
          return c === 0;
        case "<>":
          return c !== 0;
        case "<":
          return c < 0;
        case "<=":
          return c <= 0;
        case ">":
          return c > 0;
        case ">=":
          return c >= 0;
      }
    };
    const ordered = op !== "=" && op !== "<>";
    return {
      type: BOOLEAN,
      e: (s) => {
        const x = ea(s);
        if (x instanceof RowError) return x;
        const y = eb(s);
        if (y instanceof RowError) return y;
        // = と <> は空も比べられる（空どうしは等しい。空のセルと "" も等しい。ISBLANK と同じ）。大きい・小さいは、空では決められない
        if (x === null || y === null) {
          if (ordered) return emptyError(x === null ? an : bn);
          const same = (x ?? "") === (y ?? "");
          return test(same ? 0 : 1);
        }
        // 数は有効数字15桁に丸めてから比べる（計算の誤差で 0.1 + 0.2 = 0.3 が FALSE にならないように）
        if (typeof x === "number" && typeof y === "number") {
          const rx = roundResult(x);
          const ry = roundResult(y);
          return test(rx < ry ? -1 : rx > ry ? 1 : 0);
        }
        return test(x < y ? -1 : x > y ? 1 : 0);
      },
    };
  };

  /** 日付・日時と比べる文字（"2026-12-01"）を、日付・日時の値にする。そうでなければ null */
  const literalAsTime = (node: Node, other: ValueType): { type: ValueType; e: Eval } | null => {
    if (node.k !== "str" || !isTime(other)) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/.exec(node.v.trim());
    const days = m ? daysFromYmd(Number(m[1]), Number(m[2]), Number(m[3])) : null;
    const timeOk = !m || (Number(m[4] ?? 0) <= 23 && Number(m[5] ?? 0) <= 59 && Number(m[6] ?? 0) <= 59);
    if (!m || days === null || !timeOk) throw new FormulaError(msg.formulaCheck.badDateLiteral(node.v), node.at);
    if (m[4] === undefined && other.kind === "date") return { type: DATE, e: () => days };
    const ms = Number((m[7] ?? "").padEnd(3, "0"));
    const value = days * MS_PER_DAY + ((Number(m[4] ?? 0) * 60 + Number(m[5] ?? 0)) * 60 + Number(m[6] ?? 0)) * 1000 + ms;
    return { type: DATETIME, e: () => value };
  };

  const call = (node: Extract<Node, { k: "call" }>): { type: ValueType; e: Eval } => {
    const name = node.name;
    if (name === "LOOKUP" || name === "EXISTS") return lookup(node);
    const alias = Object.hasOwn(msg.formulaAliases, name) ? msg.formulaAliases[name as keyof typeof msg.formulaAliases] : undefined;
    if (alias) throw new FormulaError(alias, node.at);
    const n0 = node.args.length;
    // MIN・MAX は、引数が1つ（MIN([単価])）か、2つ目が条件（MAX([単価], [支店] = "東京")）なら集計。値を並べたら行ごとの関数
    if (AGGREGATES.has(name) || ((name === "MIN" || name === "MAX") && (n0 === 1 || (n0 === 2 && aggregateDepth === 0 && aggregateArgs(node).length === 2 && lastIsCondition)))) {
      return aggregate(node);
    }
    const fn = FUNCTIONS[name];
    if (!fn) throw new FormulaError(msg.formulaCheck.noSuchFunction(name), node.at);
    const n = node.args.length;
    if (name === "REPLACE" && n === 4) {
      throw new FormulaError(msg.formulaCheck.replaceByPosition(functionUsage(name)), node.at);
    }
    if (n < fn.min || n > fn.max) {
      const want = fn.min === fn.max ? msg.formulaCheck.wantExact(fn.min) : fn.max === Infinity ? msg.formulaCheck.wantAtLeast(fn.min) : msg.formulaCheck.wantRange(fn.min, fn.max);
      throw new FormulaError(msg.formulaCheck.argCount(name, want, n, functionUsage(name)), node.at);
    }
    if (name === "TODAY") volatile = true;
    return fn.compile(node, node.args.map(compile), { need, strict1, emptyError, today: env.today });
  };

  /** 2つ目の引数が条件か（MIN・MAX を集計として読むかを決める。直前の aggregateArgs で決める） */
  let lastIsCondition = false;
  /** 集計の関数の引数を、括弧の中として読む */
  const aggregateArgs = (node: Extract<Node, { k: "call" }>): Arg[] => {
    if (aggregateDepth > 0) throw new FormulaError(msg.formulaCheck.nestedAggregate(node.name), node.at);
    aggregateDepth++;
    try {
      const args = node.args.map(compile);
      lastIsCondition = args.length === 2 && args[1]!.type.kind === "boolean";
      return args;
    } finally {
      aggregateDepth--;
    }
  };

  /** 集計の関数：集める行の値を1つにまとめる。どの行でも同じ値になるので、初めに1回だけ計算する */
  const aggregate = (node: Extract<Node, { k: "call" }>): { type: ValueType; e: Eval } => {
    const name = node.name;
    const usage = aggregateUsage(name);
    const rows = env.rows;
    if (!rows) throw new FormulaError(msg.formulaCheck.notHere(name), node.at);
    const n = node.args.length;
    if (n < 1 || n > 2) throw new FormulaError(msg.formulaCheck.argCount(name, msg.formulaCheck.wantRange(1, 2), n, usage), node.at);
    const args = aggregateArgs(node);
    const value = args[0]!;
    const cond = args[1];
    if (cond && cond.type.kind !== "boolean" && cond.type.kind !== "empty") {
      throw new FormulaError(msg.formulaCheck.aggregateCondition(name, typeName(cond.type), usage), node.args[1]!.at);
    }
    let type: ValueType;
    const vt = value.type;
    switch (name) {
      case "COUNT":
        type = NUMBER;
        break;
      case "SUM":
      case "AVERAGE":
        if (!isNum(vt) && vt.kind !== "empty") throw new FormulaError(msg.formulaCheck.aggregateNeedNumber(name, typeName(vt)), node.args[0]!.at);
        type = vt.kind === "empty" ? NUMBER : vt;
        break;
      default:
        if (!isNum(vt) && !isTime(vt) && vt.kind !== "empty") throw new FormulaError(msg.formulaCheck.aggregateNeedNumberOrDate(name, typeName(vt)), node.args[0]!.at);
        type = vt.kind === "empty" ? NUMBER : vt;
    }
    const countTrue = name === "COUNT" && vt.kind === "boolean";
    let done = false;
    let result: Value = null;
    const run = (): Value => {
      let count = 0;
      let sum = 0;
      // いちばん大きい値の大きさ（足した結果に残る、それより15桁以上小さい誤差を 0 にするため）
      let largest = 0;
      let min = Infinity;
      let max = -Infinity;
      const collected: number[] | null = name === "MEDIAN" ? [] : null;
      const fail = (r: number, e: RowError) => new RowError(msg.formulaCheck.aggregateRowFailed(name, rows.rowNumber(r).toLocaleString("ja-JP"), e.message));
      for (let r = 0; r < rows.count; r++) {
        const s = rows.slot(r);
        if (cond) {
          const c = cond.e(s);
          if (c instanceof EmptyError || c === null || c === false) continue;
          if (c instanceof RowError) return fail(r, c);
        }
        const v = value.e(s);
        if (v === null || v instanceof EmptyError) continue;
        if (v instanceof RowError) return fail(r, v);
        if (countTrue) {
          if (v === true) count++;
          continue;
        }
        count++;
        if (typeof v !== "number") continue;
        sum += v;
        if (v > largest) largest = v;
        else if (-v > largest) largest = -v;
        if (v < min) min = v;
        if (v > max) max = v;
        collected?.push(v);
      }
      switch (name) {
        case "COUNT":
          return count;
        case "SUM":
          return finish(roundAgainst(sum, largest));
        case "AVERAGE":
          return count === 0 ? null : finish(roundAgainst(sum, largest) / count);
        case "MIN":
          return count === 0 ? null : min;
        case "MAX":
          return count === 0 ? null : max;
        default: {
          if (count === 0) return null;
          collected!.sort((a, b) => a - b);
          const mid = count >> 1;
          const m = count % 2 === 1 ? collected![mid]! : (collected![mid - 1]! + collected![mid]!) / 2;
          // 日付は日、日時はミリ秒の単位にする（真ん中の2つのあいだが半端になるときは、前に寄せる）
          return isTime(type) ? Math.floor(m) : finish(m);
        }
      }
    };
    return {
      type,
      e: () => {
        if (!done) {
          result = run();
          done = true;
        }
        return result;
      },
    };
  };

  /** LOOKUP・EXISTS の、テーブル名を付けて書いた列の引数（nth は何番目か） */
  const tableColumn = (node: Extract<Node, { k: "call" }>, nth: number, usage: string): { table: FormulaTable; column: FormulaColumn; name: string } => {
    const arg = node.args[nth - 1]!;
    if (arg.k !== "col" || arg.table === undefined) throw new FormulaError(msg.formulaCheck.lookupNeedsTableColumn(node.name, nth, usage), arg.at);
    const table = env.table?.(arg.table) ?? null;
    if (!table) throw new FormulaError(msg.formulaCheck.noSuchTable(arg.table), arg.at);
    const column = table.column(arg.name);
    if (!column) throw new FormulaError(msg.formulaCheck.noSuchTableColumn(table.name, arg.name), arg.at);
    if (table.own) refs.add(column.meta.id);
    else tableRefs.add(tableRefKey(table.id, column.meta.id));
    return { table, column, name: arg.name };
  };

  /**
   * LOOKUP(探す値, テーブル[探す列], テーブル[返す列][, 見つからないときの値])：探す列で探す値と等しい行の、返す列の値。
   * 見つからなければ（見つからないときの値がなければ）その行は計算できない。2行以上あっても計算できない（1行に決まらないため）。
   * EXISTS(探す値, テーブル[探す列])：探す列に探す値があるか。
   * 探す行は、絞り込みにかかわらずテーブルのすべての行。行ごとに探さず、初めに一度だけ値から行への表を作る
   */
  const lookup = (node: Extract<Node, { k: "call" }>): { type: ValueType; e: Eval } => {
    const name = node.name;
    const usage = functionUsage(name);
    const exists = name === "EXISTS";
    const n = node.args.length;
    const [min, max] = exists ? [2, 2] : [3, 4];
    if (n < min || n > max) {
      const want = min === max ? msg.formulaCheck.wantExact(min) : msg.formulaCheck.wantRange(min, max);
      throw new FormulaError(msg.formulaCheck.argCount(name, want, n, usage), node.at);
    }
    const valueNode = node.args[0]!;
    const value = compile(valueNode);
    const key = tableColumn(node, 2, usage);
    const keyType = columnValueType(key.column.meta);
    const vt = value.type;
    const comparable = vt.kind === "empty" || (unify(vt, keyType) !== null && !(isTime(vt) && isTime(keyType) && vt.kind !== keyType.kind));
    if (!comparable) {
      throw new FormulaError(msg.formulaCheck.lookupKeyType(key.table.name, key.name, typeName(keyType), typeName(vt)), valueNode.at);
    }
    const readKey = readColumn(key.column, key.name);
    const target = key.table;
    // 値から行への表（同じ値が2行以上あれば、その数を dups に持つ）
    let index: Map<number | string | boolean, number> | null = null;
    let dups: Map<number | string | boolean, number> | null = null;
    const build = () => {
      const found = lookupIndex(target, key.column, () => {
        const built: LookupIndex = { index: new Map(), dups: new Map() };
        for (let r = 0; r < target.rowCount; r++) {
          const slot = target.slot(r);
          const v = readKey(slot);
          if (v === null || v instanceof RowError) continue;
          if (built.index.has(v)) built.dups.set(v, (built.dups.get(v) ?? 1) + 1);
          else built.index.set(v, slot);
        }
        return built;
      });
      index = found.index;
      dups = found.dups;
    };
    if (exists) {
      return {
        type: BOOLEAN,
        e: (s) => {
          const v = value.e(s);
          if (v instanceof RowError) return v;
          if (v === null) return false;
          if (!index) build();
          return index!.has(typeof v === "number" ? roundResult(v) : v);
        },
      };
    }
    const result = tableColumn(node, 3, usage);
    if (result.table.id !== key.table.id) throw new FormulaError(msg.formulaCheck.lookupSameTable(name, usage), node.args[2]!.at);
    const resultType = columnValueType(result.column.meta);
    const fallbackNode = node.args[3];
    const fallback = fallbackNode ? compile(fallbackNode) : null;
    let type = resultType;
    if (fallback) {
      const t = unify(resultType, fallback.type);
      if (!t || (isTime(resultType) && isTime(fallback.type) && resultType.kind !== fallback.type.kind)) {
        throw new FormulaError(msg.formulaCheck.lookupFallbackType(typeName(resultType), typeName(fallback.type)), fallbackNode!.at);
      }
      type = t;
    }
    const readResult = readColumn(result.column, result.name);
    return {
      type,
      e: (s) => {
        const found = value.e(s);
        if (found instanceof RowError) return found;
        if (found === null) return emptyError(valueNode);
        // 計算した数で探すときは、列に入れる値と同じく有効数字15桁に丸める
        const v = typeof found === "number" ? roundResult(found) : found;
        if (!index) build();
        const count = dups!.get(v);
        if (count !== undefined) return new RowError(msg.formulaCheck.lookupDuplicate(target.name, key.name, textOf(vt, v), count.toLocaleString("ja-JP")));
        const slot = index!.get(v);
        if (slot === undefined) return fallback ? fallback.e(s) : new RowError(msg.formulaCheck.lookupNotFound(target.name, key.name, textOf(vt, v)));
        return readResult(slot);
      },
    };
  };

  const result = compile(tree);
  // 数値・通貨の結果は、最後に1回だけ有効数字15桁に丸める（途中は丸めない。列に入れる値・集計の式の結果になる）
  const root = result.e;
  const evaluate: Eval =
    result.type.kind === "number" || result.type.kind === "currency"
      ? (s) => {
          const v = root(s);
          return typeof v === "number" ? roundResult(v) : v;
        }
      : root;
  return { type: result.type, evaluate, refs, constRefs, tableRefs, volatile };
}

// ---- LOOKUP・EXISTS の値から行への表 ----

type LookupIndex = { index: Map<number | string | boolean, number>; dups: Map<number | string | boolean, number> };
type LookupEntry = LookupIndex & { version: number; orderVersion: number; rowCount: number; labels: string };

/**
 * 引く先の列ごとに、値から行への表を取っておく（再計算のたびに作り直さないため）。
 * 列の値（Column.version）・行の足し引きと並び（orderVersion）・選択肢の名前が変わったら作り直す。
 * 列を消すと WeakMap から自然に消える
 */
const lookupCache = new WeakMap<Column, LookupEntry>();

function lookupIndex(table: FormulaTable, column: FormulaColumn, build: () => LookupIndex): LookupIndex {
  const orderVersion = table.orderVersion;
  if (orderVersion === undefined) return build();
  const { data, meta } = column;
  // 選択肢の列は名前で引くので、名前が変わったら作り直す
  const labels = meta.type === "choice" ? JSON.stringify(meta.options.map((o) => [o.id, o.label])) : "";
  const cached = lookupCache.get(data);
  if (cached && cached.version === data.version && cached.orderVersion === orderVersion && cached.rowCount === table.rowCount && cached.labels === labels) return cached;
  const built = build();
  lookupCache.set(data, { ...built, version: data.version, orderVersion, rowCount: table.rowCount, labels });
  return built;
}

// ---- 関数 ----

type Arg = { type: ValueType; e: Eval };
type Helpers = {
  need(got: ValueType, want: ValueType, node: Node, where: string): void;
  strict1(e: Eval, node: Node, f: (v: number | string | boolean) => Value): Eval;
  emptyError(node: Node): RowError;
  today: number;
};
type FunctionDef = {
  min: number;
  max: number;
  compile(node: Extract<Node, { k: "call" }>, args: Arg[], h: Helpers): { type: ValueType; e: Eval };
};

/** 引数をすべて計算し、空やエラーがあればそれを返す */
function all(args: Arg[], nodes: Node[], h: Helpers, f: (vs: (number | string | boolean)[]) => Value): Eval {
  return (s) => {
    const vs: (number | string | boolean)[] = [];
    for (let i = 0; i < args.length; i++) {
      const v = args[i]!.e(s);
      if (v instanceof RowError) return v;
      if (v === null) return h.emptyError(nodes[i]!);
      vs.push(v);
    }
    return f(vs);
  };
}

function numberArg(fn: string, a: Arg, node: Node, where: string): void {
  if (!isNum(a.type) && a.type.kind !== "empty") throw new FormulaError(msg.formulaCheck.numberArg(fn, where, typeName(a.type)), node.at);
}

function textArg(fn: string, a: Arg, node: Node, where: string): void {
  if (a.type.kind !== "text" && a.type.kind !== "empty") {
    throw new FormulaError(msg.formulaCheck.textArg(fn, where, typeName(a.type)), node.at);
  }
}

function timeArg(fn: string, a: Arg, node: Node, where: string): void {
  if (!isTime(a.type) && a.type.kind !== "empty") throw new FormulaError(msg.formulaCheck.timeArg(fn, where, typeName(a.type)), node.at);
}

const chars = (s: string) => Array.from(s);

/** 文字の数（何文字目）を整数で受け取る。正しくなければ RowError */
function count(v: number | string | boolean, what: string, min: number): number | RowError {
  const n = v as number;
  if (!Number.isInteger(n) || n < min) return new RowError(msg.formulaCheck.countInteger(what, min, String(n)));
  return n;
}

const UNITS = ["year", "month", "day", "hour", "minute", "second"] as const;
type Unit = (typeof UNITS)[number];

/** 単位の引数（"day" など）。数式に直接書いた文字だけを受け付ける */
function unitArg(fn: string, node: Node, time: ValueType): Unit {
  const usage = (time.kind === "datetime" ? UNITS : UNITS.slice(0, 3)).map((u) => `"${u}"`).join(msg.formulaCheck.unitSeparator);
  if (node.k !== "str") throw new FormulaError(msg.formulaCheck.unitQuote(fn, usage), node.at);
  const u = node.v.trim().toLowerCase() as Unit;
  if (!UNITS.includes(u)) throw new FormulaError(msg.formulaCheck.badUnit(fn, node.v, usage), node.at);
  if (time.kind === "date" && (u === "hour" || u === "minute" || u === "second")) {
    throw new FormulaError(msg.formulaCheck.dateNoTime(fn, u), node.at);
  }
  return u;
}

/** 日数（1970-01-01 からの日数）が 1000〜9999 年の外か */
function outsideYears(days: number): boolean {
  if (!Number.isFinite(days)) return true;
  const [yy] = ymdFromDays(days);
  return yy < 1000 || yy > 9999;
}

/** 月を足す。月末を超えたら、その月の末日にする（1/31 + 1か月 = 2/28） */
function addMonths(days: number, months: number): number {
  const [y, m, d] = ymdFromDays(days);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12 + 1;
  for (let day = d; day >= 28; day--) {
    const r = daysFromYmd(ny, nm, day);
    if (r !== null) return r;
  }
  return daysFromYmd(ny, nm, d) ?? days;
}

/** 開始から終わりまでの、満の月数 */
function monthsBetween(a: number, b: number): number {
  const [y1, m1, d1] = ymdFromDays(a);
  const [y2, m2, d2] = ymdFromDays(b);
  let months = (y2 - y1) * 12 + (m2 - m1);
  if (months > 0 && d2 < d1) months--;
  if (months < 0 && d2 > d1) months++;
  return months;
}

const FUNCTIONS: Record<string, FunctionDef> = {
  IF: {
    min: 2,
    max: 3,
    compile(node, [c, t, f], h) {
      h.need(c!.type, BOOLEAN, node.args[0]!, msg.formulaCheck.ifCondition);
      const other = f ?? { type: EMPTY, e: () => null };
      const type = unify(t!.type, other.type);
      if (!type) throw new FormulaError(msg.formulaCheck.ifTypes(typeName(t!.type), typeName(other.type)), node.at);
      return {
        type,
        e: (s) => {
          const v = c!.e(s);
          if (v instanceof RowError) return v;
          if (v === null) return h.emptyError(node.args[0]!);
          return v ? t!.e(s) : other.e(s);
        },
      };
    },
  },
  IFS: {
    min: 2,
    max: Infinity,
    compile(node, args, h) {
      if (args.length % 2 !== 0) throw new FormulaError(msg.formulaCheck.ifsOdd, node.at);
      let type: ValueType = EMPTY;
      for (let i = 0; i < args.length; i += 2) {
        h.need(args[i]!.type, BOOLEAN, node.args[i]!, msg.formulaCheck.ifsCondition(i / 2 + 1));
        const u = unify(type, args[i + 1]!.type);
        if (!u) throw new FormulaError(msg.formulaCheck.ifsTypes(typeName(type), typeName(args[i + 1]!.type)), node.args[i + 1]!.at);
        type = u;
      }
      return {
        type,
        e: (s) => {
          for (let i = 0; i < args.length; i += 2) {
            const v = args[i]!.e(s);
            if (v instanceof RowError) return v;
            if (v === null) return h.emptyError(node.args[i]!);
            if (v) return args[i + 1]!.e(s);
          }
          return new RowError(msg.formulaCheck.ifsNoMatch);
        },
      };
    },
  },
  AND: {
    min: 1,
    max: Infinity,
    compile(node, args, h) {
      args.forEach((a, i) => h.need(a.type, BOOLEAN, node.args[i]!, msg.formulaCheck.fnArgs("AND")));
      return { type: BOOLEAN, e: all(args, node.args, h, (vs) => vs.every(Boolean)) };
    },
  },
  OR: {
    min: 1,
    max: Infinity,
    compile(node, args, h) {
      args.forEach((a, i) => h.need(a.type, BOOLEAN, node.args[i]!, msg.formulaCheck.fnArgs("OR")));
      return { type: BOOLEAN, e: all(args, node.args, h, (vs) => vs.some(Boolean)) };
    },
  },
  NOT: {
    min: 1,
    max: 1,
    compile(node, [a], h) {
      h.need(a!.type, BOOLEAN, node.args[0]!, msg.formulaCheck.fnArgs("NOT"));
      return { type: BOOLEAN, e: h.strict1(a!.e, node.args[0]!, (v) => !v) };
    },
  },
  ISBLANK: {
    min: 1,
    max: 1,
    compile(_node, [a]) {
      return {
        type: BOOLEAN,
        e: (s) => {
          const v = a!.e(s);
          return v instanceof RowError ? v : v === null || v === "";
        },
      };
    },
  },
  IFBLANK: {
    min: 2,
    max: 2,
    compile(node, [a, b]) {
      const type = unify(a!.type, b!.type);
      if (!type) throw new FormulaError(msg.formulaCheck.ifblankTypes(typeName(a!.type), typeName(b!.type)), node.at);
      return {
        type,
        e: (s) => {
          const v = a!.e(s);
          if (v instanceof RowError) return v;
          return v === null || v === "" ? b!.e(s) : v;
        },
      };
    },
  },
  ROUND: {
    min: 2,
    max: 2,
    compile(node, [a, d], h) {
      numberArg("ROUND", a!, node.args[0]!, msg.formulaCheck.argN(1));
      numberArg("ROUND", d!, node.args[1]!, msg.formulaCheck.argNamed(2, msg.formulaCheck.labelDigits));
      return {
        type: a!.type,
        e: all([a!, d!], node.args, h, ([x, y]) => {
          const digits = y as number;
          if (!Number.isInteger(digits) || digits < -15 || digits > 10) return new RowError(msg.formulaCheck.roundDigits(String(digits)));
          const p = 10 ** digits;
          // 四捨五入（負の数は絶対値で丸める。Excel と同じ）。
          // 掛け算の誤差（262144.035 * 100 = 26214403.499999996）は、有効数字15桁に丸めて消す。
          // 決まった小さな数を足して消すと、境目のすぐ下（0.4999999999）が切り上がり、大きな数では足りない
          const v = roundResult(x as number);
          return finish((Math.sign(v) * Math.round(roundResult(Math.abs(v) * p))) / p);
        }),
      };
    },
  },
  FLOOR: roundTo("FLOOR", Math.floor),
  CEILING: roundTo("CEILING", Math.ceil),
  ABS: {
    min: 1,
    max: 1,
    compile(node, [a], h) {
      numberArg("ABS", a!, node.args[0]!, msg.formulaCheck.theArg);
      return { type: a!.type, e: h.strict1(a!.e, node.args[0]!, (v) => Math.abs(v as number)) };
    },
  },
  PI: {
    min: 0,
    max: 0,
    compile() {
      // 円周率。ここでは丸めない（先に丸めると、PI() * 9 などで最後の桁がずれる）。計算の結果を入れるときに丸める
      return { type: NUMBER, e: () => Math.PI };
    },
  },
  SQRT: {
    min: 1,
    max: 1,
    compile(node, [a], h) {
      numberArg("SQRT", a!, node.args[0]!, msg.formulaCheck.theArg);
      return {
        type: NUMBER,
        e: h.strict1(a!.e, node.args[0]!, (v) => ((v as number) < 0 ? new RowError(msg.formulaCheck.sqrtNegative) : finish(Math.sqrt(v as number)))),
      };
    },
  },
  EXP: {
    min: 1,
    max: 1,
    compile(node, [a], h) {
      numberArg("EXP", a!, node.args[0]!, msg.formulaCheck.theArg);
      return { type: NUMBER, e: h.strict1(a!.e, node.args[0]!, (v) => finish(Math.exp(v as number))) };
    },
  },
  LN: {
    min: 1,
    max: 1,
    compile(node, [a], h) {
      numberArg("LN", a!, node.args[0]!, msg.formulaCheck.theArg);
      return {
        type: NUMBER,
        e: h.strict1(a!.e, node.args[0]!, (v) => ((v as number) <= 0 ? new RowError(msg.formulaCheck.lnNonPositive) : finish(Math.log(v as number)))),
      };
    },
  },
  MIN: minMax("MIN", Math.min),
  MAX: minMax("MAX", Math.max),
  LEN: {
    min: 1,
    max: 1,
    compile(node, [a], h) {
      textArg("LEN", a!, node.args[0]!, msg.formulaCheck.theArg);
      return { type: NUMBER, e: h.strict1(a!.e, node.args[0]!, (v) => chars(v as string).length) };
    },
  },
  LEFT: side("LEFT", (cs, n) => cs.slice(0, n)),
  RIGHT: side("RIGHT", (cs, n) => (n === 0 ? [] : cs.slice(-n))),
  MID: {
    min: 3,
    max: 3,
    compile(node, [t, st, n], h) {
      textArg("MID", t!, node.args[0]!, msg.formulaCheck.argN(1));
      numberArg("MID", st!, node.args[1]!, msg.formulaCheck.argN(2));
      numberArg("MID", n!, node.args[2]!, msg.formulaCheck.argN(3));
      return {
        type: TEXT,
        e: all([t!, st!, n!], node.args, h, ([x, a, b]) => {
          const from = count(a!, msg.formulaCheck.midStart, 1);
          if (from instanceof RowError) return from;
          const len = count(b!, msg.formulaCheck.charCount("MID"), 0);
          if (len instanceof RowError) return len;
          return chars(x as string).slice(from - 1, from - 1 + len).join("");
        }),
      };
    },
  },
  UPPER: textMap("UPPER", (s) => s.toUpperCase()),
  LOWER: textMap("LOWER", (s) => s.toLowerCase()),
  // 前後の空白を除き、中の続いた空白を1つにする（Excel と同じ）
  TRIM: textMap("TRIM", (s) => s.trim().replace(/ {2,}/g, " ")),
  // 半角と全角を行き来する（engine/formula/width.ts）。HALFWIDTH はカタカナを半角にしない
  FULLWIDTH: textMap("FULLWIDTH", toFullwidth),
  HALFWIDTH: textMap("HALFWIDTH", toHalfwidth),
  CONTAINS: {
    min: 2,
    max: 2,
    compile(node, [a, b], h) {
      textArg("CONTAINS", a!, node.args[0]!, msg.formulaCheck.argN(1));
      textArg("CONTAINS", b!, node.args[1]!, msg.formulaCheck.argN(2));
      return { type: BOOLEAN, e: all([a!, b!], node.args, h, ([x, y]) => (x as string).includes(y as string)) };
    },
  },
  REPLACE: {
    min: 3,
    max: 3,
    compile(node, [t, a, b], h) {
      textArg("REPLACE", t!, node.args[0]!, msg.formulaCheck.argN(1));
      textArg("REPLACE", a!, node.args[1]!, msg.formulaCheck.argN(2));
      textArg("REPLACE", b!, node.args[2]!, msg.formulaCheck.argN(3));
      return { type: TEXT, e: all([t!, a!, b!], node.args, h, ([x, from, to]) => replaceAllText(x as string, from as string, to as string)) };
    },
  },
  TODAY: {
    min: 0,
    max: 0,
    compile(_node, _args, h) {
      const today = h.today;
      return { type: DATE, e: () => today };
    },
  },
  MOD: {
    min: 2,
    max: 2,
    compile(node, [a, b], h) {
      numberArg("MOD", a!, node.args[0]!, msg.formulaCheck.argN(1));
      numberArg("MOD", b!, node.args[1]!, msg.formulaCheck.argNamed(2, msg.formulaCheck.labelDivisor));
      if (b!.type.kind === "currency") throw new FormulaError(msg.formulaCheck.modCurrency, node.args[1]!.at);
      return {
        type: a!.type,
        // 余りの符号は割る数に合わせる（Excel と同じ。MOD(-1, 3) は 2）
        e: all([a!, b!], node.args, h, ([x, y]) => ((y as number) === 0 ? new RowError(msg.formulaCheck.divByZero) : finish(roundAgainst((x as number) - (y as number) * Math.floor(roundResult((x as number) / (y as number))), Math.max(Math.abs(x as number), Math.abs(y as number)))))),
      };
    },
  },
  DATE: {
    min: 3,
    max: 3,
    compile(node, args, h) {
      args.forEach((a, i) => numberArg("DATE", a, node.args[i]!, msg.formulaCheck.argNamed(i + 1, [msg.formulaCheck.labelYear, msg.formulaCheck.labelMonth, msg.formulaCheck.labelDay][i]!)));
      return {
        type: DATE,
        e: all(args, node.args, h, ([y, m, d]) => {
          const days = Number.isInteger(y) && Number.isInteger(m) && Number.isInteger(d) ? daysFromYmd(y as number, m as number, d as number) : null;
          return days ?? new RowError(msg.formulaCheck.badDate(y as number, m as number, d as number));
        }),
      };
    },
  },
  WEEKDAY: {
    min: 1,
    max: 1,
    compile(node, [a], h) {
      timeArg("WEEKDAY", a!, node.args[0]!, msg.formulaCheck.theArg);
      const datetime = a!.type.kind === "datetime";
      // ISO と同じく月曜が 1、日曜が 7（1970-01-01 は木曜）
      return {
        type: NUMBER,
        e: h.strict1(a!.e, node.args[0]!, (v) => {
          const days = datetime ? Math.floor((v as number) / MS_PER_DAY) : (v as number);
          return ((((days + 3) % 7) + 7) % 7) + 1;
        }),
      };
    },
  },
  HOUR: timePart("HOUR", "h"),
  MINUTE: timePart("MINUTE", "m"),
  SECOND: timePart("SECOND", "s"),
  TEXT: {
    min: 2,
    max: 2,
    compile(node, [a, f], h) {
      const patternNode = node.args[1]!;
      if (patternNode.k !== "str") throw new FormulaError(msg.formulaCheck.textPatternQuote, patternNode.at);
      void f;
      const pattern = patternNode.v;
      const t = a!.type;
      if (isTime(t)) {
        const datetime = t.kind === "datetime";
        const dateOk = (DATE_PATTERNS as readonly string[]).includes(pattern);
        const datetimeOk = datetime && (DATETIME_PATTERNS as readonly string[]).includes(pattern);
        if (!dateOk && !datetimeOk) {
          const list = datetime ? [...new Set([...DATE_PATTERNS, ...DATETIME_PATTERNS])] : DATE_PATTERNS;
          throw new FormulaError(msg.formulaCheck.textPatternChoice(typeName(t), list.map((p) => `"${p}"`).join(msg.formulaCheck.patternSeparator), pattern), patternNode.at);
        }
        const format = { ...DEFAULT_FORMAT, datePattern: pattern as DatePattern, datetimePattern: pattern as DatetimePattern };
        return {
          type: TEXT,
          e: h.strict1(a!.e, node.args[0]!, (v) =>
            datetimeOk ? formatDatetime(v as number, format) : formatDate(datetime ? Math.floor((v as number) / MS_PER_DAY) : (v as number), format),
          ),
        };
      }
      if (isNum(t) || t.kind === "empty") {
        const m = /^(#,##)?0(?:\.(0{1,10}))?(%)?$/.exec(pattern);
        if (!m) throw new FormulaError(msg.formulaCheck.textNumberPattern(pattern), patternNode.at);
        const meta: ColumnMeta = {
          id: "",
          name: "",
          type: "number",
          format: { ...DEFAULT_FORMAT, decimals: m[2]?.length ?? 0, thousands: m[1] !== undefined, ...(m[3] && { percent: true }) },
          options: [],
          width: 0,
        };
        return { type: TEXT, e: h.strict1(a!.e, node.args[0]!, (v) => formatValue(meta, v as number)) };
      }
      throw new FormulaError(msg.formulaCheck.textNeedNumberOrDate(typeName(t)), node.args[0]!.at);
    },
  },
  YEAR: datePart("YEAR", 0),
  MONTH: datePart("MONTH", 1),
  DAY: datePart("DAY", 2),
  DATEADD: {
    min: 3,
    max: 3,
    compile(node, [d, n], h) {
      timeArg("DATEADD", d!, node.args[0]!, msg.formulaCheck.argN(1));
      numberArg("DATEADD", n!, node.args[1]!, msg.formulaCheck.argN(2));
      const unit = unitArg("DATEADD", node.args[2]!, d!.type);
      const datetime = d!.type.kind === "datetime";
      return {
        type: d!.type,
        e: all([d!, n!], node.args, h, ([x, y]) => {
          const amount = y as number;
          if (!Number.isInteger(amount)) return new RowError(msg.formulaCheck.dateaddInteger(String(amount)));
          const v = x as number;
          const days = datetime ? Math.floor(v / MS_PER_DAY) : v;
          const time = datetime ? v - days * MS_PER_DAY : 0;
          let next: number;
          switch (unit) {
            case "year":
              next = addMonths(days, amount * 12);
              break;
            case "month":
              next = addMonths(days, amount);
              break;
            case "day":
              next = days + amount;
              break;
            default: {
              const ms = v + amount * (unit === "hour" ? 3_600_000 : unit === "minute" ? 60_000 : 1000);
              return outsideYears(Math.floor(ms / MS_PER_DAY)) ? new RowError(msg.formulaCheck.dateaddRange) : ms;
            }
          }
          if (outsideYears(next)) return new RowError(msg.formulaCheck.dateaddRange);
          return datetime ? next * MS_PER_DAY + time : next;
        }),
      };
    },
  },
  DATEDIFF: {
    min: 3,
    max: 3,
    compile(node, [a, b], h) {
      timeArg("DATEDIFF", a!, node.args[0]!, msg.formulaCheck.argN(1));
      timeArg("DATEDIFF", b!, node.args[1]!, msg.formulaCheck.argN(2));
      const datetime = a!.type.kind === "datetime" || b!.type.kind === "datetime";
      const unit = unitArg("DATEDIFF", node.args[2]!, datetime ? DATETIME : DATE);
      const ea = datetime ? asMs(a!.type, a!.e) : a!.e;
      const eb = datetime ? asMs(b!.type, b!.e) : b!.e;
      return {
        type: NUMBER,
        e: all([{ type: a!.type, e: ea }, { type: b!.type, e: eb }], node.args, h, ([x, y]) => {
          const start = x as number;
          const end = y as number;
          const toDays = (v: number) => (datetime ? Math.floor(v / MS_PER_DAY) : v);
          switch (unit) {
            case "year":
              return Math.trunc(monthsBetween(toDays(start), toDays(end)) / 12);
            case "month":
              return monthsBetween(toDays(start), toDays(end));
            case "day":
              return datetime ? Math.trunc((end - start) / MS_PER_DAY) : end - start;
            default:
              return Math.trunc((end - start) / (unit === "hour" ? 3_600_000 : unit === "minute" ? 60_000 : 1000));
          }
        }),
      };
    },
  },
};

function roundTo(name: string, f: (v: number) => number): FunctionDef {
  return {
    min: 1,
    max: 2,
    compile(node, args, h) {
      numberArg(name, args[0]!, node.args[0]!, msg.formulaCheck.argN(1));
      if (args[1]) numberArg(name, args[1], node.args[1]!, msg.formulaCheck.argNamed(2, msg.formulaCheck.labelUnit));
      return {
        type: args[0]!.type,
        e: all(args, node.args, h, ([x, unit]) => {
          const u = (unit as number | undefined) ?? 1;
          if (u === 0) return new RowError(msg.formulaCheck.unitZero(name));
          return finish(f(roundResult((x as number) / u)) * u);
        }),
      };
    },
  };
}

function minMax(name: string, f: (...v: number[]) => number): FunctionDef {
  return {
    min: 1,
    max: Infinity,
    compile(node, args, h) {
      let type: ValueType = EMPTY;
      args.forEach((a, i) => {
        if (!isNum(a.type) && !isTime(a.type)) throw new FormulaError(msg.formulaCheck.needNumberOrDateArgs(name, typeName(a.type)), node.args[i]!.at);
        const u = unify(type, a.type);
        if (!u) throw new FormulaError(msg.formulaCheck.argTypes(name, typeName(type), typeName(a.type)), node.args[i]!.at);
        type = u;
      });
      const es = args.map((a) => ({ type: a.type, e: type.kind === "datetime" ? asMs(a.type, a.e) : a.e }));
      return { type, e: all(es, node.args, h, (vs) => f(...(vs as number[]))) };
    },
  };
}

function side(name: string, f: (cs: string[], n: number) => string[]): FunctionDef {
  return {
    min: 1,
    max: 2,
    compile(node, args, h) {
      textArg(name, args[0]!, node.args[0]!, msg.formulaCheck.argN(1));
      if (args[1]) numberArg(name, args[1], node.args[1]!, msg.formulaCheck.argN(2));
      return {
        type: TEXT,
        e: all(args, node.args, h, ([x, n]) => {
          const len = count(n ?? 1, msg.formulaCheck.charCount(name), 0);
          if (len instanceof RowError) return len;
          return f(chars(x as string), len).join("");
        }),
      };
    },
  };
}

function textMap(name: string, f: (s: string) => string): FunctionDef {
  return {
    min: 1,
    max: 1,
    compile(node, [a], h) {
      textArg(name, a!, node.args[0]!, msg.formulaCheck.theArg);
      return { type: TEXT, e: h.strict1(a!.e, node.args[0]!, (v) => f(v as string)) };
    },
  };
}

function datePart(name: string, index: 0 | 1 | 2): FunctionDef {
  return {
    min: 1,
    max: 1,
    compile(node, [a], h) {
      timeArg(name, a!, node.args[0]!, msg.formulaCheck.theArg);
      const datetime = a!.type.kind === "datetime";
      return {
        type: NUMBER,
        e: h.strict1(a!.e, node.args[0]!, (v) => ymdFromDays(datetime ? Math.floor((v as number) / MS_PER_DAY) : (v as number))[index]),
      };
    },
  };
}

/** 日時の時・分・秒 */
function timePart(name: string, part: "h" | "m" | "s"): FunctionDef {
  return {
    min: 1,
    max: 1,
    compile(node, [a], h) {
      if (a!.type.kind !== "datetime" && a!.type.kind !== "empty") {
        throw new FormulaError(msg.formulaCheck.needDateTime(name, typeName(a!.type)), node.args[0]!.at);
      }
      return { type: NUMBER, e: h.strict1(a!.e, node.args[0]!, (v) => partsFromDatetime(v as number)[part]) };
    },
  };
}

/** 探す文字の改行（\n）が当たる改行。Windows の改行（CR+LF）と CR だけの改行にも当てる */
const LINE_BREAK = "(?:\r\n|\r|\n)";
let lastFind: { from: string; re: RegExp } | null = null;

/** 探す文字をすべて置き換える。探す文字が空なら何もしない。探す文字の改行は、どの形の改行にも当てる */
export function replaceAllText(text: string, from: string, to: string): string {
  if (from === "") return text;
  if (!from.includes("\n")) return text.replaceAll(from, () => to);
  if (lastFind?.from !== from) {
    const pattern = from
      .split("\n")
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join(LINE_BREAK);
    lastFind = { from, re: new RegExp(pattern, "g") };
  }
  return text.replace(lastFind.re, () => to);
}

/** 集計の関数（列全体を1つの値にまとめる）。MIN・MAX は引数の形で、行ごとの関数と分ける */
const AGGREGATE_NAMES = ["SUM", "AVERAGE", "MEDIAN", "COUNT", "MIN", "MAX"];
const AGGREGATES = new Set(["SUM", "AVERAGE", "MEDIAN", "COUNT"]);

/** 使える関数の名前（入力の候補やヘルプに使う） */
export const FUNCTION_NAMES: readonly string[] = [...new Set([...Object.keys(FUNCTIONS), ...AGGREGATE_NAMES, "LOOKUP", "EXISTS"])].sort();

/** 式の結果の型に合う、列の型と書式の通貨 */
export function columnShapeOf(t: ValueType): { type: ColumnType; currency?: CurrencyCode } {
  return t.kind === "currency" ? { type: "currency", currency: t.code } : { type: columnTypeOf(t) };
}

export { FormulaError } from "./parse";
