import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { previewCsv } from "../../src/engine/io/csvLoader";
import { defaultContext } from "../../src/engine/types/values";

// 手で試すためのサンプル（samples/）の CSV。Excel でダブルクリックして開いても文字化けしないよう、UTF-8 のものは先頭に BOM を付ける。
// BOM を付けないのは、Shift_JIS（05）・BOM なしを試すもの（06）・空のファイル（11）だけ

const dir = fileURLToPath(new URL("../../../samples/", import.meta.url));
const WITHOUT_BOM = ["05_ShiftJIS_Excel書き出し.csv", "06_UTF8_BOMなし.csv", "11_エラー_空のファイル.csv"];
const files = readdirSync(dir).filter((f) => f.endsWith(".csv"));
const hasBom = (bytes: Uint8Array) => bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;

describe("サンプルの CSV", () => {
  it.each(files.filter((f) => !WITHOUT_BOM.includes(f)))("%s は先頭に BOM がある", (f) => {
    expect(hasBom(readFileSync(dir + f))).toBe(true);
  });

  it.each(WITHOUT_BOM)("%s には BOM がない", (f) => {
    expect(hasBom(readFileSync(dir + f))).toBe(false);
  });

  it("10万行のサンプルにも BOM がある", () => {
    const head = new Uint8Array(readFileSync(dir + "large/売上_10万行.csv").subarray(0, 3));
    expect(hasBom(head)).toBe(true);
  });

  it.each(["01_売上_基本.csv", "06_UTF8_BOMなし.csv"])("%s：BOM があってもなくても、1列目の名前に BOM が混ざらない", async (f) => {
    const preview = await previewCsv(new Blob([readFileSync(dir + f)]), defaultContext());
    expect(preview.encoding).toBe("UTF-8");
    expect(preview.columns[0]!.name).not.toContain("﻿");
    expect(preview.columns[0]!.name).toBe(f.startsWith("01") ? "日付" : "名前");
  });
});
