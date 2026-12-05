// 列ストア：列ごとに型付き配列で値を持つ。行オブジェクトは作らない。
// 空値は値の配列とは別のビット配列（1 = 空値）で持ち、0 や空文字と区別する。

export type { ColumnType } from "../../shared/protocol";

export type NumberColumn = {
  readonly type: "number";
  readonly length: number;
  readonly values: Float64Array;
  readonly nulls: Uint8Array;
};

/**
 * テキストの列。同じ値が多い列は辞書化（値の一覧＋番号の配列）し、
 * 値がほとんど重ならない列（電話番号、日時など）は文字列の配列のまま持つ。
 */
export type TextColumn = DictTextColumn | PlainTextColumn;

export type DictTextColumn = {
  readonly type: "text";
  readonly encoding: "dict";
  readonly length: number;
  /** 値の一覧（辞書）。codes の番号でこの配列を引く */
  readonly dict: readonly string[];
  readonly codes: Uint32Array;
  readonly nulls: Uint8Array;
};

export type PlainTextColumn = {
  readonly type: "text";
  readonly encoding: "plain";
  readonly length: number;
  readonly values: readonly string[];
  readonly nulls: Uint8Array;
};

export type Column = NumberColumn | TextColumn;

export function isNull(column: Column, row: number): boolean {
  return (column.nulls[row >>> 3]! & (1 << (row & 7))) !== 0;
}

/** テキストの列の値（空値の行は空文字） */
export function textValue(column: TextColumn, row: number): string {
  return column.encoding === "dict" ? column.dict[column.codes[row]!]! : column.values[row]!;
}

const INITIAL_CAPACITY = 1024;

function grow<T extends Float64Array | Uint32Array | Uint8Array>(array: T, needed: number): T {
  if (needed <= array.length) return array;
  let capacity = array.length;
  while (capacity < needed) capacity *= 2;
  const next = new (array.constructor as new (length: number) => T)(capacity);
  next.set(array);
  return next;
}

class NullBitmapBuilder {
  private bits = new Uint8Array(INITIAL_CAPACITY >>> 3);

  setNull(row: number): void {
    this.bits = grow(this.bits, (row >>> 3) + 1);
    this.bits[row >>> 3]! |= 1 << (row & 7);
  }

  finish(length: number): Uint8Array {
    const out = new Uint8Array((length + 7) >>> 3);
    out.set(this.bits.subarray(0, out.length));
    return out;
  }
}

export class NumberColumnBuilder {
  private values = new Float64Array(INITIAL_CAPACITY);
  private readonly nulls = new NullBitmapBuilder();
  length = 0;
  nonNullCount = 0;

  push(value: number): void {
    this.values = grow(this.values, this.length + 1);
    this.values[this.length++] = value;
    this.nonNullCount++;
  }

  pushNull(): void {
    this.values = grow(this.values, this.length + 1);
    this.nulls.setNull(this.length);
    this.values[this.length++] = 0;
  }

  finish(): NumberColumn {
    return {
      type: "number",
      length: this.length,
      values: this.values.slice(0, this.length),
      nulls: this.nulls.finish(this.length),
    };
  }
}

/** 辞書の大きさがこれを超え、かつ行数の半分を超えたら、辞書化をやめる */
export const DICT_MIN_SIZE_TO_GIVE_UP = 4096;

export class TextColumnBuilder {
  private codes: Uint32Array | null = new Uint32Array(INITIAL_CAPACITY);
  private dict: string[] = [];
  private lookup: Map<string, number> | null = new Map();
  private plain: string[] | null = null;
  private readonly nulls = new NullBitmapBuilder();
  length = 0;

  get encoding(): "dict" | "plain" {
    return this.plain ? "plain" : "dict";
  }

  push(value: string): void {
    if (this.plain) {
      this.plain.push(value);
      this.length++;
      return;
    }
    let code = this.lookup!.get(value);
    if (code === undefined) {
      code = this.dict.length;
      this.dict.push(value);
      this.lookup!.set(value, code);
      if (code >= DICT_MIN_SIZE_TO_GIVE_UP && code * 2 > this.length) {
        this.switchToPlain();
        this.plain!.push(value);
        this.length++;
        return;
      }
    }
    this.codes = grow(this.codes!, this.length + 1);
    this.codes[this.length++] = code;
  }

  pushNull(): void {
    this.nulls.setNull(this.length);
    if (this.plain) {
      this.plain.push("");
      this.length++;
      return;
    }
    this.codes = grow(this.codes!, this.length + 1);
    this.codes[this.length++] = 0;
    if (this.dict.length === 0) {
      // 空値の行の番号 0 が指す値を用意しておく
      this.dict.push("");
      this.lookup!.set("", 0);
    }
  }

  finish(): TextColumn {
    const nulls = this.nulls.finish(this.length);
    if (this.plain) return { type: "text", encoding: "plain", length: this.length, values: this.plain, nulls };
    return {
      type: "text",
      encoding: "dict",
      length: this.length,
      dict: this.dict,
      codes: this.codes!.slice(0, this.length),
      nulls,
    };
  }

  private switchToPlain(): void {
    const plain = new Array<string>(this.length);
    const codes = this.codes!;
    for (let r = 0; r < this.length; r++) plain[r] = this.dict[codes[r]!]!;
    this.plain = plain;
    this.codes = null;
    this.lookup = null;
    this.dict = [];
  }
}
