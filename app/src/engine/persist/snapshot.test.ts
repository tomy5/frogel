import type { TableInfo } from "../../shared/protocol";
import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta, type ColumnType } from "../../shared/schema";
import { CHUNK_ROWS, createColumn, TextColumn } from "../store/column";
import { Table } from "../store/table";
import { Workbook } from "../workbook";
import { MANIFEST_KEY, MemoryStore, hasUnsaved, restoreInto, takeSaveBatch, type KeyValueStore, type Manifest } from "./snapshot";

/** 比べるときは、情報を作った順の番号（revision）を除く */
const withoutRevision = (tables: TableInfo[]) => tables.map(({ revision: _revision, ...rest }) => rest);

const ctx = () => ({ currentYear: 2026 });

function meta(id: string, name: string, type: ColumnType): ColumnMeta {
  return { id, name, type, format: { ...DEFAULT_FORMAT }, options: [], width: 120 };
}

/** n 行：番号（数値）、区分（辞書化されるテキスト）、ID（重ならないテキスト）、済（真偽値） */
function bigTable(n: number, id = "t1"): Table {
  const t = new Table(id, "大きい表");
  const cols = [meta("c1", "番号", "number"), meta("c2", "区分", "text"), meta("c3", "ID", "text"), meta("c4", "済", "boolean")];
  const data = cols.map((m) => createColumn(m.type));
  for (let i = 0; i < n; i++) {
    data[0]!.push(i % 7 === 0 ? null : i);
    data[1]!.push(["東", "西", "南", "北"][i % 4]!);
    data[2]!.push(`ID-${i}`);
    data[3]!.push(i % 2);
  }
  cols.forEach((m, i) => t.columns.push({ meta: m, data: data[i]! }));
  // 読み込み直後の状態にする（ID 列は値が重ならないので辞書化をやめている）
  for (const c of t.columns) {
    if (c.data instanceof TextColumn && c.meta.id === "c3") {
      for (let s = 0; s < n; s++) c.data.set(s, `ID-${s}`);
    }
    c.data.markAllDirty();
  }
  t.nextColumnId = 5;
  t.resetOrder(n);
  return t;
}

async function saveAndRestore(wb: Workbook, store: MemoryStore): Promise<Workbook> {
  const batch = takeSaveBatch(wb);
  if (batch) await store.write(batch.deletes, batch.puts);
  const restored = new Workbook(ctx);
  await restoreInto(restored, store);
  return restored;
}

const all = (wb: Workbook, id = "t1") => {
  const t = wb.table(id);
  return t.readRows(0, t.rowCount);
};

