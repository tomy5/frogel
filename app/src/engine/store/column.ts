// 列ストア：列ごとに型付き配列で値を持つ。行オブジェクトは作らない。
// 値は「スロット」（行の置き場所）の番号で引く。行の並び（表示順）はテーブルが別に持つ。
// 空値は値の配列とは別のビット配列（1 = 空値）で持ち、0 や空文字と区別する。
// 保存のため、変更のあったスロットを CHUNK_ROWS 行ごとの区切り（チャンク）で記録する。

import type { ColumnType } from "../../shared/schema";
import type { CellRaw } from "../types/values";

export type { ColumnType } from "../../shared/schema";

/** 保存の単位になる行数（8 の倍数にして、空値のビット配列をバイトの境目で切れるようにする） */
export const CHUNK_ROWS = 65_536;

export type Storage = "f64" | "i32" | "u8" | "u16" | "text";

export function storageFor(type: ColumnType): Storage {
  switch (type) {
    case "number":
    case "currency":
    case "datetime":
      return "f64";
    case "date":
      return "i32";
    case "boolean":
      return "u8";
    case "choice":
      return "u16";
    case "text":
      return "text";
  }
}

type NumericArray = Float64Array | Int32Array | Uint8Array | Uint16Array;

const INITIAL_CAPACITY = 1024;

function grow<T extends NumericArray | Uint32Array>(array: T, needed: number): T {
  if (needed <= array.length) return array;
  let capacity = Math.max(array.length, 1);
  while (capacity < needed) capacity *= 2;
  const next = new (array.constructor as new (length: number) => T)(capacity);
  next.set(array);
  return next;
}

export abstract class Column {
  length = 0;
  /** 値が変わるたびに増える番号（列から求めた値を覚えておき、変わったかを見分けるため） */
  version = 0;
  protected nullBits = new Uint8Array(INITIAL_CAPACITY >>> 3);
  /** 保存していない変更があるチャンク */
  readonly dirtyChunks = new Set<number>();

  abstract readonly storage: Storage;
  /** スロットの値（空値のスロットで呼んだときの値は決まっていない） */
  abstract get(slot: number): CellRaw;
  protected abstract setValue(slot: number, value: CellRaw): void;
  protected abstract growValues(capacity: number): void;

  isNull(slot: number): boolean {
    return (this.nullBits[slot >>> 3]! & (1 << (slot & 7))) !== 0;
  }

  /** スロットの値。空値なら null */
  value(slot: number): CellRaw | null {
    return this.isNull(slot) ? null : this.get(slot);
  }

  /** 値か空値（null）を書く */
  set(slot: number, value: CellRaw | null): void {
    if (value === null) this.setNullBit(slot, true);
    else {
      this.setNullBit(slot, false);
      this.setValue(slot, value);
    }
    this.version++;
    this.dirtyChunks.add(Math.floor(slot / CHUNK_ROWS));
  }

  /** 末尾に値を足す（読み込み用。変更の記録はしない） */
  push(value: CellRaw | null): void {
    const slot = this.length;
    this.ensureCapacity(slot + 1);
    this.length = slot + 1;
    this.version++;
    if (value === null) this.setNullBit(slot, true);
    else this.setValue(slot, value);
  }

  /** 長さを n まで伸ばす。増えたスロットは空値で、保存の対象になる */
  ensureLength(n: number): void {
    if (n <= this.length) return;
    this.ensureCapacity(n);
    this.version++;
    for (let s = this.length; s < n; s++) this.nullBits[s >>> 3]! |= 1 << (s & 7);
    const firstChunk = Math.floor(this.length / CHUNK_ROWS);
    const lastChunk = Math.floor((n - 1) / CHUNK_ROWS);
    for (let c = firstChunk; c <= lastChunk; c++) this.dirtyChunks.add(c);
    this.length = n;
  }

  markAllDirty(): void {
    const chunks = Math.ceil(this.length / CHUNK_ROWS);
    for (let c = 0; c < chunks; c++) this.dirtyChunks.add(c);
  }

  /** 空値のビット配列のうち、スロット from から to の手前まで（from は 8 の倍数） */
  nullBytes(from: number, to: number): Uint8Array {
    return this.nullBits.slice(from >>> 3, (to + 7) >>> 3);
  }

  /** 保存したビット配列を書き戻す（復元用） */
  loadNullBytes(from: number, bytes: Uint8Array): void {
    this.nullBits = grow(this.nullBits, (from >>> 3) + bytes.length);
    this.nullBits.set(bytes, from >>> 3);
    this.version++;
  }

  protected ensureCapacity(n: number): void {
    this.nullBits = grow(this.nullBits, (n + 7) >>> 3);
    this.growValues(n);
  }

  protected setNullBit(slot: number, isNull: boolean): void {
    if (isNull) this.nullBits[slot >>> 3]! |= 1 << (slot & 7);
    else this.nullBits[slot >>> 3]! &= ~(1 << (slot & 7));
  }
}

/** 数値・通貨（Float64Array）、日付（Int32Array）、真偽値（Uint8Array）、選択肢（Uint16Array） */
export class TypedColumn extends Column {
  values: NumericArray;

  constructor(readonly storage: Exclude<Storage, "text">) {
    super();
    this.values = TypedColumn.allocate(storage, INITIAL_CAPACITY);
  }

