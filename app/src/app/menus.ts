// 右クリックのメニューの中身（表・クイックアクセスツールバー・左のテーブルの一覧）。App が描き直すたびに作り直す

import type { ContextMenuKind } from "../grid/gridTypes";
import { msg } from "../shared/i18n";
import type { TableInfo } from "../shared/protocol";
import type { ActionContext, Setter } from "./actions/context";
import type { columnActions } from "./actions/columns";
import type { filterActions } from "./actions/filter";
import type { fitColumnActions } from "./actions/fitColumns";
import type { rowColumnActions } from "./actions/rowsColumns";
import type { sortDuplicateActions } from "./actions/sortDuplicates";
import type { tableActions } from "./actions/tables";
import { MOD, many } from "./appText";
import type { MenuItem } from "./ContextMenu";
import { addQuickAccess, moveQuickAccess, quickAccessFull, removeQuickAccess, saveQuickAccess } from "./quickAccess";
import { SHORTCUTS, formatShortcut } from "./shortcuts";

/** 表の右クリックのメニュー（行の番号・列の見出し・セル） */
export function gridMenu(
  ctx: ActionContext,
  {
    sorting,
    rowColumns,
    filtering,
    columnOps,
    fitting,
    startColumnRename,
  }: {
    sorting: ReturnType<typeof sortDuplicateActions>;
    rowColumns: ReturnType<typeof rowColumnActions>;
    filtering: ReturnType<typeof filterActions>;
    columnOps: ReturnType<typeof columnActions>;
    fitting: ReturnType<typeof fitColumnActions>;
    startColumnRename: (col: number) => void;
  },
) {
  const { grid, activeTable, lockMessage, selection, activeCol, selectedRows, selectedCols, canDeleteRows, canDeleteColumns, selectedColumnIds, setPanelOpen } = ctx;
  const { sortRows, openSortDialog } = sorting;
  const { insertRows, deleteRows, insertColumns, deleteColumns, moveSelectedColumns, moveLeftReason, moveRightReason, decodeUrls, pasteFromClipboard } = rowColumns;
  const { openFilter, filterByCell, clearFilter } = filtering;
  const { toggleHideRepeats } = columnOps;

  /** 右クリックのメニュー。値を変えられないテーブルでは、見る・選ぶ・見た目を変える項目のほかは選べなくする */
  const menuItems = (kind: ContextMenuKind): MenuItem[] => {
    const items = allMenuItems(kind);
    if (!lockMessage) return items;
    const allowed = new Set([msg.commands.copy, msg.commands.filterByCell, msg.commands.filter, msg.app.clearFilterMenu, msg.commands.hideRepeats, msg.commands.showRepeats, ...(ctx.activeTable?.readOnly ? [msg.commands.fitColumns] : [])]);
    return items.map((item) => (item.kind === "item" && !allowed.has(item.label) ? { ...item, disabled: true } : item));
  };
  const allMenuItems = (kind: ContextMenuKind): MenuItem[] => {
    const clipboard: MenuItem[] = [
      { kind: "item", label: msg.commands.cut, shortcut: `${MOD}X`, onSelect: () => grid.current?.copySelection(true) },
      { kind: "item", label: msg.commands.copy, shortcut: `${MOD}C`, onSelect: () => grid.current?.copySelection(false) },
      { kind: "item", label: msg.commands.paste, shortcut: `${MOD}V`, onSelect: pasteFromClipboard },
      { kind: "separator" },
    ];
    const rowItems: MenuItem[] = [
      { kind: "item", label: msg.app.insertRowAbove, onSelect: () => void insertRows(true) },
      { kind: "item", label: msg.app.insertRowBelow, onSelect: () => void insertRows(false) },
    ];
    const columnItems: MenuItem[] = [
      { kind: "item", label: msg.app.insertColumnLeft, onSelect: () => void insertColumns(true) },
      { kind: "item", label: msg.app.insertColumnRight, onSelect: () => void insertColumns(false) },
    ];
    const noSortColumn = activeCol >= (activeTable?.columns.length ?? 0);
    const deleteRowItem: MenuItem = {
      kind: "item",
      label: msg.commands.deleteRows(many(selectedRows)),
      danger: true,
      disabled: !canDeleteRows,
      onSelect: deleteRows,
    };
    const deleteColumnItem: MenuItem = {
      kind: "item",
      label: msg.commands.deleteColumns(many(selectedCols)),
      danger: true,
      disabled: !canDeleteColumns,
      onSelect: () => deleteColumns(selectedColumnIds()),
    };
    const decodeItem: MenuItem = { kind: "item", label: msg.commands.decode, title: msg.commands.decodeDescription, disabled: selectedRows === 0 || selectedCols === 0, onSelect: () => void decodeUrls() };
    const filterOffItems: MenuItem[] = activeTable?.filter
      ? [{ kind: "item", label: msg.app.clearFilterMenu, onSelect: () => void clearFilter() }]
      : [];
    switch (kind) {
      case "row":
        return [...clipboard, ...rowItems, { kind: "separator" }, deleteRowItem];
      case "column":
        return [
          ...clipboard,
          ...columnItems,
          { kind: "item", label: msg.commands.renameColumn, disabled: activeCol >= (activeTable?.columns.length ?? 0), onSelect: () => startColumnRename(activeCol) },
          {
            kind: "item",
            label: activeTable?.columns[activeCol]?.hideRepeats ? msg.commands.showRepeats : msg.commands.hideRepeats,
            disabled: activeCol >= (activeTable?.columns.length ?? 0),
            onSelect: () => void toggleHideRepeats(),
          },
          { kind: "item", label: msg.commands.fitColumns, disabled: selectedCols === 0, onSelect: fitting.fitSelectedColumns },
          { kind: "item", label: msg.commands.columnSettings, disabled: selectedCols === 0, onSelect: () => setPanelOpen(true) },
          decodeItem,
          { kind: "separator" },
          { kind: "item", label: msg.app.moveColumnLeft, shortcut: formatShortcut(SHORTCUTS.moveColumnsLeft), disabled: moveLeftReason !== null, onSelect: () => moveSelectedColumns(-1) },
          { kind: "item", label: msg.app.moveColumnRight, shortcut: formatShortcut(SHORTCUTS.moveColumnsRight), disabled: moveRightReason !== null, onSelect: () => moveSelectedColumns(1) },
          { kind: "separator" },
          { kind: "item", label: msg.commands.sortAscending, shortcut: formatShortcut(SHORTCUTS.sortAscending), disabled: noSortColumn, onSelect: () => void sortRows("asc") },
          { kind: "item", label: msg.commands.sortDescending, shortcut: formatShortcut(SHORTCUTS.sortDescending), disabled: noSortColumn, onSelect: () => void sortRows("desc") },
          { kind: "item", label: msg.commands.sortMulti, shortcut: formatShortcut(SHORTCUTS.sortMulti), disabled: (activeTable?.columns.length ?? 0) === 0, onSelect: () => openSortDialog() },
          { kind: "item", label: msg.commands.filter, shortcut: formatShortcut(SHORTCUTS.filter), disabled: noSortColumn, onSelect: () => openFilter() },
          ...filterOffItems,
          { kind: "separator" },
          deleteColumnItem,
        ];
      case "cell":
        return [
          ...clipboard,
          { kind: "item", label: msg.commands.filterByCell, disabled: noSortColumn || selection.anchor.row >= (activeTable?.rowCount ?? 0), onSelect: () => void filterByCell() },
          ...filterOffItems,
          decodeItem,
          { kind: "separator" },
          ...rowItems,
          ...columnItems,
          { kind: "separator" },
          deleteRowItem,
          deleteColumnItem,
        ];
    }
  };

  return menuItems;
}

