import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta } from "../../shared/schema";
import { readFrogelInto, writeFrogel } from "../file/frogel";
import { numberKindOfCode, numberKindOfFormat, CELL_PERCENT, CELL_NUMBER } from "../file/sheetGrid";
import { numberFormatCode } from "../file/xlsx";
import { importCsv, previewCsv } from "../io/csvLoader";
import { writeCsv } from "../io/csvWriter";
import { Workbook } from "../workbook";
import { defaultContext, editText, formatValue, fromPercent, parseInput, toPercent } from "./values";

// 数値の列の「% で表示」：値はそのまま（0.125）で、12.5% と見せる。% の列では「10」と打つと 10%（0.1）
const ctx = defaultContext();
const meta = (percent: boolean, decimals: number | null = null): ColumnMeta => ({
  id: "c1",
  name: "率",
  type: "number",
  format: { ...DEFAULT_FORMAT, decimals, ...(percent && { percent: true }) },
  options: [],
  width: 120,
});
const value = (m: ColumnMeta, input: string) => {
  const r = parseInput(m, input, ctx);
  return r.ok ? r.value : r.message;
};

describe("% の読み書き", () => {
  it("% と値を行き来しても端数が出ない", () => {
    expect(fromPercent(7)).toBe(0.07);
    expect(fromPercent(12.5)).toBe(0.125);
    expect(toPercent(0.07)).toBe(7);
    expect(toPercent(0.1 + 0.2)).toBe(30);
  });

  it("% の列では「10」も「10%」も 0.1。全角の ％ も読む。% のない列でも「10%」は 0.1", () => {
    expect(value(meta(true), "10")).toBe(0.1);
    expect(value(meta(true), "10%")).toBe(0.1);
    expect(value(meta(true), "１２．５％")).toBe(0.125);
    expect(value(meta(true), "-5")).toBe(-0.05);
    expect(value(meta(false), "10%")).toBe(0.1);
    expect(value(meta(false), "10")).toBe(10);
  });

  it("読めない値と、有効数字が15桁を超える % は理由を出す", () => {
    expect(value(meta(true), "abc")).toBe("数値として読めません：「abc」");
    expect(value(meta(true), "1.123456789%")).toBe(0.01123456789);
    expect(value(meta(true), "1.1234567890123456%")).toBe("有効数字が15桁を超える数は正確に持てないため、入れられません：「1.1234567890123456」");
  });

  it("表示は % の数字に桁数をそろえて % を付け、入力欄には打ち直せる形で出す", () => {
    expect(formatValue(meta(true), 0.125)).toBe("12.5%");
    expect(formatValue(meta(true, 0), 0.125)).toBe("13%");
    expect(formatValue(meta(true), 0.1, 1)).toBe("10.0%");
    expect(formatValue(meta(false), 0.125)).toBe("0.125");
    expect(editText(meta(true), 0.125)).toBe("12.5%");
    expect(value(meta(true), editText(meta(true), 0.07))).toBe(0.07);
  });
});

