// 1つの列の設定（型・書式・数式・グループ化）と、列名の変更

import type { PanelOps } from "../ColumnPanel";
import { msg } from "../../shared/i18n";
import { message } from "../appText";
import { NEW_COLUMN } from "../NameEditors";
import type { ActionContext, Setter } from "./context";
import type { ColumnPopover, filterActions } from "./filter";
import type { rowColumnActions } from "./rowsColumns";

export function columnActions(
  ctx: ActionContext,
  {
    deleteColumns,
    setFilter,
    typeMenu,
    setTypeMenu,
    setRenamingColumn,
  }: {
    deleteColumns: ReturnType<typeof rowColumnActions>["deleteColumns"];
    setFilter: ReturnType<typeof filterActions>["setFilter"];
    typeMenu: ColumnPopover | null;
    setTypeMenu: Setter<ColumnPopover | null>;
    setRenamingColumn: Setter<string | null>;
  },
) {
  const { engine, grid, busy, activeTable, activeCol, dataRange, apply, setConfirm, setError, setNotice, tableOp, lockedNotice, selectedColumnIds } = ctx;

  /** 列の設定のパネルが使う操作 */
  const panelOps: PanelOps | null =
    engine && activeTable
      ? {
          update: async (columnId, changes) => {
            try {
              const r = await engine.request({ type: "updateColumn", tableId: activeTable.id, columnId, changes });
              if (!r.ok) return r.message;
              apply(r.workbook);
              return null;
            } catch (e) {
              return message(e);
            }
          },
          previewTypeChange: (columnId, columnType) =>
            engine.request({ type: "previewTypeChange", tableId: activeTable.id, columnId, columnType }),
          changeType: (columnId, columnType) =>
            void tableOp(engine.request({ type: "changeType", tableId: activeTable.id, columnId, columnType })),
          countChoiceUse: async (columnId, optionId) =>
            (await engine.request({ type: "countChoiceUse", tableId: activeTable.id, columnId, optionId })).count,
          previewFormula: (columnId, formula) => engine.request({ type: "previewFormula", tableId: activeTable.id, columnId, formula }),
          setFormula: async (columnId, formula) => {
            try {
              const r = await engine.request({ type: "setFormula", tableId: activeTable.id, columnId, formula });
              if (!r.ok) return r.message;
              apply(r.workbook);
              return null;
            } catch (e) {
              return message(e);
            }
          },
          previewSummaryFormula: (columnId, formula) => engine.request({ type: "previewSummaryFormula", tableId: activeTable.id, columnId, formula }),
          setSummaryFormula: async (columnId, formula) => {
            try {
              const r = await engine.request({ type: "setSummaryFormula", tableId: activeTable.id, columnId, formula });
              if (!r.ok) return r.message;
              apply(r.workbook);
              return null;
            } catch (e) {
              return message(e);
            }
          },
          filterFormulaErrors: (columnId) => void setFilter(columnId, { kind: "formulaErrors" }).then((problem) => problem && setError(problem)),
          setFrozen: (count) => void tableOp(engine.request({ type: "setFrozen", tableId: activeTable.id, count })),
          deleteColumn: (columnId) => deleteColumns([columnId]),
          confirm: setConfirm,
        }
      : null;

  /** 選んだ列（なければ今の列）の「グループ化」を切り替える。今の列に合わせて、全部オンか全部オフにする */
  const toggleHideRepeats = async () => {
    const meta = activeTable?.columns[activeCol];
    if (!panelOps || !meta) return;
    const next = !meta.hideRepeats;
    const ids = selectedColumnIds();
    const many = ids.includes(meta.id) && dataRange !== null;
    for (const id of many ? ids : [meta.id]) {
      const problem = await panelOps.update(id, { hideRepeats: next });
      if (problem) {
        setError(problem);
        return;
      }
    }
    // どの列を切り替えたかが分かるよう、その列全体を選ぶ
    setTimeout(() => (many ? grid.current?.selectColumns(dataRange.colStart, dataRange.colEnd) : grid.current?.selectColumns(activeCol)));
  };

  /** 数値の列の書式（桁区切り・% で表示）を切り替える。今の列に合わせ、選んだ数値の列をまとめてそろえる */
  const toggleNumberFormat = async (key: "thousands" | "percent") => {
    const meta = activeTable?.columns[activeCol];
    if (!panelOps || !meta || meta.type !== "number") return;
    const next = !meta.format[key];
    const ids = selectedColumnIds();
    const many = ids.includes(meta.id) && dataRange !== null;
    const targets = (many ? activeTable!.columns.filter((c) => ids.includes(c.id)) : [meta]).filter((c) => c.type === "number");
    for (const column of targets) {
      if (!!column.format[key] === next) continue;
      const problem = await panelOps.update(column.id, { format: { ...column.format, [key]: next } });
      if (problem) {
        setError(problem);
        return;
      }
    }
  };

  /** テーブルのすべての列の「グループ化」をそろえる。すべてオンならすべてオフに、それ以外はすべてオンにする */
  const allHideRepeats = !!activeTable && activeTable.columns.length > 0 && activeTable.columns.every((c) => c.hideRepeats);

  const toggleHideRepeatsAll = async () => {
    if (!panelOps || !activeTable || busy !== null) return;
    const next = !allHideRepeats;
    for (const column of activeTable.columns) {
      if (!!column.hideRepeats === next) continue;
      const problem = await panelOps.update(column.id, { hideRepeats: next });
      if (problem) {
        setError(problem);
        return;
      }
    }
    setNotice(next ? msg.app.hidRepeatsAll : msg.app.shownRepeatsAll);
    grid.current?.focus();
  };

  /** 左端から今の列までを固定しているか（そのときは、もう一度押すと解除する） */
  const frozenHere = !!activeTable && activeTable.frozenColumns === activeCol + 1;

  /** 左端から今の列までを固定する。すでにそうなら解除する */
  const toggleFrozen = async () => {
    if (!engine || !activeTable?.columns[activeCol]) return;
    const count = frozenHere ? 0 : activeCol + 1;
    if (!(await tableOp(engine.request({ type: "setFrozen", tableId: activeTable.id, count })))) return;
    const shown = grid.current?.fittingFrozen(count) ?? count;
    setNotice(count === 0 ? msg.app.unfroze : shown < count ? msg.app.frozePartly(count, shown) : msg.app.froze(count));
  };

  /** 見出しの型のアイコンを押した：型のメニューを出す（出ていれば閉じる） */
  const clickTypeIcon = (col: number) => {
    const meta = activeTable?.columns[col];
    if (!meta || busy !== null || lockedNotice()) return;
    if (typeMenu) {
      setTypeMenu(null);
      return;
    }
    const rect = grid.current?.headerScreenRect(col);
    setTypeMenu({ columnId: meta.id, anchor: rect ? { left: rect.left, top: rect.bottom + 2 } : { left: 200, top: 160 } });
  };

  const closeTypeMenu = () => {
    setTypeMenu(null);
    grid.current?.focus();
  };

  /** 見出しの上に、列名の入力欄を出す */
  const startColumnRename = (col: number) => {
    const meta = activeTable?.columns[col];
    if (!meta || busy !== null || lockedNotice()) return;
    grid.current?.revealColumn(col);
    setRenamingColumn(meta.id);
  };

  /**
   * 列名を変える。columnId が NEW_COLUMN（右端の空の列）なら、名前があるときだけ右端に列を足して名前を付ける。
   * 変えられなければ理由を返す（空の名前・前と同じ名前は何もしない）
   */
  const applyColumnName = async (columnId: string, name: string): Promise<string | null> => {
    if (!engine || !activeTable || !panelOps) return null;
    const next = name.trim();
    if (columnId === NEW_COLUMN) {
      if (next === "") return null;
      // 列を足す前に確かめる（足してから名前で断られると、名前のない列が残るため）
      if (activeTable.columns.some((c) => c.name === next)) return msg.workbook.duplicateColumnName(next);
      try {
        const r = await engine.request({ type: "addColumns", tableId: activeTable.id, at: activeTable.columns.length });
        apply(r.workbook);
        return await panelOps.update(r.columnIds[0]!, { name: next });
      } catch (e) {
        return message(e);
      }
    }
    const meta = activeTable.columns.find((c) => c.id === columnId);
    if (!meta || next === "" || next === meta.name) return null;
    return panelOps.update(columnId, { name: next });
  };

  /** 見出しの上の入力欄で決めた列名にする。name が null ならやめる。backToGrid なら表へフォーカスを戻す（Enter・Esc のとき） */
  const finishColumnRename = async (columnId: string, name: string | null, backToGrid: boolean) => {
    setRenamingColumn(null);
    if (backToGrid) grid.current?.focus();
    if (name === null) return;
    const problem = await applyColumnName(columnId, name);
    if (problem) setError(problem);
  };

  /**
   * 見出しの入力欄で Tab（back なら Shift+Tab）を押したとき：名前を決めて、隣の列の見出しに入力欄を移す（2026-12-11 に開発者が決めた）。
   * 名前が通らなければ移らずに理由を出し、false を返す（入力欄は開いたまま）。最後の列で Tab を押すと、右に列を足してその列へ移る。
   * 右端の空の列の入力欄で名前を入れて Tab を押したときも、その列を足したうえでもう1列足して移る。空のまま Tab を押すか、左端で Shift+Tab を押すと閉じて表へ戻る
   */
  const tabColumnRename = async (columnId: string, name: string, back: boolean): Promise<boolean> => {
    if (!activeTable) return true;
    const columns = activeTable.columns;
    const col = columnId === NEW_COLUMN ? columns.length : columns.findIndex((c) => c.id === columnId);
    const problem = await applyColumnName(columnId, name);
    if (problem) {
      setError(problem);
      return false;
    }
    const created = columnId === NEW_COLUMN && name.trim() !== "";
    const close = () => {
      setRenamingColumn(null);
      grid.current?.focus();
      return true;
    };
    if (back) {
      if (col <= 0) return close();
      grid.current?.revealColumn(col - 1);
      setRenamingColumn(columns[col - 1]!.id);
      return true;
    }
    if (columnId === NEW_COLUMN && !created) return close();
    if (created || col + 1 >= columns.length) {
      // 最後の列で Tab を押したら、右に列を足して、その列名の入力欄へ移る（仮の名前を全選択した状態。2026-12-11 に開発者が決めた）。
      // Esc でやめても、足した列は残す（元に戻すで消せる）
      const at = created ? columns.length + 1 : columns.length;
      try {
        const r = await engine!.request({ type: "addColumns", tableId: activeTable.id, at });
        apply(r.workbook);
        setTimeout(() => grid.current?.revealColumn(at));
        setRenamingColumn(r.columnIds[0]!);
        return true;
      } catch (e) {
        setError(message(e));
        return false;
      }
    }
    const target = col + 1;
    setTimeout(() => grid.current?.revealColumn(target));
    setRenamingColumn(columns[target]!.id);
    return true;
  };

  return {
    panelOps,
    toggleHideRepeats,
    toggleNumberFormat,
    allHideRepeats,
    toggleHideRepeatsAll,
    frozenHere,
    toggleFrozen,
    clickTypeIcon,
    closeTypeMenu,
    startColumnRename,
    finishColumnRename,
    tabColumnRename,
  };
}
