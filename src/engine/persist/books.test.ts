import { describe, expect, it } from "vitest";
import { Workbook } from "../workbook";
import { PrefixedStore, bookDeletePrefixes, checkBookName, newBookEntry, readBookIndex, type BookIndex } from "./books";
import { saveWorkbook } from "./save";
import { MemoryStore, restoreInto } from "./snapshot";

const ctx = () => ({ currentYear: 2026 });

function workbook(value: string): Workbook {
  const wb = new Workbook(ctx);
  const id = wb.createTable();
  wb.setCell(id, 0, wb.tableInfo(id).columns[0]!.id, value);
  return wb;
}

describe("ブックの一覧", () => {
  it("何も保存されていなければ空", async () => {
    expect(await readBookIndex(new MemoryStore())).toEqual({ version: 1, nextBookId: 1, books: [] });
  });

  it("一覧ができる前のデータは、書き直さずに「ブック1」として載せる", async () => {
    const store = new MemoryStore();
    await saveWorkbook(workbook("前のデータ"), store);
    const index = await readBookIndex(store, 1000);
    expect(index.books).toEqual([{ id: "b0", prefix: "", name: "ブック1", savedAt: 1000 }]);
    expect(store.data.get("books")).toEqual(index);
    const restored = new Workbook(ctx);
    await restoreInto(restored, new PrefixedStore(store, ""));
    expect(restored.table("t1").readRows(0, 1)).toEqual([["前のデータ"]]);
  });

  it("名前は空・長すぎ・重複を断る", () => {
    const index: BookIndex = { version: 1, nextBookId: 2, books: [{ id: "b1", prefix: "b1/", name: "売上", savedAt: 0 }] };
    expect(checkBookName(index, " ", null)).toBe("ブックの名前を入力してください");
    expect(checkBookName(index, "あ".repeat(101), null)).toBe("ブックの名前は100文字までです");
    expect(checkBookName(index, "売上", null)).toContain("同じ名前のブックがすでにあります：「売上」");
    expect(checkBookName(index, "売上", "b1")).toBeNull();
    expect(newBookEntry(index, " 在庫 ", 5).entry).toEqual({ id: "b2", prefix: "b2/", name: "在庫", savedAt: 5 });
  });
});

describe("ブックごとの保存先", () => {
  it("キーの頭で分け、ほかのブックと混ざらない。消すときもそのブックだけ", async () => {
    const store = new MemoryStore();
    await saveWorkbook(workbook("A"), store, { prefix: "b1/" });
    await saveWorkbook(workbook("B"), store, { prefix: "b2/" });
    const a = new Workbook(ctx);
    await restoreInto(a, new PrefixedStore(store, "b1/"));
    expect(a.table("t1").readRows(0, 1)).toEqual([["A"]]);

    const prefixes = await bookDeletePrefixes(store, { id: "b1", prefix: "b1/", name: "A", savedAt: 0 });
    await store.write(prefixes, []);
    expect([...store.data.keys()].some((k) => k.startsWith("b1/"))).toBe(false);
    expect([...store.data.keys()].some((k) => k.startsWith("b2/"))).toBe(true);
  });

  it("一覧ができる前のブックは、そのテーブルのキーだけを消す", async () => {
    const store = new MemoryStore();
    await saveWorkbook(workbook("前"), store);
    await saveWorkbook(workbook("新"), store, { prefix: "b1/" });
    expect(await bookDeletePrefixes(store, { id: "b0", prefix: "", name: "ブック1", savedAt: 0 })).toEqual(["manifest", "t1/"]);
  });
});
