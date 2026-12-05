import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta, type ColumnType } from "../../shared/schema";
import { CHUNK_ROWS, createColumn, TextColumn } from "../store/column";
import { Table } from "../store/table";
import { Workbook } from "../workbook";
import { AutoSaver } from "./autosave";
import { MemoryStore, hasUnsaved, restoreInto, takeSaveBatch, type KeyValueStore } from "./snapshot";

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
    expect(restored.info().tables).toEqual(wb.info().tables.map((t) => ({ ...t })));
    expect(all(restored)).toEqual(all(wb));
    expect(hasUnsaved(restored)).toBe(false);
    // 復元したあとも編集できる
    restored.setCell("t1", n - 1, "c2", "中央");
    restored.addRows("t1", 0, 1);
    expect(all(restored)[1]![n]).toBe("中央");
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

describe("AutoSaver", () => {
  it("保存の状態を知らせ、失敗したら理由を伝えて、次の保存でやり直す", async () => {
    const wb = new Workbook(ctx);
    wb.addTable(bigTable(10));
    const memory = new MemoryStore();
    let fail = true;
    const store: KeyValueStore = {
      get: (keys) => memory.get(keys),
      write: async (d, p) => {
        if (fail) throw new Error("ディスクの書き込みエラー");
        await memory.write(d, p);
      },
    };
    const statuses: string[] = [];
    const saver = new AutoSaver(wb, store, (s, m) => statuses.push(m ? `${s}:${m}` : s), 0);
    await saver.flush();
    expect(statuses).toEqual(["error:保存できませんでした：ディスクの書き込みエラー"]);
    fail = false;
    await saver.flush();
    expect(statuses.at(-1)).toBe("saved");
    expect(memory.data.has("manifest")).toBe(true);
  });
});
