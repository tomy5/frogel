// CSV の項目を受け取る側（CsvSink）。
// - CsvPreviewSink：先頭の行だけ集めて型を推定する（読み込む前の確認の画面用）
// - CsvImportSink：決めた型で、列ストアへ直接書き込む

import { CHOICE_COLOR_ORDER, DEFAULT_DATETIME_PATTERN, DEFAULT_FORMAT, MAX_CHOICES, defaultWidth, type ColumnMeta, type DatetimePattern } from "../../shared/schema";
import type { ImportColumnSpec, ImportFailure } from "../../shared/protocol";
import { MAX_TEXT_LENGTH, textOverLimit, truncateText } from "../../shared/textLimit";

/** 桁が多いため丸めて読んだ値の数・10万字を超えた値の数（列ごと） */
export type ImportRounded = { columnName: string; count: number };
import { createColumn, TypedColumn, type Column } from "../store/column";
import { Table, isDefaultColumnName } from "../store/table";
import {
  fromPercent,
  parseBoolean,
  parseCurrency,
  parseDate,
  parseDatetime,
  parseDatetimeAscii,
  parseYmdAscii,
  type ParseContext,
} from "../types/values";
import { CsvSyntaxError, type CsvSink } from "./csvTokenizer";
import { numberParse, parseExponent, parseNumber } from "./parseNumber";
import { SYMBOL_TO_CURRENCY } from "../types/infer";
import { defaultColumnName, msg } from "../../shared/i18n";

/** 半角空白・タブ・全角空白 */
function isSpaceCode(c: number): boolean {
  return c === 0x20 || c === 0x09 || c === 0x3000;
}

/** 見出しの空欄と重複を直す（空欄は「列3」、重複は「金額 (2)」） */
export function uniqueNames(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((name, i) => {
    const base = name === "" ? defaultColumnName(i + 1) : name;
    let candidate = base;
    for (let n = 2; used.has(candidate); n++) candidate = `${base} (${n})`;
    used.add(candidate);
    return candidate;
  });
}

function tooManyFields(columnCount: number, row: number): CsvSyntaxError {
  return new CsvSyntaxError(msg.io.tooManyFields(columnCount), row);
}

function hasContent(text: string, start: number, end: number): boolean {
  for (let i = start; i < end; i++) if (!isSpaceCode(text.charCodeAt(i))) return true;
  return false;
}

/** 先頭 maxRows 行の値（空欄を除く）を列ごとに集める */
export class CsvPreviewSink implements CsvSink {
  header: string[] = [];
  values: string[][] = [];
  rows = 0;
  private headerDone = false;

  constructor(private readonly maxRows: number) {}

  get done(): boolean {
    return this.rows >= this.maxRows;
  }

  field(col: number, text: string, start: number, end: number): void {
    if (!this.headerDone) {
      this.header[col] = text.slice(start, end).trim();
      return;
    }
    if (this.done) return;
    if (col >= this.header.length) {
      if (hasContent(text, start, end)) throw tooManyFields(this.header.length, this.rows + 1);
      return;
    }
    if (hasContent(text, start, end)) this.values[col]!.push(text.slice(start, end));
  }

  endRow(_fieldCount: number, blank: boolean): void {
    if (!this.headerDone) {
      this.headerDone = true;
      this.header = uniqueNames(this.header);
      this.values = this.header.map(() => []);
      return;
    }
    if (!blank && !this.done) this.rows++;
  }

  get hasHeader(): boolean {
    return this.headerDone;
  }
}

const MAX_EXAMPLES = 5;

const UNSET = 0;
const VALUE = 1;
const NULL = 2;

const KIND_NUMBER = 0;
const KIND_CURRENCY = 1;
const KIND_DATE = 2;
const KIND_BOOLEAN = 3;
const KIND_CHOICE = 4;
const KIND_TEXT = 5;
const KIND_DATETIME = 6;

const KINDS = {
  number: KIND_NUMBER,
  currency: KIND_CURRENCY,
  date: KIND_DATE,
  datetime: KIND_DATETIME,
  boolean: KIND_BOOLEAN,
  choice: KIND_CHOICE,
  text: KIND_TEXT,
};

/** 決めた型で、列ストアへ直接書き込む。行の配列は作らず、1行分の作業領域を使い回す */
export class CsvImportSink implements CsvSink {
  private header: string[] = [];
  private headerDone = false;
  private columns: Column[] = [];
  private metas: ColumnMeta[] = [];
  private kinds = new Uint8Array(0);
  private choiceLookup: (Map<string, number> | null)[] = [];
  private rowCount = 0;
  private readonly failures: ImportFailure[] = [];
  /** 列ごとの、桁が多いため丸めて読んだ値の数 */
  private rounded: number[] = [];
  /** 列ごとの、10万字を超えた値の数 */
  private tooLong: number[] = [];

  private stagedState = new Uint8Array(0);
  private stagedNumber = new Float64Array(0);
  private stagedText: string[] = [];

