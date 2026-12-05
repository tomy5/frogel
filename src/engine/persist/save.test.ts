import { describe, expect, it } from "vitest";
import { Workbook } from "../workbook";
import { MemoryStore, hasUnsaved, restoreInto, type KeyValueStore } from "./snapshot";
import { saveErrorMessage, saveWorkbook } from "./save";

const ctx = () => ({ currentYear: 2026 });

function workbookWithCell(): Workbook {
  const wb = new Workbook(ctx);
  const id = wb.createTable();
  wb.setCell(id, 0, wb.tableInfo(id).columns[0]!.id, "100");
  return wb;
}

describe("保存", () => {
  it("変わったところを書き、開き直すと同じ内容になる", async () => {
    const wb = workbookWithCell();
    const store = new MemoryStore();
    expect(await saveWorkbook(wb, store)).toEqual({ ok: true });
    expect(hasUnsaved(wb)).toBe(false);
    const restored = new Workbook(ctx);
    await restoreInto(restored, store);
    expect(restored.table("t1").readRows(0, 1)).toEqual([["100"]]);
  });

  it("書けなければ理由を返し、次の保存で書き直せるよう変更を残す", async () => {
    const wb = workbookWithCell();
    const full: KeyValueStore = {
      get: async (keys) => keys.map(() => undefined),
      write: async () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    };
    expect(await saveWorkbook(wb, full)).toEqual({
      ok: false,
      message: "保存できませんでした：ブラウザの保存領域が足りません。使っていないテーブルを削除してください",
    });
    expect(hasUnsaved(wb)).toBe(true);
    const store = new MemoryStore();
    expect(await saveWorkbook(wb, store)).toEqual({ ok: true });
    const restored = new Workbook(ctx);
    await restoreInto(restored, store);
    expect(restored.table("t1").readRows(0, 1)).toEqual([["100"]]);
  });

  it("ほかのエラーは、そのメッセージを添える", () => {
    expect(saveErrorMessage(new Error("壊れています"))).toBe("保存できませんでした：壊れています");
  });
});
