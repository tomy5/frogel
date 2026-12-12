// 行の並べ替えと、重複の削除

import type { DuplicateCount } from "../DuplicateDialog";
import { msg } from "../../shared/i18n";
import { nextSortDirection, sortLabel, type SortKey } from "../../shared/sort";
import { message } from "../appText";
import type { ActionContext, Setter } from "./context";

export function sortDuplicateActions(ctx: ActionContext, { setSortDialog }: { setSortDialog: Setter<boolean> }) {
  const { engine, grid, switching, busy, activeTable, activeCol, apply, fail, setError, setNotice, tableOp, lockedNotice } = ctx;

  /** 今の列の値で、テーブル全体の行を並べ替える（その時の1回だけ）。選んでいたセルの位置はそのまま */
  const sortRows = async (direction: "asc" | "desc", col = activeCol) => {
    const meta = activeTable?.columns[col];
    if (meta) await sortByKeys([{ columnId: meta.id, direction }]);
  };

  /**
   * keys の列で、テーブル全体の行を並べ替える（1つ目の列で並べ、同じ値の行は2つ目の列で、…）。
   * 終わったら、1つ目の列全体を選ぶ（どの列で並べ替えたかが分かるように。スクロールは動かさない）
   */
  const sortByKeys = async (keys: SortKey[]) => {
    const table = activeTable;
    if (!engine || !table || keys.length === 0 || switching.current) return;
    const r = await tableOp(engine.request({ type: "sortRows", tableId: table.id, keys }));
    if (!r) return;
    const named = keys.map((k) => ({ name: table.columns.find((c) => c.id === k.columnId)?.name ?? "", direction: k.direction }));
    setNotice(msg.app.sorted(sortLabel(named)));
    const col = table.columns.findIndex((c) => c.id === keys[0]!.columnId);
    // 新しい表の情報がグリッドに届いてから選ぶ
    if (col >= 0) setTimeout(() => grid.current?.selectColumns(col));
  };

  /** 重複している行の数を数える（重複を削除する窓で、消す前に見せる） */
  const countDuplicates = async (columnIds: string[]): Promise<DuplicateCount> => {
    if (!engine || !activeTable) return { message: msg.workbook.chooseDuplicateColumns };
    try {
      const r = await engine.request({ type: "countDuplicates", tableId: activeTable.id, columnIds });
      return r.ok ? { duplicates: r.duplicates, remaining: r.remaining } : { message: r.message };
    } catch (e) {
      return { message: message(e) };
    }
  };

  /** 重複している行を消す（今の並びで一番上の行を残す）。消した数を下の欄に出す */
  const removeDuplicates = async (columnIds: string[]) => {
    if (!engine || !activeTable) return;
    try {
      const r = await engine.request({ type: "removeDuplicates", tableId: activeTable.id, columnIds });
      if (!r.ok) {
        setError(r.message);
        return;
      }
      apply(r.workbook);
      setNotice(msg.duplicateDialog.removed(r.removed.toLocaleString("ja-JP")));
    } catch (e) {
      fail(e);
    } finally {
      grid.current?.focus();
    }
  };

  /** 複数の列で並べ替える窓を開く */
  const openSortDialog = () => {
    if (!activeTable || activeTable.columns.length === 0) return;
    setSortDialog(true);
  };

  /** 窓に初めに入れておく指定。並べ替えてあればその指定、なければ今の列（右端の空の列なら1列目）の昇順 */
  const sortDialogInitial = (): SortKey[] => {
    const table = activeTable!;
    if (table.sorted?.length) return table.sorted;
    const meta = table.columns[activeCol] ?? table.columns[0]!;
    return [{ columnId: meta.id, direction: "asc" }];
  };

  /** 見出しの並べ替えのボタンを押した */
  const clickSort = (col: number) => {
    const meta = activeTable?.columns[col];
    if (!meta || busy !== null || lockedNotice()) return;
    void sortRows(nextSortDirection(activeTable!.sorted, meta.id), col);
  };

  return { sortRows, sortByKeys, countDuplicates, removeDuplicates, openSortDialog, sortDialogInitial, clickSort };
}
