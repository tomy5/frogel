// 絞り込み

import { single } from "../../grid/selection";
import { msg } from "../../shared/i18n";
import type { FilterCondition, TableInfo } from "../../shared/protocol";
import { message } from "../appText";
import type { ActionContext, Setter } from "./context";

/** 開いている欄やメニュー（どの列か、どこに出すか） */
export type ColumnPopover = { columnId: string; anchor: { left: number; top: number } };

export function filterActions(ctx: ActionContext, { filterOpen, setFilterOpen }: { filterOpen: ColumnPopover | null; setFilterOpen: Setter<ColumnPopover | null> }) {
  const { engine, grid, switching, busy, activeTable, activeCol, selection, apply, fail, setError, setNotice, tableOp } = ctx;

  const nothingToFilter = msg.commands.reasons.filterSelectColumn;

  /** 列の絞り込みの欄を、その列の見出しの下に出す */
  const openFilter = (col = activeCol) => {
    const meta = activeTable?.columns[col];
    if (!meta || busy !== null) {
      if (activeTable && !meta) setError(nothingToFilter);
      return;
    }
    grid.current?.revealColumn(col);
    // 見えるところまでスクロールしてから、見出しの位置を測る
    requestAnimationFrame(() => {
      const rect = grid.current?.headerScreenRect(col);
      setFilterOpen({ columnId: meta.id, anchor: rect ? { left: rect.left, top: rect.bottom + 2 } : { left: 200, top: 160 } });
    });
  };

  /** 見出しの絞り込みのボタンを押した */
  const clickFilter = (col: number) => {
    if (filterOpen) setFilterOpen(null);
    else openFilter(col);
  };

  const closeFilter = () => {
    setFilterOpen(null);
    grid.current?.focus();
  };

  /** 絞り込んだあとの知らせ（行数は左下に出るので、何をしたかだけを書く） */
  const filterNotice = (info: TableInfo | undefined, done: string) => {
    if (!info) return;
    setNotice(info.filter ? done : msg.app.filterCleared);
  };

  /** 列の条件を決める（null なら消す）。うまくいかなければ理由を返す */
  const setFilter = async (columnId: string, condition: FilterCondition | null): Promise<string | null> => {
    if (!engine || !activeTable || switching.current) return null;
    const tableId = activeTable.id;
    try {
      const r = await engine.request({ type: "setFilter", tableId, columnId, condition });
      if (!r.ok) return r.message;
      apply(r.workbook);
      const name = activeTable.columns.find((c) => c.id === columnId)?.name ?? "";
      filterNotice(r.workbook.tables.find((t) => t.id === tableId), condition ? msg.app.filteredBy(name) : msg.app.filterRemoved(name));
      return null;
    } catch (e) {
      return message(e);
    }
  };

  /** 選んでいるセルの値と同じ行だけを見せる */
  const filterByCell = async () => {
    const meta = activeTable?.columns[activeCol];
    if (!engine || !activeTable || !meta || switching.current) return;
    if (selection.anchor.row >= activeTable.rowCount) {
      setError(msg.app.filterCellSelect);
      return;
    }
    const tableId = activeTable.id;
    try {
      const r = await engine.request({ type: "filterByCell", tableId, row: selection.anchor.row, columnId: meta.id });
      if (!r.ok) setError(r.message);
      else {
        apply(r.workbook);
        filterNotice(r.workbook.tables.find((t) => t.id === tableId), msg.app.filteredByCell(meta.name));
        setTimeout(() => grid.current?.select(single(0, activeCol)));
      }
    } catch (e) {
      fail(e);
    } finally {
      grid.current?.focus();
    }
  };

  const clearFilter = async () => {
    if (!engine || !activeTable || !activeTable.filter || switching.current) return;
    const tableId = activeTable.id;
    const r = await tableOp(engine.request({ type: "clearFilter", tableId }));
    if (r) filterNotice(r.workbook.tables.find((t) => t.id === tableId), "");
  };

  const reapplyFilter = async () => {
    if (!engine || !activeTable || !activeTable.filter || switching.current) return;
    const tableId = activeTable.id;
    const r = await tableOp(engine.request({ type: "reapplyFilter", tableId }));
    if (r) filterNotice(r.workbook.tables.find((t) => t.id === tableId), msg.app.refiltered);
  };

  return { nothingToFilter, openFilter, clickFilter, closeFilter, setFilter, filterByCell, clearFilter, reapplyFilter };
}
