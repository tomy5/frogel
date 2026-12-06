import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, isKnownDatePattern, isKnownDatetimePattern, upgradeFormat, type ColumnFormat } from "./schema";

describe("upgradeFormat（前の版の日付の形を読み替える）", () => {
  it("年月日の形は、初めの形（ハイフン区切り）にする", () => {
    const old = { ...DEFAULT_FORMAT, datePattern: "yyyy年M月d日", datetimePattern: "yyyy年M月d日 H:mm" } as unknown as ColumnFormat;
    expect(upgradeFormat(old)).toEqual({ ...DEFAULT_FORMAT, datePattern: "yyyy-MM-dd", datetimePattern: "yyyy-MM-dd HH:mm" });
  });

  it("今ある形はそのまま（同じものを返す）", () => {
    const f: ColumnFormat = { ...DEFAULT_FORMAT, datePattern: "yyyy/MM/dd", datetimePattern: "yyyy/MM/dd HH:mm:ss" };
    expect(upgradeFormat(f)).toBe(f);
  });

  it("ファイルを開くときは、前の版の形も読める形とみなす。知らない形は読めない", () => {
    expect(isKnownDatePattern("yyyy年M月d日")).toBe(true);
    expect(isKnownDatePattern("yyyy-MM-dd")).toBe(true);
    expect(isKnownDatePattern("dd.MM.yyyy")).toBe(false);
    expect(isKnownDatetimePattern("yyyy年M月d日 H:mm")).toBe(true);
    expect(isKnownDatetimePattern("yyyy年M月d日")).toBe(false);
  });
});