describe("保存と復元", () => {
  it("何も保存されていなければ false", async () => {
    expect(await restoreInto(new Workbook(ctx), new MemoryStore())).toBe(false);
  });

  it("複数チャンクの表を保存して、同じ中身に戻す", async () => {
    const n = CHUNK_ROWS * 2 + 123;
    const wb = new Workbook(ctx);
    wb.addTable(bigTable(n));
    wb.setFrozen("t1", 1);
    const store = new MemoryStore();
    const restored = await saveAndRestore(wb, store);
    expect((wb.table("t1").columns[2]!.data as TextColumn).encoding).toBe("plain");
    expect(withoutRevision(restored.info().tables)).toEqual(withoutRevision(wb.info().tables));
    expect(all(restored)).toEqual(all(wb));
    expect(hasUnsaved(restored)).toBe(false);
    // 復元したあとも編集できる
    restored.setCell("t1", n - 1, "c2", "中央");
    restored.addRows("t1", 0, 1);
    expect(all(restored)[1]![n]).toBe("中央");
  });

  it("前の版の「年月日」の形で保存した日付・日時の列は、ハイフン区切りにして戻す", async () => {
    const wb = new Workbook(ctx);
    const t = new Table("t1", "日付");
    const date = createColumn("date");
    date.push(20_427);
    t.columns.push({ meta: meta("c1", "日付", "date"), data: date });
    t.resetOrder(1);
    wb.addTable(t);
    const store = new MemoryStore();
    const batch = takeSaveBatch(wb)!;
    await store.write(batch.deletes, batch.puts);
    const manifest = store.data.get(MANIFEST_KEY) as Manifest;
    (manifest.tables[0]!.columns[0]!.meta.format as { datePattern: string }).datePattern = "yyyy年M月d日";
    const restored = new Workbook(ctx);
    await restoreInto(restored, store);
    expect(restored.table("t1").columns[0]!.meta.format.datePattern).toBe("yyyy-MM-dd");
    expect(all(restored)).toEqual([["2025-12-05"]]);
  });

  it("見た目だけの設定の変更は、保存していない変更に数えないが、保存するときは書く", async () => {
    const wb = new Workbook(ctx);
    wb.addTable(bigTable(10));
    const store = new MemoryStore();
    const first = takeSaveBatch(wb)!;
    await store.write(first.deletes, first.puts);
    expect(hasUnsaved(wb)).toBe(false);

    wb.updateColumn("t1", "c2", { hideRepeats: true, width: 222 });
    wb.setFrozen("t1", 2);
    wb.setStripes("t1", { rows: true, columns: true });
    expect(hasUnsaved(wb)).toBe(false);
    const batch = takeSaveBatch(wb)!;
    // 一覧（列の定義）だけを書く。値のチャンクは書かない
    expect(batch.puts.map(([k]) => k)).toEqual(["manifest"]);
    await store.write(batch.deletes, batch.puts);
    expect(takeSaveBatch(wb)).toBeNull();

    const restored = new Workbook(ctx);
    await restoreInto(restored, store);
    expect(restored.table("t1").columns[1]!.meta).toMatchObject({ hideRepeats: true, width: 222 });
    expect(restored.table("t1").frozenColumns).toBe(2);
    expect([restored.table("t1").rowStripes, restored.table("t1").columnStripes]).toEqual([true, true]);
  });

  it("変わったチャンクだけを書く", async () => {
    const wb = new Workbook(ctx);
    wb.addTable(bigTable(CHUNK_ROWS * 3));
    const store = new MemoryStore();
    await saveAndRestore(wb, store);
    expect(hasUnsaved(wb)).toBe(false);

    wb.setCell("t1", CHUNK_ROWS + 5, "c1", "42");
    const batch = takeSaveBatch(wb)!;
    expect(batch.puts.map(([k]) => k)).toEqual(["t1/c1/1", "manifest"]);
  });

  it("行の追加・削除、列の削除、テーブルの削除を保存する", async () => {
    const wb = new Workbook(ctx);
    wb.addTable(bigTable(10));
    wb.addTable(bigTable(5, "t2"));
    const store = new MemoryStore();
    await saveAndRestore(wb, store);

    wb.deleteRows("t1", 0, 3);
    wb.addRows("t1", 2, 2);
    wb.setCell("t1", 2, "c2", "追加");
    wb.deleteColumns("t1", ["c4"]);
    wb.deleteTable("t2");
    const restored = await saveAndRestore(wb, store);
    expect(all(restored)).toEqual(all(wb));
    expect(restored.info().tables.map((t) => t.id)).toEqual(["t1"]);
    expect([...store.data.keys()].some((k) => k.startsWith("t2/") || k.startsWith("t1/c4/"))).toBe(false);
  });

  it("テーブルの順を変えたら保存し、同じ順で戻す", async () => {
    const wb = new Workbook(ctx);
    wb.addTable(bigTable(10));
    const other = wb.createTable();
    const store = new MemoryStore();
    await saveAndRestore(wb, store);
    wb.moveTable(other, 0);
    expect(hasUnsaved(wb)).toBe(true);
    const restored = await saveAndRestore(wb, store);
    expect(restored.info().tables.map((t) => t.id)).toEqual([other, "t1"]);
  });

  it("列の順を変えたら保存し、同じ順で戻す", async () => {
    const wb = new Workbook(ctx);
    wb.addTable(bigTable(10));
    const store = new MemoryStore();
    await saveAndRestore(wb, store);
    wb.moveColumns("t1", 3, 1, 0);
    expect(hasUnsaved(wb)).toBe(true);
    const restored = await saveAndRestore(wb, store);
    expect(restored.tableInfo("t1").columns.map((c) => c.id)).toEqual(["c4", "c1", "c2", "c3"]);
    expect(all(restored)).toEqual(all(wb));
  });

  it("型を変えた列は、新しい型で保存し直す", async () => {
    const wb = new Workbook(ctx);
    wb.addTable(bigTable(20));
    const store = new MemoryStore();
    await saveAndRestore(wb, store);
    wb.changeType("t1", "c1", "text");
    const restored = await saveAndRestore(wb, store);
    expect(restored.tableInfo("t1").columns[0]!.type).toBe("text");
    expect(all(restored)).toEqual(all(wb));
  });

  it("保存に失敗したら、変更の印を付け直す", async () => {
    const wb = new Workbook(ctx);
    wb.addTable(bigTable(10));
    const batch = takeSaveBatch(wb)!;
    expect(hasUnsaved(wb)).toBe(false);
    batch.restoreDirty();
    expect(hasUnsaved(wb)).toBe(true);
  });
});