  /** truncateLongText：10万字を超えた値を切り詰めて読む（しなければ数えるだけ。呼ぶ側が読み込みをやめる） */
  constructor(
    private readonly specs: readonly ImportColumnSpec[],
    private readonly ctx: ParseContext,
    private readonly truncateLongText = false,
    /** 指数の形（1e-21）も数として読む。Excel のセルの数を渡すとき（CSV では部品番号などを数に化けさせないよう読まない） */
    private readonly exponent = false,
  ) {}

  field(col: number, text: string, start: number, end: number): void {
    if (!this.headerDone) {
      this.header[col] = text.slice(start, end).trim();
      return;
    }
    if (col >= this.columns.length) {
      if (hasContent(text, start, end)) throw tooManyFields(this.columns.length, this.rowCount + 1);
      return;
    }
    const kind = this.kinds[col]!;
    if (kind === KIND_TEXT) {
      if (start === end) this.stagedState[col] = NULL;
      else {
        this.stagedState[col] = VALUE;
        let value = text.slice(start, end);
        // 1セル10万字まで。長さが上限以下なら数えない（ふつうの値では何もしない）
        if (end - start > MAX_TEXT_LENGTH && textOverLimit(value) !== null) {
          this.tooLong[col]!++;
          if (this.truncateLongText) value = truncateText(value);
        }
        this.stagedText[col] = value;
      }
      return;
    }
    // 前後の空白を除く（配列を作らないよう、ここで直接数える）
    let s = start;
    let e = end;
    while (s < e && isSpaceCode(text.charCodeAt(s))) s++;
    while (e > s && isSpaceCode(text.charCodeAt(e - 1))) e--;
    if (s === e) {
      this.stagedState[col] = NULL;
      return;
    }
    let value: number | null;
    if (kind === KIND_NUMBER) {
      const n = parseNumber(text, s, e, true, true);
      // 全角数字などは、正規化してから読み直す
      const exp = Number.isNaN(n) && this.exponent ? parseExponent(text.slice(s, e), true) : undefined;
      value = exp !== undefined ? (Number.isNaN(exp) ? null : exp) : Number.isNaN(n) ? this.slowNumber(text.slice(s, e)) : n;
      if (numberParse.rounded) this.rounded[col]!++;
    } else if (kind === KIND_DATE) {
      const fast = parseYmdAscii(text, s, e);
      value = fast === undefined ? parseDate(text.slice(s, e), this.ctx) : fast;
    } else if (kind === KIND_DATETIME) {
      const fast = parseDatetimeAscii(text, s, e);
      value = fast === undefined ? parseDatetime(text.slice(s, e), this.ctx) : fast;
    } else {
      const raw = text.slice(s, e);
      switch (kind) {
        case KIND_CURRENCY: {
          const parsed = parseCurrency(raw, true);
          // 列の通貨と違う記号の値（円の列の「€20」など）は、型に合わない値にする。数だけを取ると、黙って別の通貨になるため。
          // 型に合わない値のある列は、呼ぶ側がテキストの列として読み直して知らせる（「¥」と「円」はどちらも円）
          const symbolCurrency = parsed?.symbol ? SYMBOL_TO_CURRENCY[parsed.symbol] : undefined;
          value = parsed === null || (symbolCurrency !== undefined && symbolCurrency !== this.metas[col]!.format.currency) ? null : parsed.value;
          if (value !== null && numberParse.rounded) this.rounded[col]!++;
          break;
        }
        case KIND_BOOLEAN:
          value = parseBoolean(raw);
          break;
        default:
          value = this.choiceId(col, raw);
      }
    }
    if (value === null) {
      this.stagedState[col] = NULL;
      this.recordFailure(col, text.slice(start, end));
      return;
    }
    this.stagedState[col] = VALUE;
    this.stagedNumber[col] = value;
  }

  endRow(_fieldCount: number, blank: boolean): void {
    if (!this.headerDone) {
      this.startColumns();
      return;
    }
    if (blank) {
      this.stagedState.fill(UNSET);
      return;
    }
    for (let col = 0; col < this.columns.length; col++) {
      const data = this.columns[col]!;
      if (this.stagedState[col] === VALUE) {
        if (this.kinds[col] === KIND_TEXT) data.push(this.stagedText[col]!);
        else (data as TypedColumn).pushNumber(this.stagedNumber[col]!);
      } else if (this.kinds[col] === KIND_TEXT) {
        data.push(null);
      } else {
        (data as TypedColumn).pushNullFast();
      }
    }
    this.stagedState.fill(UNSET);
    this.rowCount++;
  }

