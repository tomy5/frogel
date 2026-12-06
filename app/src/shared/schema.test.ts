import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, isKnownDatePattern, isKnownDatetimePattern, upgradeFormat, type ColumnFormat } from "./schema";

describe("upgradeFormat（前の版の日付の形を読み替える）", () => {
  const old = (datePattern: string, datetimePattern: string) => ({ ...DEFAULT_FORMAT, datePattern, datetimePattern }) as unknown as ColumnFormat;

  it("年月日の形は、ISO の形（ハイフン区切り）にする", () => {
    expect(upgradeFormat(old("yyyy年M月d日", "yyyy年M月d日 H:mm"))).toEqual({ ...DEFAULT_FORMAT, datePattern: "yyyy-MM-dd", datetimePattern: "yyyy-MM-dd HH:mm" });
  });

  it("スラッシュ区切りの形は、同じ細かさの ISO の形にする（秒まで出していた列は秒まで）", () => {
    expect(upgradeFormat(old("yyyy/MM/dd", "yyyy/MM/dd HH:mm:ss"))).toEqual({ ...DEFAULT_FORMAT, datePattern: "yyyy-MM-dd", datetimePattern: "yyyy-MM-dd HH:mm:ss" });
    expect(upgradeFormat(old("yyyy/MM/dd", "yyyy/MM/dd HH:mm")).datetimePattern).toBe("yyyy-MM-dd HH:mm");
  });

  it("今ある形はそのまま（同じものを返す）", () => {
    const f: ColumnFormat = { ...DEFAULT_FORMAT, datePattern: "yy-MM", datetimePattern: "HH:mm:ss" };
    expect(upgradeFormat(f)).toBe(f);
  });

  it("ファイルを開くときは、前の版の形も読める形とみなす。知らない形は読めない", () => {
    expect(isKnownDatePattern("yyyy年M月d日")).toBe(true);
    expect(isKnownDatePattern("yyyy-MM-dd")).toBe(true);
    expect(isKnownDatePattern("yyyy/MM/dd")).toBe(true);
    expect(isKnownDatePattern("dd.MM.yyyy")).toBe(false);
    expect(isKnownDatePattern("toString")).toBe(false);
    expect(isKnownDatetimePattern("yyyy年M月d日 H:mm")).toBe(true);
    expect(isKnownDatetimePattern("yyyy年M月d日")).toBe(false);
  });
});
