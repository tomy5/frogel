import { NumberColumnBuilder, TextColumnBuilder } from "../store/column";
import type { Table } from "../store/table";
import { CsvSyntaxError, type CsvSink } from "./csvTokenizer";
import { parseNumber } from "./parseNumber";

/**
 * 列の型の決め方：どの列も最初は数値として読み、数値として読めない値が出たらテキストに切り替える。
 * 先頭 RAW_WINDOW 行までは元の文字列を取っておくので、その範囲で切り替わればそのまま続けられる。
 * それより後で切り替わったら、元の文字列が残っていないので、その列をテキストと決めて最初から読み直す
 *（RestartAsText）。数値を文字列に戻すと「1,200」が「1200」になるなど、元の値が失われるため。
 */
export const RAW_WINDOW = 1000;

export class RestartAsText extends Error {
  constructor(readonly column: number) {
    super(`列 ${column} をテキストとして読み直す`);
  }
}

type Builder = NumberColumnBuilder | TextColumnBuilder;

const UNSET = 0;
const VALUE = 1;
const NULL = 2;

// 列の種類（値1つごとに instanceof で調べずに済むよう、配列で持つ）
const KIND_NUMBER = 0;
const KIND_TEXT = 1;

/** 半角空白・タブ・全角空白 */
function isSpaceCode(c: number): boolean {
  return c === 0x20 || c === 0x09 || c === 0x3000;
}

export class CsvTableBuilder implements CsvSink {
  private header: string[] = [];
  private builders: Builder[] = [];
  private kinds = new Uint8Array(0);
  private columnCount = 0;
  private rowCount = 0;
  private headerDone = false;

  // 1行分の作業領域（行ごとに使い回す）
  private stagedState = new Uint8Array(0);
  private stagedNumber = new Float64Array(0);
  private stagedText: string[] = [];

  /** 先頭 RAW_WINDOW 行の元の文字列（列ごと）。null は空値 */
  private raw: (string | null)[][] = [];

  constructor(private readonly forcedText: ReadonlySet<number>) {}

  field(col: number, text: string, start: number, end: number): void {
    if (!this.headerDone) {
      this.header[col] = text.slice(start, end).trim();
      return;
    }
    if (col >= this.columnCount) {
      let s = start;
      while (s < end && isSpaceCode(text.charCodeAt(s))) s++;
      if (s < end) {
        throw new CsvSyntaxError(
          `列の数が見出しより多いため読み込めません（見出しは${this.columnCount}列）`,
          this.rowCount + 1,
        );
      }
      return;
    }
    const row = this.rowCount;

    if (this.kinds[col] === KIND_NUMBER) {
      // 前後の空白を除く（配列を作らないよう、ここで直接数える）
      let s = start;
      let e = end;
      while (s < e && isSpaceCode(text.charCodeAt(s))) s++;
      while (e > s && isSpaceCode(text.charCodeAt(e - 1))) e--;
      if (s === e) {
        this.stagedState[col] = NULL;
        if (row < RAW_WINDOW) this.raw[col]![row] = null;
        return;
      }
      const value = parseNumber(text, s, e);
      if (!Number.isNaN(value)) {
        this.stagedState[col] = VALUE;
        this.stagedNumber[col] = value;
        if (row < RAW_WINDOW) this.raw[col]![row] = text.slice(start, end);
        return;
      }
      this.promoteToText(col);
    }

    if (start === end) {
      this.stagedState[col] = NULL;
      if (row < RAW_WINDOW) this.raw[col]![row] = null;
      return;
    }
    const value = text.slice(start, end);
    this.stagedState[col] = VALUE;
    this.stagedText[col] = value;
    if (row < RAW_WINDOW) this.raw[col]![row] = value;
  }

  endRow(_fieldCount: number, blank: boolean): void {
    if (!this.headerDone) {
      this.startColumns();
      return;
    }
    if (blank) {
      // 空行は読み飛ばす
      this.stagedState.fill(UNSET);
      return;
    }
    for (let col = 0; col < this.columnCount; col++) {
      const builder = this.builders[col]!;
      const state = this.stagedState[col];
      if (state === VALUE) {
        if (this.kinds[col] === KIND_NUMBER) (builder as NumberColumnBuilder).push(this.stagedNumber[col]!);
        else (builder as TextColumnBuilder).push(this.stagedText[col]!);
      } else {
        builder.pushNull();
        if (state === UNSET && this.rowCount < RAW_WINDOW) this.raw[col]![this.rowCount] = null;
      }
    }
    this.stagedState.fill(UNSET);
    this.rowCount++;
    if (this.rowCount === RAW_WINDOW) this.raw = [];
  }

  finish(id: string, name: string): Table {
    if (!this.headerDone) throw new CsvSyntaxError("CSVファイルが空です", 0);
    return {
      id,
      name,
      rowCount: this.rowCount,
      columns: this.builders.map((builder, i) => {
        // 値が1つもない列は、数値ではなくテキストの列にする
        if (builder instanceof NumberColumnBuilder && builder.nonNullCount === 0) {
          const text = new TextColumnBuilder();
          for (let r = 0; r < this.rowCount; r++) text.pushNull();
          builder = text;
        }
        return { id: `c${i + 1}`, name: this.header[i]!, data: builder.finish() };
      }),
    };
  }

  private startColumns(): void {
    this.headerDone = true;
    this.header = uniqueNames(this.header);
    this.columnCount = this.header.length;
    this.builders = this.header.map((_, i) =>
      this.forcedText.has(i) ? new TextColumnBuilder() : new NumberColumnBuilder(),
    );
    this.kinds = Uint8Array.from(this.header, (_, i) => (this.forcedText.has(i) ? KIND_TEXT : KIND_NUMBER));
    this.stagedState = new Uint8Array(this.columnCount);
    this.stagedNumber = new Float64Array(this.columnCount);
    this.stagedText = new Array<string>(this.columnCount).fill("");
    this.raw = this.header.map(() => []);
  }

  private promoteToText(col: number): void {
    if (this.rowCount >= RAW_WINDOW) throw new RestartAsText(col);
    const text = new TextColumnBuilder();
    const raw = this.raw[col]!;
    for (let r = 0; r < this.rowCount; r++) {
      const v = raw[r];
      if (v === null || v === undefined) text.pushNull();
      else text.push(v);
    }
    this.builders[col] = text;
    this.kinds[col] = KIND_TEXT;
  }
}

/** 見出しの空欄と重複を直す（空欄は「列3」、重複は「金額 (2)」） */
export function uniqueNames(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((name, i) => {
    const base = name === "" ? `列${i + 1}` : name;
    let candidate = base;
    for (let n = 2; used.has(candidate); n++) candidate = `${base} (${n})`;
    used.add(candidate);
    return candidate;
  });
}
