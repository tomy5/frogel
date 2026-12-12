// リボンのボタンの定義（どの操作に、どのアイコン・短い名前・押された見た目を付けるか）。
// リボンとクイックアクセスツールバーの両方がここから作る。入れられる id は Ribbon.tsx の RIBBON_ITEM_IDS と揃える

import { msg } from "../shared/i18n";
import type { WorkbookInfo } from "../shared/protocol";
import type { ActionContext } from "./actions/context";
import type { rowColumnActions } from "./actions/rowsColumns";
import type { Command } from "./commands";
import {
  AddColumnIcon,
  AddColumnLeftIcon,
  AddRowAboveIcon,
  AddRowIcon,
  CodeIcon,
  ColumnSettingsIcon,
  ColumnStripesIcon,
  CopyIcon,
  CutIcon,
  DeleteColumnIcon,
  DeleteRowIcon,
  FilterIcon,
  FitColumnsIcon,
  FreezeColumnsIcon,
  FormulaGuideIcon,
  HideRepeatsAllIcon,
  HideRepeatsIcon,
  InfoIcon,
  KeyboardIcon,
  NewBookIcon,
  OpenIcon,
  PasteIcon,
  PercentIcon,
  RedoIcon,
  RemoveDuplicatesIcon,
  RowStripesIcon,
  SaveAsIcon,
  SaveIcon,
  SearchIcon,
  SortMultiIcon,
  TextPanelIcon,
  ThousandsIcon,
  TransposeIcon,
  UndoIcon,
  VersionIcon,
  ZoomInIcon,
  ZoomOutIcon,
  ZoomResetIcon,
} from "./icons";
import type { RibbonItem } from "./RibbonButtons";