  static allocate(storage: Exclude<Storage, "text">, length: number): NumericArray {
    switch (storage) {
      case "f64":
        return new Float64Array(length);
      case "i32":
        return new Int32Array(length);
      case "u8":
        return new Uint8Array(length);
      case "u16":
        return new Uint16Array(length);
    }
  }

  get(slot: number): number {
    return this.values[slot]!;
  }

  /** 末尾に数を足す（CSV 読み込みの速い道） */
  pushNumber(value: number): void {
    const slot = this.length;
    if (slot >= this.values.length || slot >>> 3 >= this.nullBits.length) this.ensureCapacity(slot + 1);
    this.values[slot] = value;
    this.length = slot + 1;
    this.version++;
  }

  pushNullFast(): void {
    const slot = this.length;
    if (slot >= this.values.length || slot >>> 3 >= this.nullBits.length) this.ensureCapacity(slot + 1);
    this.nullBits[slot >>> 3]! |= 1 << (slot & 7);
    this.length = slot + 1;
    this.version++;
  }

  /** 保存したチャンクを書き戻す（復元用） */
  loadValues(from: number, values: NumericArray): void {
    this.ensureCapacity(from + values.length);
    this.values.set(values, from);
    this.length = Math.max(this.length, from + values.length);
    this.version++;
  }

  valueSlice(from: number, to: number): NumericArray {
    return this.values.slice(from, to);
  }

  protected setValue(slot: number, value: CellRaw): void {
    this.values[slot] = value as number;
  }

  protected growValues(capacity: number): void {
    this.values = grow(this.values, capacity);
  }
}

/** 辞書の大きさがこれを超え、かつ行数の半分を超えたら、辞書化をやめる */
export const DICT_MIN_SIZE_TO_GIVE_UP = 4096;

/**
 * テキストの列。同じ値が多い列は辞書化（値の一覧＋番号の配列）し、
 * 値がほとんど重ならない列（電話番号、日時など）は文字列の配列のまま持つ。
 */
export class TextColumn extends Column {
  readonly storage = "text";
  private codes: Uint32Array | null = new Uint32Array(INITIAL_CAPACITY);
  private dict: string[] = [""];
  private lookup: Map<string, number> | null = new Map([["", 0]]);
  private plain: string[] | null = null;
  /** 辞書に値が増え、まだ保存していない */
  dictDirty = true;

  get encoding(): "dict" | "plain" {
    return this.plain ? "plain" : "dict";
  }

  get(slot: number): string {
    return this.plain ? this.plain[slot]! : this.dict[this.codes![slot]!]!;
  }

  /** 保存用：辞書と番号、または文字列の配列 */
  dictionary(): readonly string[] {
    return this.dict;
  }

  /** 辞書の番号（辞書化している列だけ） */
  code(slot: number): number {
    return this.codes![slot]!;
  }

  codeSlice(from: number, to: number): Uint32Array {
    return this.codes!.slice(from, to);
  }

  plainSlice(from: number, to: number): string[] {
    return this.plain!.slice(from, to);
  }

  /** 復元用：辞書と、チャンクごとの番号・文字列を書き戻す */
  loadDictionary(dict: string[]): void {
    this.plain = null;
    this.codes ??= new Uint32Array(INITIAL_CAPACITY);
    this.dict = dict;
    this.lookup = new Map(dict.map((v, i) => [v, i]));
    this.dictDirty = false;
  }

  loadCodes(from: number, codes: Uint32Array): void {
    this.codes = grow(this.codes!, from + codes.length);
    this.codes.set(codes, from);
    this.length = Math.max(this.length, from + codes.length);
  }

  loadPlain(from: number, strings: string[]): void {
    if (!this.plain) {
      this.plain = [];
      this.codes = null;
      this.lookup = null;
      this.dict = [];
    }
    for (let i = 0; i < strings.length; i++) this.plain[from + i] = strings[i]!;
    this.length = Math.max(this.length, from + strings.length);
  }

  override markAllDirty(): void {
    super.markAllDirty();
    this.dictDirty = true;
  }

  protected setValue(slot: number, value: CellRaw): void {
    const s = value as string;
    if (this.plain) {
      this.plain[slot] = s;
      return;
    }
    let code = this.lookup!.get(s);
    if (code === undefined) {
      code = this.dict.length;
      this.dict.push(s);
      this.lookup!.set(s, code);
      this.dictDirty = true;
      if (code >= DICT_MIN_SIZE_TO_GIVE_UP && code * 2 > this.length) {
        this.switchToPlain();
        this.plain![slot] = s;
        return;
      }
    }
    this.codes![slot] = code;
  }

  protected growValues(capacity: number): void {
    if (this.plain) {
      for (let s = this.plain.length; s < capacity; s++) this.plain.push("");
    } else {
      this.codes = grow(this.codes!, capacity);
    }
  }

  private switchToPlain(): void {
    const plain = new Array<string>(this.length);
    const codes = this.codes!;
    for (let r = 0; r < this.length; r++) plain[r] = this.dict[codes[r]!]!;
    this.plain = plain;
    this.codes = null;
    this.lookup = null;
    this.dict = [];
    this.markAllDirty();
  }
}

export function createColumn(type: ColumnType): Column {
  const storage = storageFor(type);
  return storage === "text" ? new TextColumn() : new TypedColumn(storage);
}