  /** 読み込んだテーブルと、型に合わなかった値の一覧と、桁が多いため丸めた値の数（列ごと。0 の列は除く） */
  finish(id: string, name: string): { table: Table; failures: ImportFailure[]; rounded: ImportRounded[]; tooLong: ImportRounded[] } {
    if (!this.headerDone) throw new CsvSyntaxError(msg.io.csvEmpty, 0);
    const table = new Table(id, name);
    table.columns = this.columns.map((data, i) => ({ meta: this.metas[i]!, data }));
    table.nextColumnId = this.columns.length + 1;
    table.resetOrder(this.rowCount);
    // 値がひとつもない列は、型がまだ決まっていない列にする（新しく足した列と同じく、「=」から打てば計算列に、
    // ふつうの値を打てばその値で型が決まる。2026-12-09 に開発者が決めた）。ただし見出しが空欄などで名前が
    // 作ったときのまま（列3）の列は除く（空の列として保存のときに消えてしまうため）
    for (const column of table.columns) {
      if (!isDefaultColumnName(column.meta.name) && table.isEmpty(column.data)) column.meta.autoType = true;
    }
    // 日時の列は、秒やミリ秒の入った値があれば、それが見える表示の形にする（開いたときに「消えた」と見えないように）
    this.metas.forEach((meta, i) => {
      if (meta.type === "datetime" && (meta.format.datetimePattern ?? DEFAULT_DATETIME_PATTERN) === DEFAULT_DATETIME_PATTERN) {
        const pattern = finestDatetimePattern(this.columns[i] as TypedColumn, this.rowCount);
        if (pattern !== null) meta.format = { ...meta.format, datetimePattern: pattern };
      }
    });
    const rounded = this.metas.map((m, i) => ({ columnName: m.name, count: this.rounded[i] ?? 0 })).filter((r) => r.count > 0);
    const tooLong = this.metas.map((m, i) => ({ columnName: m.name, count: this.tooLong[i] ?? 0 })).filter((r) => r.count > 0);
    return { table, failures: this.failures.filter((f) => f.count > 0), rounded, tooLong };
  }

  private startColumns(): void {
    this.headerDone = true;
    this.header = uniqueNames(this.header);
    const n = this.header.length;
    this.metas = this.header.map((name, i) => {
      const spec: ImportColumnSpec = this.specs[i] ?? { type: "text" };
      return {
        id: `c${i + 1}`,
        name,
        type: spec.type,
        format: { ...DEFAULT_FORMAT, ...spec.format },
        options: spec.type === "choice" ? [...(spec.options ?? [])] : [],
        width: defaultWidth(spec.type),
      };
    });
    this.columns = this.metas.map((m) => createColumn(m.type));
    this.kinds = Uint8Array.from(this.metas, (m) => KINDS[m.type]);
    this.choiceLookup = this.metas.map((m) => (m.type === "choice" ? new Map(m.options.map((o) => [o.label, o.id])) : null));
    this.stagedState = new Uint8Array(n);
    this.rounded = new Array<number>(n).fill(0);
    this.tooLong = new Array<number>(n).fill(0);
    this.stagedNumber = new Float64Array(n);
    this.stagedText = new Array<string>(n).fill("");
    for (const m of this.metas) this.failures.push({ columnName: m.name, type: m.type, count: 0, examples: [] });
  }

  private slowNumber(raw: string): number | null {
    const s = raw.normalize("NFKC").trim();
    // 「12.5%」は 0.125（% の列でも、% のない数はそのままの値。CSV はほかのソフトの値なので）
    if (s.endsWith("%")) {
      const t = s.slice(0, -1).trimEnd();
      const p = parseNumber(t, 0, t.length, true, true);
      return Number.isNaN(p) ? null : fromPercent(p);
    }
    const n = parseNumber(s, 0, s.length, true, true);
    return Number.isNaN(n) ? null : n;
  }

  /** 選択肢の ID。まだない値は選択肢に足す（上限を超えたら読めない値とする） */
  private choiceId(col: number, raw: string): number | null {
    const lookup = this.choiceLookup[col]!;
    const found = lookup.get(raw);
    if (found !== undefined) return found;
    const meta = this.metas[col]!;
    if (meta.options.length >= MAX_CHOICES) return null;
    const id = meta.options.reduce((max, o) => Math.max(max, o.id), 0) + 1;
    const color = CHOICE_COLOR_ORDER[meta.options.length % CHOICE_COLOR_ORDER.length]!;
    meta.options.push({ id, label: raw, color });
    lookup.set(raw, id);
    return id;
  }

  private recordFailure(col: number, value: string): void {
    const f = this.failures[col]!;
    f.count++;
    if (f.examples.length < MAX_EXAMPLES) f.examples.push({ row: this.rowCount + 1, value: value.trim() });
  }
}

/**
 * 日時の列の値に、秒（0 でない秒）やミリ秒が入っていれば、それが見える表示の形。
 * どちらもなければ null（初めの形 yyyy-MM-dd HH:mm のまま）
 */
function finestDatetimePattern(data: TypedColumn, rows: number): DatetimePattern | null {
  let seconds = false;
  for (let slot = 0; slot < rows; slot++) {
    if (data.isNull(slot)) continue;
    const v = data.get(slot);
    if (v % 1000 !== 0) return "yyyy-MM-dd HH:mm:ss.SSS";
    if (v % 60_000 !== 0) seconds = true;
  }
  return seconds ? "yyyy-MM-dd HH:mm:ss" : null;
}