describe("% の列", () => {
  function percentTable(...cells: string[]) {
    const wb = new Workbook(defaultContext);
    const tableId = wb.createTable();
    wb.pasteCells(tableId, 0, 0, cells.map((c) => [c]));
    return { wb, tableId, table: () => wb.table(tableId) };
  }

  it("どの値も「12.5%」の形なら % の数値の列になり、自動の桁数は % の数字でそろえる", () => {
    const { table } = percentTable("12.5%", "7%");
    const column = table().columns[0]!;
    expect(column.meta.type).toBe("number");
    expect(column.meta.format.percent).toBe(true);
    expect(column.data.get(0)).toBe(0.125);
    expect(table().readRows(0, 2)).toEqual([["12.5%", "7.0%"]]);
  });

  it("% を切り替えると、自動の桁数も数え直す", () => {
    const { wb, tableId, table } = percentTable("0.125", "0.07");
    const column = () => table().columns[0]!.meta;
    expect(table().readRows(0, 2)).toEqual([["0.125", "0.070"]]);
    wb.updateColumn(tableId, column().id, { format: { ...column().format, percent: true } });
    expect(table().readRows(0, 2)).toEqual([["12.5%", "7.0%"]]);
    wb.updateColumn(tableId, column().id, { format: { ...column().format, percent: false } });
    expect(table().readRows(0, 2)).toEqual([["0.125", "0.070"]]);
  });

  it("セルに「10」と打つと 10%。計算では値の 0.1 を使う", () => {
    const { wb, tableId, table } = percentTable("50%");
    wb.setCell(tableId, 1, table().columns[0]!.meta.id, "10");
    expect(table().columns[0]!.data.get(1)).toBe(0.1);
    const [added] = wb.addColumns(tableId, 1, 1);
    wb.setFormula(tableId, added!, `[${table().columns[0]!.meta.name}] * 200`);
    expect(table().readRows(0, 2)[1]).toEqual(["100", "20"]);
  });

  it("CSV は「12.5%」で書き出し、読み込むと % の列に戻る", async () => {
    const { table } = percentTable("12.5%", "7%");
    const csv = await writeCsv(table());
    expect((await csv.text()).replace(/^﻿/, "")).toBe("列1\r\n12.5%\r\n7%\r\n");
    const preview = await previewCsv(csv, ctx);
    expect(preview.columns[0]!.format.percent).toBe(true);
    const back = await importCsv(csv, preview.columns.map((c) => ({ type: c.type, format: c.format })), { id: "t", name: "x", ctx });
    expect(back.table.readRows(0, 2)).toEqual([["12.5%", "7.0%"]]);
  });

  it("セルのバーの設定も .frogel に保存する", async () => {
    const { wb, tableId, table } = percentTable("12.5%");
    const meta = table().columns[0]!.meta;
    wb.updateColumn(tableId, meta.id, { format: { ...meta.format, bar: true } });
    const back = new Workbook(defaultContext);
    await readFrogelInto(back, await writeFrogel(wb));
    expect(back.tables[0]!.columns[0]!.meta.format).toMatchObject({ percent: true, bar: true });
  });

  it(".frogel に保存して開くと % のまま", async () => {
    const { wb } = percentTable("12.5%");
    const back = new Workbook(defaultContext);
    await readFrogelInto(back, await writeFrogel(wb));
    expect(back.tables[0]!.columns[0]!.meta.format.percent).toBe(true);
    expect(back.tables[0]!.columns[0]!.meta.format.bar).toBeUndefined();
    expect(back.tables[0]!.readRows(0, 1)).toEqual([["12.5%"]]);
  });

  it("Excel 形式はパーセントの表示形式にし、読むときは % の表示形式の数を % の列にする", () => {
    expect(numberFormatCode(meta(true), 1)).toBe("0.0%");
    expect(numberFormatCode({ ...meta(true, 2), format: { ...meta(true, 2).format, thousands: true } }, undefined)).toBe("#,##0.00%");
    expect(numberKindOfFormat(9, null)).toBe(CELL_PERCENT);
    expect(numberKindOfFormat(10, null)).toBe(CELL_PERCENT);
    expect(numberKindOfCode("0.0%")).toBe(CELL_PERCENT);
    expect(numberKindOfCode('0"%"')).toBe(CELL_NUMBER);
  });

  it("定数も % で見せられる（値はそのまま）", () => {
    const wb = new Workbook(defaultContext);
    const id = wb.addConstant();
    wb.updateConstant(id, { percent: true, value: "10" });
    const info = wb.info().constants[0]!;
    expect(info).toMatchObject({ percent: true, value: "10%", display: "10%" });
    expect(wb.constants[0]!.data.get(0)).toBe(0.1);
    wb.updateConstant(id, { percent: false });
    expect(wb.info().constants[0]).toMatchObject({ percent: false, value: "0.1", display: "0.1" });
  });
});