export function createRibbonItems(
  cmd: (id: string) => Command,
  {
    ctx,
    workbook,
    FILE_SAVE,
    panelOpen,
    textPanelOpen,
    transposed,
    allHideRepeats,
    frozenHere,
    toggleColumnSettings,
    insertColumns,
  }: {
    ctx: ActionContext;
    workbook: WorkbookInfo;
    FILE_SAVE: boolean;
    panelOpen: boolean;
    textPanelOpen: boolean;
    transposed: boolean;
    allHideRepeats: boolean;
    frozenHere: boolean;
    toggleColumnSettings: (focusPanel: boolean) => void;
    insertColumns: ReturnType<typeof rowColumnActions>["insertColumns"];
  },
): Record<string, RibbonItem> {
  const { activeTable, activeCol } = ctx;
  return {
    newBook: { command: cmd("newBook"), icon: NewBookIcon },
    open: { command: cmd("open"), icon: OpenIcon },
    save: {
      command: cmd("save"),
      icon: SaveIcon,
      title: FILE_SAVE ? msg.ribbon.saveTitle : msg.ribbon.downloadFrogelTitle,
    },
    saveAs: {
      command: cmd("saveAs"),
      icon: SaveAsIcon,
      title: FILE_SAVE ? msg.ribbon.saveAsTitle : msg.ribbon.downloadTitle,
    },
    undo: { command: cmd("undo"), icon: UndoIcon, label: msg.ribbon.undo, title: workbook.undoLabel ? cmd("undo").label : undefined },
    redo: { command: cmd("redo"), icon: RedoIcon, label: msg.ribbon.redo, title: workbook.redoLabel ? cmd("redo").label : undefined },
    paste: { command: cmd("paste"), icon: PasteIcon },
    cut: { command: cmd("cut"), icon: CutIcon },
    copy: { command: cmd("copy"), icon: CopyIcon },
    find: { command: cmd("find"), icon: SearchIcon },
    deleteRows: { command: cmd("deleteRows"), icon: DeleteRowIcon },
    removeDuplicates: {
      command: cmd("removeDuplicates"),
      icon: RemoveDuplicatesIcon,
      label: msg.ribbon.removeDuplicates,
      title: msg.ribbon.removeDuplicatesTitle,
    },
    deleteColumns: { command: cmd("deleteColumns"), icon: DeleteColumnIcon },
    sortMulti: {
      command: cmd("sortMulti"),
      icon: SortMultiIcon,
      label: msg.ribbon.sort,
      title: msg.ribbon.sortTitle,
    },
    filter: { command: cmd("filter"), icon: FilterIcon, label: msg.ribbon.filter, title: msg.ribbon.filterTitle },
    columnSettings: {
      command: cmd("columnSettings"),
      icon: ColumnSettingsIcon,
      label: msg.ribbon.columnSettings,
      pressed: panelOpen,
      onClick: () => toggleColumnSettings(false),
    },
    addRowsAbove: { command: cmd("addRowsAbove"), icon: AddRowAboveIcon },
    addRows: { command: cmd("addRows"), icon: AddRowIcon },
    addColumnsLeft: { command: cmd("addColumnsLeft"), icon: AddColumnLeftIcon },
    addColumns: { command: cmd("addColumns"), icon: AddColumnIcon, onClick: () => void insertColumns(false, true) },
    zoomIn: { command: cmd("zoomIn"), icon: ZoomInIcon },
    zoomOut: { command: cmd("zoomOut"), icon: ZoomOutIcon },
    zoomReset: { command: cmd("zoomReset"), icon: ZoomResetIcon, label: "100%" },
    hideRepeats: {
      command: cmd("hideRepeats"),
      icon: HideRepeatsIcon,
      label: msg.ribbon.hideRepeats,
      title: msg.ribbon.hideRepeatsTitle,
      pressed: !!activeTable?.columns[activeCol]?.hideRepeats,
    },
    thousands: {
      command: cmd("thousands"),
      icon: ThousandsIcon,
      label: msg.ribbon.thousands,
      title: msg.ribbon.thousandsTitle,
      pressed: activeTable?.columns[activeCol]?.type === "number" && !!activeTable.columns[activeCol]!.format.thousands,
    },
    percent: {
      command: cmd("percent"),
      icon: PercentIcon,
      label: msg.ribbon.percent,
      title: msg.ribbon.percentTitle,
      pressed: activeTable?.columns[activeCol]?.type === "number" && !!activeTable.columns[activeCol]!.format.percent,
    },
    hideRepeatsAll: {
      command: cmd("hideRepeatsAll"),
      icon: HideRepeatsAllIcon,
      label: msg.ribbon.hideRepeatsAll,
      title: msg.ribbon.hideRepeatsAllTitle,
      pressed: allHideRepeats,
    },
    fitColumns: { command: cmd("fitColumns"), icon: FitColumnsIcon, label: msg.ribbon.fitColumns, title: msg.ribbon.fitColumnsTitle },
    freezeColumns: {
      command: cmd("freezeColumns"),
      icon: FreezeColumnsIcon,
      label: msg.ribbon.freezeColumns,
      title: msg.ribbon.freezeColumnsTitle,
      pressed: frozenHere,
    },
    transpose: {
      command: cmd("transpose"),
      icon: TransposeIcon,
      label: msg.ribbon.transpose,
      title: msg.ribbon.transposeTitle,
      pressed: transposed,
    },
    textPanel: {
      command: cmd("textPanel"),
      icon: TextPanelIcon,
      label: msg.ribbon.textPanel,
      title: msg.ribbon.textPanelTitle,
      pressed: textPanelOpen,
    },
    rowStripes: { command: cmd("rowStripes"), icon: RowStripesIcon, label: msg.ribbon.rowStripes, pressed: !!activeTable?.rowStripes },
    columnStripes: { command: cmd("columnStripes"), icon: ColumnStripesIcon, label: msg.ribbon.columnStripes, pressed: !!activeTable?.columnStripes },
    about: { command: cmd("about"), icon: InfoIcon },
    version: { command: cmd("version"), icon: VersionIcon },
    shortcutList: { command: cmd("shortcutList"), icon: KeyboardIcon, label: msg.ribbon.shortcutList },
    formulaGuide: { command: cmd("formulaGuide"), icon: FormulaGuideIcon },
    commandPalette: { command: cmd("commandPalette"), icon: SearchIcon },
    github: { command: cmd("github"), icon: CodeIcon, label: "GitHub" },
  };
}
