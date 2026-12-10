import type { TableInfo } from "../../shared/protocol";
import { describe, expect, it } from "vitest";
import { defaultContext } from "../types/values";
import { Workbook } from "../workbook";
import { FileFormatError, readIshkInto, writeIshk } from "./ishk";
import { ZipReader, writeZip } from "./zip";

/** 比べるときは、情報を作った順の番号（revision）を除く */
const withoutRevision = (tables: TableInfo[]) => tables.map(({ revision: _revision, ...rest }) => rest);

const text = (s: string) => new TextEncoder().encode(s);

/** 型の違う列を持つ表を作る（値は入力と同じ道で入れる） */
function sample(): { wb: Workbook; tableId: string } {
  const wb = new Workbook(defaultContext);
  const tableId = wb.createTable();
  const rows = [
    ["東京", "1200", "2026/12/01", "TRUE", "¥500"],
    ["大阪", "", "2026/12/02", "FALSE", "¥600"],
    ["", "3.5", "", "", ""],
    ["東京", "-4", "2026/12/04", "TRUE", "¥700"],
  ];
  rows.forEach((row, r) => row.forEach((v, c) => wb.setCell(tableId, r, c < wb.table(tableId).columns.length ? wb.table(tableId).columns[c]!.meta.id : null, v, false)));
  return { wb, tableId };
}

async function roundTrip(wb: Workbook): Promise<Workbook> {
  const back = new Workbook(defaultContext);
  await readIshkInto(back, await writeIshk(wb));
  return back;
}

const rowsOf = (wb: Workbook, tableId: string) => {
  const t = wb.table(tableId);
  return t.readRows(0, t.rowCount);
};

