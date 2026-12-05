import { describe, expect, it } from "vitest";
import { DICT_MIN_SIZE_TO_GIVE_UP, isNull, NumberColumnBuilder, textValue, TextColumnBuilder } from "./column";

describe("NumberColumnBuilder", () => {
  it("値と空値を区別して保持する", () => {
    const b = new NumberColumnBuilder();
    b.push(1.5);
    b.pushNull();
    b.push(0);
    const col = b.finish();
    expect(col.length).toBe(3);
    expect(Array.from(col.values)).toEqual([1.5, 0, 0]);
    expect([0, 1, 2].map((r) => isNull(col, r))).toEqual([false, true, false]);
  });

  it("初期容量を超えても値が失われない", () => {
    const b = new NumberColumnBuilder();
    for (let i = 0; i < 5000; i++) {
      if (i % 7 === 0) b.pushNull();
      else b.push(i);
    }
    const col = b.finish();
    expect(col.length).toBe(5000);
    expect(col.values[4999]).toBe(4999);
    expect(isNull(col, 4998)).toBe(true);
    expect(isNull(col, 4999)).toBe(false);
    expect(col.values.length).toBe(5000);
  });
});

describe("TextColumnBuilder", () => {
  it("同じ値を辞書の1項目にまとめる", () => {
    const b = new TextColumnBuilder();
    for (const v of ["東京", "大阪", "東京", "東京"]) b.push(v);
    const col = b.finish();
    if (col.encoding !== "dict") throw new Error("辞書化されていません");
    expect(col.dict).toEqual(["東京", "大阪"]);
    expect(Array.from(col.codes)).toEqual([0, 1, 0, 0]);
  });

  it("空値は空文字と区別する", () => {
    const b = new TextColumnBuilder();
    b.push("");
    b.pushNull();
    const col = b.finish();
    expect(isNull(col, 0)).toBe(false);
    expect(isNull(col, 1)).toBe(true);
    expect(textValue(col, 0)).toBe("");
  });
});

describe("TextColumnBuilder の辞書化の切り替え", () => {
  it("値がほとんど重ならない列は、辞書をやめて文字列の配列で持つ", () => {
    const b = new TextColumnBuilder();
    const n = DICT_MIN_SIZE_TO_GIVE_UP * 3;
    for (let i = 0; i < n; i++) {
      if (i === 5) b.pushNull();
      else b.push(`電話${i}`);
    }
    expect(b.encoding).toBe("plain");
    const col = b.finish();
    expect(col.encoding).toBe("plain");
    expect(col.length).toBe(n);
    expect(textValue(col, 0)).toBe("電話0");
    expect(textValue(col, n - 1)).toBe(`電話${n - 1}`);
    expect(isNull(col, 5)).toBe(true);
    expect(isNull(col, 6)).toBe(false);
  });

  it("同じ値が多い列は、行が多くても辞書のまま持つ", () => {
    const b = new TextColumnBuilder();
    for (let i = 0; i < 100_000; i++) b.push(`支店${i % 8}`);
    const col = b.finish();
    expect(col.encoding).toBe("dict");
    expect(textValue(col, 99_999)).toBe("支店7");
  });

  it("最初が空値でも、値の取り出しで undefined にならない", () => {
    const b = new TextColumnBuilder();
    b.pushNull();
    const col = b.finish();
    expect(textValue(col, 0)).toBe("");
  });
});
