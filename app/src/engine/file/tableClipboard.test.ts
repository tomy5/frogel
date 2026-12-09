import { describe, expect, it } from "vitest";
import { defaultContext } from "../types/values";
import { Workbook } from "../workbook";
import { FileFormatError } from "./ishk";
import { tableFromClipboardHtml, tableToClipboard } from "./tableClipboard";

/** 型の違う列を持つ表（文字・数値・日付・真偽値・選択肢）。値は入力と同じ道で入れる */
function sample(): { wb: Workbook; tableId: string } {
  const wb = new Workbook(defaultContext);
  const tableId = wb.createTable();
  wb.renameTable(tableId, "売上");
  const rows = [
    ["東京", "1234.5", "2026/12/07", "TRUE", "未着手"],
    ["大阪\tタブ", "", "2026/12/08", "FALSE", "完了"],
    ["改行\nあり", "-4", "", "", ""],
  ];
  rows.forEach((row, r) =>
    row.forEach((v, c) => {
      const columns = wb.table(tableId).columns;
      wb.setCell(tableId, r, c < columns.length ? columns[c]!.meta.id : null, v, true);
    }),
  );
  const columns = wb.table(tableId).columns;
  wb.changeType(tableId, columns[4]!.meta.id, "choice");
  columns.forEach((c, i) => wb.updateColumn(tableId, c.meta.id, { name: ["支店", "金額", "日付", "済み", "状態"][i]! }));
  return { wb, tableId };
}

const rowsOf = (wb: Workbook, tableId: string) => {
  const t = wb.table(tableId);
  return t.readRows(0, t.rowCount);
};

describe("テーブルのクリップボードの形", () => {
  it("テキストは1行目が列名のタブ区切りで、値は編集用の文字（桁区切りなし・日付は 2026-12-07）。タブや改行を含む値は引用符で囲む", async () => {
    const { wb, tableId } = sample();
    const { text, html } = await tableToClipboard(wb.table(tableId));
    expect(text).toBe(
      ["支店\t金額\t日付\t済み\t状態", "東京\t1234.5\t2026-12-07\tTRUE\t未着手", '"大阪\tタブ"\t\t2026-12-08\tFALSE\t完了', '"改行\nあり"\t-4\t\t\t'].join("\n"),
    );
    expect(html).toMatch(/^<meta charset="utf-8"><table data-inoshika="[A-Za-z0-9+/=]+"><tr><th>支店<\/th>/);
    expect(html).toContain("<td>大阪\tタブ</td>");
  });

  it("HTML の文字は逃がす（< > & \" をそのまま書かない）", async () => {
    const wb = new Workbook(defaultContext);
    const tableId = wb.createTable();
    wb.setCell(tableId, 0, wb.table(tableId).columns[0]!.meta.id, '<b>"A&B"</b>');
    const { html } = await tableToClipboard(wb.table(tableId));
    expect(html).toContain("<td>&lt;b&gt;&quot;A&amp;B&quot;&lt;/b&gt;</td>");
  });

  it("HTML から型・書式・選択肢・値・空値をそのまま戻す。並べ替えた順も戻す", async () => {
    const { wb, tableId } = sample();
    const table = wb.table(tableId);
    wb.sortRows(tableId, [{ columnId: table.columns[1]!.meta.id, direction: "asc" }]);
    const { html } = await tableToClipboard(table);
    const back = (await tableFromClipboardHtml(`<html><body>${html}</body></html>`))?.table;
    expect(back).toBeDefined();
    expect(back!.name).toBe("売上");
    // autoType が false の列は、ファイルには書かない（ないのと同じ）
    const metas = (t: typeof table) => t.columns.map(({ meta: { autoType, ...rest } }) => ({ ...rest, autoType: autoType === true }));
    expect(metas(back!)).toEqual(metas(table));
    expect(back!.readRows(0, back!.rowCount)).toEqual(table.readRows(0, table.rowCount));
  });

  it("INOSHIKA のテーブルが入っていない HTML なら null。壊れていれば理由を出して止める", async () => {
    expect(await tableFromClipboardHtml("")).toBeNull();
    expect(await tableFromClipboardHtml("<table><tr><td>1</td></tr></table>")).toBeNull();
    await expect(tableFromClipboardHtml('<table data-inoshika="AAAA">')).rejects.toBeInstanceOf(FileFormatError);
  });
});

describe("Workbook.pasteTable", () => {
  it("指定したテーブルのすぐ下に、新しい id と重ならない名前で貼る。元に戻すと消える。もとのテーブルは変えない", async () => {
    const { wb, tableId } = sample();
    const other = wb.createTable();
    const before = rowsOf(wb, tableId);
    const source = (await tableFromClipboardHtml((await tableToClipboard(wb.table(tableId))).html))!.table;
    const pasted = wb.pasteTable(source, tableId).tableId;
    expect(wb.tables.map((t) => t.id)).toEqual([tableId, pasted, other]);
    expect(pasted).not.toBe(tableId);
    expect(wb.table(pasted).name).toBe("売上 (2)");
    expect(rowsOf(wb, pasted)).toEqual(before);
    // 貼ったテーブルに入力しても、もとのテーブルは変わらない
    wb.setCell(pasted, 0, wb.table(pasted).columns[0]!.meta.id, "札幌");
    expect(rowsOf(wb, tableId)).toEqual(before);
    expect(wb.info().undoLabel).toBe("セルの編集");
    wb.undo();
    expect(wb.undo()).toBe("テーブルの貼り付け");
    expect(wb.tables.map((t) => t.id)).toEqual([tableId, other]);
    // 貼るのは中身を変える操作。場所がなければ最後に置く
    wb.markSaved();
    const last = wb.pasteTable((await tableFromClipboardHtml((await tableToClipboard(wb.table(tableId))).html))!.table, null).tableId;
    expect(wb.tables.at(-1)!.id).toBe(last);
    expect(wb.contentChanged()).toBe(true);
  });
});