/** クイックアクセスツールバーに足す・外す・並べ替える操作と、そのメニュー */
export function quickAccessMenu({
  quickAccess,
  setQuickAccess,
  setError,
}: {
  quickAccess: string[];
  setQuickAccess: Setter<string[]>;
  setError: Setter<string | null>;
}) {
  const updateQuick = (next: string[]) => {
    setQuickAccess(next);
    saveQuickAccess(next);
  };
  const moveQuick = (id: string, to: number) => updateQuick(moveQuickAccess(quickAccess, id, to));
  const quickMenuItems = (m: { id: string; from: "ribbon" | "quick" }): MenuItem[] => {
    const index = quickAccess.indexOf(m.id);
    if (index < 0) {
      return [
        {
          kind: "item",
          label: msg.app.addToQuickAccess,
          onSelect: () => {
            const next = addQuickAccess(quickAccess, m.id);
            if (next) updateQuick(next);
            else setError(quickAccessFull());
          },
        },
      ];
    }
    const remove: MenuItem = { kind: "item", label: msg.app.removeFromQuickAccess, onSelect: () => updateQuick(removeQuickAccess(quickAccess, m.id)) };
    if (m.from === "ribbon") return [remove];
    return [
      { kind: "item", label: msg.app.moveLeft, disabled: index === 0, onSelect: () => moveQuick(m.id, index - 1) },
      { kind: "item", label: msg.app.moveRight, disabled: index === quickAccess.length - 1, onSelect: () => moveQuick(m.id, index + 1) },
      { kind: "separator" },
      remove,
    ];
  };

  return { moveQuick, quickMenuItems };
}

/** 左の一覧のテーブルのメニュー */
export function tableMenuItems(tableId: string, { tables, tableListOps }: { tables: TableInfo[]; tableListOps: ReturnType<typeof tableActions> }): MenuItem[] {
  const { startTableRename, duplicateTable, toggleReadOnly, moveTable, pickedTableList, deleteTables } = tableListOps;
  return [
    { kind: "item", label: msg.app.rename, onSelect: () => startTableRename(tableId) },
    { kind: "item", label: msg.commands.duplicateTable, onSelect: () => void duplicateTable(tableId) },
    {
      kind: "item",
      label: tables.find((t) => t.id === tableId)?.readOnly ? msg.commands.readOnlyOff : msg.commands.readOnlyOn,
      onSelect: () => void toggleReadOnly(tables.find((t) => t.id === tableId) ?? null),
    },
    { kind: "separator" },
    ...(() => {
      const index = tables.findIndex((t) => t.id === tableId);
      return [
        { kind: "item" as const, label: msg.app.moveUp, disabled: index <= 0, onSelect: () => void moveTable(tableId, index - 1) },
        { kind: "item" as const, label: msg.app.moveDown, disabled: index >= tables.length - 1, onSelect: () => void moveTable(tableId, index + 1) },
      ];
    })(),
    { kind: "separator" },
    {
      kind: "item",
      label: pickedTableList(tableId).length > 1 ? msg.commands.deleteTables(pickedTableList(tableId).length) : msg.commands.deleteTable,
      danger: true,
      onSelect: () => deleteTables(pickedTableList(tableId)),
    },
  ];
}
