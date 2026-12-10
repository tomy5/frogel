import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta, type ColumnType } from "../../shared/schema";
import { makeSeries, SeriesError } from "./series";
import type { CellRaw } from "./values";

const meta = (type: ColumnType): ColumnMeta => ({ id: "c1", name: "列", type, format: { ...DEFAULT_FORMAT }, options: [], width: 120 });
const next = (type: ColumnType, values: (CellRaw | null)[], count = 4) => {
  const s = makeSeries(meta(type), values);
  return Array.from({ length: count }, (_, k) => s.at(k));
};

describe("続きの値の決め方", () => {
  it("数値：2つ以上で差が同じなら、その差で続ける。1つだけなら同じ値をくり返す", () => {
    expect(next("number", [1, 3])).toEqual([5, 7, 9, 11]);
    expect(next("number", [10, 8, 6])).toEqual([4, 2, 0, -2]);
    expect(next("number", [0.1, 0.2])).toEqual([0.3, 0.4, 0.5, 0.6]);
    expect(next("number", [5])).toEqual([5, 5, 5, 5]);
    expect(makeSeries(meta("number"), [5]).kind).toBe("repeat");
    expect(next("currency", [100, 200])).toEqual([300, 400, 500, 600]);
  });

  it("数値：差がそろわないときと、空のセルを含むときは、選んだ値を順にくり返す", () => {
    expect(next("number", [1, 2, 4], 6)).toEqual([1, 2, 4, 1, 2, 4]);
    expect(next("number", [1, null], 4)).toEqual([1, null, 1, null]);
  });

  it("日付は1日ずつ（2つならその差で）、日時は1日ずつ", () => {
    expect(next("date", [20000])).toEqual([20001, 20002, 20003, 20004]);
    expect(next("date", [20000, 20007], 2)).toEqual([20014, 20021]);
    expect(next("datetime", [86_400_000 * 20000 + 3_600_000], 2)).toEqual([86_400_000 * 20001 + 3_600_000, 86_400_000 * 20002 + 3_600_000]);
    // ミリ秒の差もそのまま続ける
    expect(next("datetime", [86_400_000 * 20000, 86_400_000 * 20000 + 250], 2)).toEqual([86_400_000 * 20000 + 500, 86_400_000 * 20000 + 750]);
  });

  it("数字で終わるテキストは、数字を続ける。先頭が0の数字は桁をそろえる", () => {
    expect(next("text", ["品1"])).toEqual(["品2", "品3", "品4", "品5"]);
    expect(next("text", ["A-008"], 3)).toEqual(["A-009", "A-010", "A-011"]);
    expect(next("text", ["第2回", "第4回"], 2)).toEqual(["第2回", "第4回"]);
    expect(next("text", ["No.10", "No.20"], 2)).toEqual(["No.30", "No.40"]);
    expect(next("text", ["1"], 2)).toEqual(["2", "3"]);
  });

  it("数字で終わらないテキスト・前の部分が違うテキスト・選択肢・真偽値は、くり返す", () => {
    expect(next("text", ["東京", "大阪"], 3)).toEqual(["東京", "大阪", "東京"]);
    expect(next("text", ["A1", "B2"], 3)).toEqual(["A1", "B2", "A1"]);
    expect(next("choice", [2, 1], 3)).toEqual([2, 1, 2]);
    expect(next("boolean", [1], 2)).toEqual([1, 1]);
  });

  it("型の範囲を超える続きは、理由を出して止める", () => {
    expect(() => next("text", ["品2", "品1"], 3)).toThrow(SeriesError);
    expect(() => next("number", [5e300, 9e300], 2)).toThrow(/大きく/);
    // 15桁を超える数も、指数の形で持てる範囲なら続ける
    expect(next("number", [1e15, 2e15], 2)).toEqual([3e15, 4e15]);
    expect(() => next("currency", [999_999_999_999_998, 999_999_999_999_999], 2)).toThrow(/大きく/);
    expect(() => next("date", [2_932_896], 2)).toThrow(/9999/);
  });
});
