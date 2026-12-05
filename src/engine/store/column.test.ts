import { describe, expect, it } from "vitest";
import { CHUNK_ROWS, createColumn, DICT_MIN_SIZE_TO_GIVE_UP, TextColumn, TypedColumn } from "./column";

describe("TypedColumn", () => {
  it("値と空値を区別して保持する", () => {
    const col = new TypedColumn("f64");
    col.push(1.5);
    col.push(null);
    col.push(0);
    expect(col.length).toBe(3);
    expect([0, 1, 2].map((s) => col.value(s))).toEqual([1.5, null, 0]);
  });

  it("初期容量を超えても値が失われない", () => {
    const col = new TypedColumn("i32");
    for (let i = 0; i < 5000; i++) {
      if (i % 7 === 0) col.pushNullFast();
      else col.pushNumber(i);
    }
    expect(col.length).toBe(5000);
    expect(col.value(4999)).toBe(4999);
    expect(col.value(4998)).toBeNull();
  });

  it("書き換えた値と、変更のあったチャンクを記録する", () => {
    const col = new TypedColumn("f64");
    col.ensureLength(CHUNK_ROWS * 2);
    col.dirtyChunks.clear();
    col.set(5, 42);
    col.set(CHUNK_ROWS + 1, null);
    expect(col.value(5)).toBe(42);
    expect(col.value(CHUNK_ROWS + 1)).toBeNull();
    expect([...col.dirtyChunks].sort()).toEqual([0, 1]);
  });

  it("伸ばした分は空値になり、保存の対象になる", () => {
    const col = new TypedColumn("u8");
    col.push(1);
    col.dirtyChunks.clear();
    col.ensureLength(10);
    expect(col.value(0)).toBe(1);
    expect(col.value(9)).toBeNull();
    expect([...col.dirtyChunks]).toEqual([0]);
  });

  it("型ごとに合った配列を使う", () => {
    const kinds = (["number", "currency", "date", "boolean", "choice", "text"] as const).map((t) => createColumn(t).storage);
    expect(kinds).toEqual(["f64", "f64", "i32", "u8", "u16", "text"]);
  });
});

describe("TextColumn", () => {
  it("同じ値を辞書の1項目にまとめる", () => {
    const col = new TextColumn();
    for (const v of ["東京", "大阪", "東京", "東京"]) col.push(v);
    expect(col.encoding).toBe("dict");
    expect(col.dictionary()).toEqual(["", "東京", "大阪"]);
    expect(Array.from(col.codeSlice(0, 4))).toEqual([1, 2, 1, 1]);
  });

  it("空値は空文字と区別する", () => {
    const col = new TextColumn();
    col.push("");
    col.push(null);
    expect(col.value(0)).toBe("");
    expect(col.value(1)).toBeNull();
  });

  it("値がほとんど重ならない列は、辞書をやめて文字列の配列で持つ", () => {
    const col = new TextColumn();
    const n = DICT_MIN_SIZE_TO_GIVE_UP * 3;
    for (let i = 0; i < n; i++) col.push(i === 5 ? null : `電話${i}`);
    expect(col.encoding).toBe("plain");
    expect(col.length).toBe(n);
    expect(col.value(0)).toBe("電話0");
    expect(col.value(n - 1)).toBe(`電話${n - 1}`);
    expect(col.value(5)).toBeNull();
  });

  it("同じ値が多い列は、行が多くても辞書のまま持つ", () => {
    const col = new TextColumn();
    for (let i = 0; i < 100_000; i++) col.push(`支店${i % 8}`);
    expect(col.encoding).toBe("dict");
    expect(col.value(99_999)).toBe("支店7");
  });

  it("書き換えで新しい値が増えたら、辞書を保存の対象にする", () => {
    const col = new TextColumn();
    col.push("a");
    col.dictDirty = false;
    col.set(0, "a");
    expect(col.dictDirty).toBe(false);
    col.set(0, "b");
    expect(col.dictDirty).toBe(true);
    expect(col.value(0)).toBe("b");
  });
});