describe("専用ファイル（.ishk）", () => {
  it("書き出して読み戻すと、型・書式・値・空値がそのまま戻る", async () => {
    const { wb, tableId } = sample();
    const back = await roundTrip(wb);
    expect(withoutRevision(back.info().tables)).toEqual(withoutRevision(wb.info().tables));
    expect(rowsOf(back, tableId)).toEqual(rowsOf(wb, tableId));
    // 元に戻す操作の記録は持ち込まない
    expect(back.history.undoLabel).toBeNull();
  });

  it("読み取り専用の設定も書いて読み戻す", async () => {
    const { wb, tableId } = sample();
    wb.setReadOnly(tableId, true);
    const back = await roundTrip(wb);
    expect(back.table(tableId).readOnly).toBe(true);
    expect((await roundTrip(back)).table(tableId).readOnly).toBe(true);
    back.setReadOnly(tableId, false);
    expect((await roundTrip(back)).table(tableId).readOnly).toBe(false);
  });

  it("「重複データ非表示」の設定も書いて読み戻す。true / false 以外なら開かない", async () => {
    const { wb, tableId } = sample();
    const columnId = wb.table(tableId).columns[0]!.meta.id;
    wb.updateColumn(tableId, columnId, { hideRepeats: true });
    const back = await roundTrip(wb);
    expect(back.table(tableId).columns.map((c) => !!c.meta.hideRepeats)).toEqual([true, false, false, false, false]);

    const zip = await ZipReader.open(await writeIshk(wb));
    const manifest = JSON.parse(new TextDecoder().decode(await zip.read("manifest.json")));
    manifest.tables[0].columns[0].hideRepeats = "yes";
    const entries: { name: string; data: Uint8Array }[] = [{ name: "manifest.json", data: text(JSON.stringify(manifest)) }];
    for (const name of zip.names()) if (name !== "manifest.json") entries.push({ name, data: await zip.read(name) });
    await expect(readIshkInto(new Workbook(defaultContext), await writeZip(entries))).rejects.toThrow("の設定が正しくありません");
  });

  it("行・列の縞模様の設定も書いて読み戻す。オフの縞は書かない", async () => {
    const { wb, tableId } = sample();
    wb.setStripes(tableId, { rows: true });
    const back = await roundTrip(wb);
    expect([back.table(tableId).rowStripes, back.table(tableId).columnStripes]).toEqual([true, false]);
    const zip = await ZipReader.open(await writeIshk(wb));
    const manifest = JSON.parse(new TextDecoder().decode(await zip.read("manifest.json")));
    expect(manifest.tables[0].rowStripes).toBe(true);
    expect("columnStripes" in manifest.tables[0]).toBe(false);
  });

  it("日時の列も、表示の形ごと書いて読み戻す。日時の形が正しくなければ開かない", async () => {
    const wb = new Workbook(defaultContext);
    const tableId = wb.createTable();
    const id = wb.table(tableId).columns[0]!.meta.id;
    wb.setCell(tableId, 0, id, "2026/12/5 9:05:07", false);
    wb.setCell(tableId, 1, id, "1960/1/1 0:00", false);
    wb.updateColumn(tableId, id, { format: { ...wb.table(tableId).columns[0]!.meta.format, datetimePattern: "yyyy-MM-dd HH:mm:ss" } });
    const back = await roundTrip(wb);
    expect(back.table(tableId).columns[0]!.meta.type).toBe("datetime");
    expect(rowsOf(back, tableId)).toEqual([["2026-12-05 09:05:07", "1960-01-01 00:00:00"]]);

    const file = await writeIshk(wb);
    const zip = await ZipReader.open(file);
    const manifest = JSON.parse(new TextDecoder().decode(await zip.read("manifest.json")));
    manifest.tables[0].columns[0].format.datetimePattern = "HH";
    const entries: { name: string; data: Uint8Array }[] = [{ name: "manifest.json", data: text(JSON.stringify(manifest)) }];
    for (const name of zip.names()) if (name !== "manifest.json") entries.push({ name, data: await zip.read(name) });
    await expect(readIshkInto(new Workbook(defaultContext), await writeZip(entries))).rejects.toThrow("日時の形式が正しくありません");
  });

  it("前の版の「年月日」の形の列は、ハイフン区切りにして開く（値はそのまま）", async () => {
    const { wb, tableId } = sample();
    const zip = await ZipReader.open(await writeIshk(wb));
    const manifest = JSON.parse(new TextDecoder().decode(await zip.read("manifest.json")));
    // 3列目が日付の列
    expect(manifest.tables[0].columns[2].type).toBe("date");
    manifest.tables[0].columns[2].format.datePattern = "yyyy年M月d日";
    const entries: { name: string; data: Uint8Array }[] = [{ name: "manifest.json", data: text(JSON.stringify(manifest)) }];
    for (const name of zip.names()) if (name !== "manifest.json") entries.push({ name, data: await zip.read(name) });
    const back = new Workbook(defaultContext);
    await readIshkInto(back, await writeZip(entries));
    expect(back.table(tableId).columns[2]!.meta.format.datePattern).toBe("yyyy-MM-dd");
    expect(rowsOf(back, tableId)[2]).toEqual(["2026-12-01", "2026-12-02", "", "2026-12-04"]);
  });

  it("行は表示順に並べ直して書き、消した行や使わなくなった値は残さない", async () => {
    const { wb, tableId } = sample();
    wb.deleteRows(tableId, 0, 1);
    wb.addRows(tableId, 0, 1);
    wb.setCell(tableId, 0, "c1", "名古屋", false);
    const zip = await ZipReader.open(await writeIshk(wb));
    const dict = JSON.parse(new TextDecoder().decode(await zip.read("columns/t1/c1.dict"))) as string[];
    expect(dict).toEqual(["名古屋", "大阪", "東京"]);
    const manifest = JSON.parse(new TextDecoder().decode(await zip.read("manifest.json")));
    expect(manifest).toMatchObject({ format: "inoshika", version: 2, byteOrder: "little", tables: [{ id: tableId, rowCount: 4 }] });
    const back = new Workbook(defaultContext);
    await readIshkInto(back, await writeIshk(wb));
    expect(rowsOf(back, tableId)).toEqual(rowsOf(wb, tableId));
  });

  it("値がほとんど重ならないテキスト列は、文字列のまま書いて読み戻す", async () => {
    const wb = new Workbook(defaultContext);
    const tableId = wb.createTable();
    const values = Array.from({ length: 10_000 }, (_, i) => [`電話${i}`]);
    wb.pasteCells(tableId, 0, 0, values);
    const zip = await ZipReader.open(await writeIshk(wb));
    expect(zip.has("columns/t1/c1.strings")).toBe(true);
    const back = await roundTrip(wb);
    expect(back.table(tableId).readRows(9_998, 2)).toEqual([["電話9998", "電話9999"]]);
  });

  it("INOSHIKA のファイルでないもの・新しい形式・壊れた値は、理由を返して開かない", async () => {
    const open = async (entries: { name: string; data: Uint8Array }[]) =>
      readIshkInto(new Workbook(defaultContext), await writeZip(entries)).then(
        () => "開けた",
        (e: unknown) => (e instanceof FileFormatError ? e.message : `想定外：${String(e)}`),
      );
    const manifest = (m: unknown) => ({ name: "manifest.json", data: text(JSON.stringify(m)) });
    const table = (columns: unknown[], rowCount = 1) => ({ format: "inoshika", version: 2, byteOrder: "little", tables: [{ id: "t1", name: "表", rowCount, frozenColumns: 0, nextColumnId: 2, columns }] });
    const numberColumn = { id: "c1", name: "金額", type: "number", format: {}, options: [], width: 120, encoding: "f64" };

    expect(await readIshkInto(new Workbook(defaultContext), new Blob(["a,b\n1,2\n"])).catch((e: Error) => e.message)).toContain(
      "INOSHIKA のファイルとして読めません",
    );
    expect(await open([{ name: "a.txt", data: text("x") }])).toBe("INOSHIKA のファイルではありません（manifest.json がありません）");
    expect(await open([manifest({ format: "inoshika", version: 3 })])).toContain("新しいバージョンの INOSHIKA で保存されたファイルです");
    expect(await open([manifest(table([{ ...numberColumn, type: "money" }]))])).toBe("テーブル「表」の列「金額」の型が正しくありません");
    expect(await open([manifest(table([numberColumn, { ...numberColumn, id: "c2" }]))])).toBe("テーブル「表」に同じ名前の列があります");
    expect(await open([manifest(table([numberColumn]))])).toBe("テーブル「表」の列「金額」のデータ（columns/t1/c1.null）がありません");
    const nan = new Uint8Array(new Float64Array([NaN]).buffer);
    expect(
      await open([manifest(table([numberColumn])), { name: "columns/t1/c1.null", data: new Uint8Array(1) }, { name: "columns/t1/c1.bin", data: nan }]),
    ).toBe("テーブル「表」の列「金額」に数として読めない値があります");
    expect(
      await open([manifest(table([numberColumn], 2)), { name: "columns/t1/c1.null", data: new Uint8Array(1) }, { name: "columns/t1/c1.bin", data: new Uint8Array(8) }]),
    ).toBe("テーブル「表」の列「金額」の値のデータの大きさが合いません");
  });

  it("前の形（版 1）のファイルは、日時の値（秒）をミリ秒に直して読む", async () => {
    const seconds = 20_000 * 86_400 + 9 * 3600 + 30 * 60;
    const datetimeColumn = { id: "c1", name: "受付", type: "datetime", format: {}, options: [], width: 160, encoding: "f64" };
    const manifest = {
      format: "inoshika",
      version: 1,
      byteOrder: "little",
      tables: [{ id: "t1", name: "表", rowCount: 2, frozenColumns: 0, nextColumnId: 2, columns: [datetimeColumn] }],
      constants: [{ id: "k1", name: "締め", type: "datetime", format: {}, value: seconds }],
    };
    const wb = new Workbook(defaultContext);
    await readIshkInto(
      wb,
      await writeZip([
        { name: "manifest.json", data: text(JSON.stringify(manifest)) },
        { name: "columns/t1/c1.null", data: new Uint8Array([0b10]) },
        { name: "columns/t1/c1.bin", data: new Uint8Array(new Float64Array([seconds, 0]).buffer) },
      ]),
    );
    const column = wb.table("t1").columns[0]!.data;
    expect(column.get(0)).toBe(seconds * 1000);
    expect(column.isNull(1)).toBe(true);
    expect(wb.constants[0]!.data.get(0)).toBe(seconds * 1000);
    // 保存し直すと新しい形（版 2）で、値はミリ秒のまま
    const back = await roundTrip(wb);
    expect(back.table("t1").columns[0]!.data.get(0)).toBe(seconds * 1000);
    expect(back.constants[0]!.data.get(0)).toBe(seconds * 1000);
  });

  it("読み込みに失敗したら、ワークブックの中身はそのまま", async () => {
    const { wb } = sample();
    const before = wb.info();
    await expect(readIshkInto(wb, new Blob(["x"]))).rejects.toThrow(FileFormatError);
    const after = wb.info();
    expect({ ...after, tables: withoutRevision(after.tables) }).toEqual({ ...before, tables: withoutRevision(before.tables) });
  });
});
