import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { MAX_TEXT_LENGTH } from "../shared/textLimit";
import { transposeTsv } from "../shared/tsv";
import {
  AddColumnIcon,
  AddFormulaColumnIcon,
  AddColumnLeftIcon,
  AddRowAboveIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  AddRowIcon,
  CloseIcon,
  CopyIcon,
  CutIcon,
  DeleteColumnIcon,
  ColumnSettingsIcon,
  DeleteRowIcon,
  DownloadIcon,
  InfoIcon,
  KeyboardIcon,
  ThousandsIcon,
  FormulaGuideIcon,
  MinusIcon,
  NewBookIcon,
  NewTableIcon,
  OpenIcon,
  PasteIcon,
  PlusIcon,
  RedoIcon,
  SaveAsIcon,
  SaveIcon,
  SearchIcon,
  UndoIcon,
  ZoomInIcon,
  ZoomOutIcon,
  ZoomResetIcon,
  HideRepeatsIcon,
  HideRepeatsAllIcon,
  RowStripesIcon,
  LockIcon,
  ColumnStripesIcon,
  TransposeIcon,
  TextPanelIcon,
  SunIcon,
  MoonIcon,
  CodeIcon,
  SortAscendingIcon,
  SortMultiIcon,
  GlobeIcon,
  SortDescendingIcon,
  FilterIcon,
  FilterOffIcon,
} from "./icons";
import type { BookInfo, CellRange, FileFormat, FilterCondition, RenamedName, SaveStatus, SummaryResult, TableInfo, WorkbookInfo } from "../shared/protocol";
import { NOTHING_TO_SAVE, TABLE_COPY_WARN_ROWS } from "../shared/protocol";
import { summaryKindsFor, summaryLabel, type ColumnType, type SummaryKind } from "../shared/schema";
import { ZOOM_MAX, ZOOM_MIN, clampZoom, type ContextMenuKind, type FrameInfo, type GridActions, type GridView, type Selection } from "../grid/GridView";
import { single } from "../grid/selection";
import { ConstantPanel, type ConstantOps } from "./ConstantPanel";
import { ColumnPanel, type PanelOps } from "./ColumnPanel";
import { formulaCellMessage } from "../shared/formulaMessages";
import { readOnlyMessage } from "../shared/readOnly";
import { COLOR_SCHEME_LABELS, applyColorSchemeToPage, loadColorScheme, saveColorScheme, type ColorScheme } from "./colorScheme";
import { TEXT_PANEL_DEFAULT_WIDTH, TextPanel, type TextPanelHandle } from "./TextPanel";
import { EngineClient } from "./engineClient";
import { GridHost } from "./GridHost";
import { ConfirmDialog, type ConfirmRequest } from "./Modal";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { CommandPalette, type Command } from "./CommandPalette";
import { IS_MAC, SHORTCUTS, formatShortcut, matchesShortcut, withShortcut } from "./shortcuts";
import { QuickAccessBar, RibbonCommand, ribbonContextMenu, type QuickAccessMenuOpener, type RibbonItem } from "./RibbonButtons";
import {
  QUICK_ACCESS_FULL,
  addQuickAccess,
  loadQuickAccess,
  loadRibbonCollapsed,
  moveQuickAccess,
  removeQuickAccess,
  saveQuickAccess,
  saveRibbonCollapsed,
} from "./quickAccess";
import { UnsavedDialog } from "./BookDialogs";
import { DownloadMenu, type DownloadFormat } from "./DownloadMenu";
import { AboutDialog, FormulaGuideDialog, ShortcutsDialog } from "./HelpDialogs";
import { SortDialog } from "./SortDialog";
import { LOCALES, locale, msg, setLocale, type Locale } from "../shared/i18n";
import { applyLocaleToPage, saveLocale } from "./localeChoice";
import { nextSortDirection, sortLabel, type SortKey } from "../shared/sort";
import { FindBar, type FindBarHandle } from "./FindBar";
import { FilterPopover } from "./FilterPopover";
import { TypeMenu } from "./TypeIcon";
import {
  FORMAT_LABELS,
  FileWriteError,
  baseName,
  canSaveToFiles,
  formatOfName,
  lastModifiedOf,
  pickFileToOpen,
  pickFileToSave,
  writeToFile,
  type OpenedFormat,
} from "./localFile";

type EngineStatus = { kind: "connecting" } | { kind: "ready" } | { kind: "failed"; message: string };

type Busy = { label: string; loaded: number; total: number };

/** まっさらなブックで「新規」を使えない理由 */
const FRESH_BOOK = "まだ何も変えていない新しいブックです。このまま使えます";
/** 保存していない変更があるときの答え */
type UnsavedChoice = "save" | "discard" | "cancel";

/** 読み込みを始めてから、表の見えている範囲がすべて描けるまでの時間を測る */
type LoadTiming = { tableId: string; startedAt: number };

const nf = new Intl.NumberFormat("ja-JP");
const EMPTY_WORKBOOK: WorkbookInfo = { tables: [], constants: [], undoLabel: null, redoLabel: null, blank: true };

const SAVE_LABELS: Record<SaveStatus, string> = {
  saved: "保存済み",
  unsaved: "保存していない変更があります",
};

/** CSV・TSV（区切りは計算エンジンがファイル名と中身から決める） */
function isCsvFile(file: File): boolean {
  return /\.(csv|tsv|txt)$/i.test(file.name) || file.type === "text/csv" || file.type === "text/tab-separated-values";
}

/**
 * 手元のファイルに直接保存できるか（Chrome・Edge など）。できるときは「保存」は手元のファイルに書き、
 * できないとき（Safari・Firefox）は、INOSHIKA 形式（.ishk）のファイルをダウンロードする（ほかの形式も「ダウンロード」で作る）
 */
const FILE_SAVE = canSaveToFiles();

/**
 * 開いているブックの保存先のファイル。handle がないのは、選ぶ画面を使わずに開いたファイル（初めての保存で場所を選ぶ）。
 * overwriteChecked：Excel・CSV・TSV に上書きしてよいか、もう確かめた
 */
type FileTarget = { handle: FileSystemFileHandle | null; name: string; format: OpenedFormat | null; lastModified: number | null; overwriteChecked: boolean; font: string | null };

/** Excel 形式の本文のフォント（いつもこのフォントで書く。等幅なので、英字と数字の混ざったコードでも桁がずれない） */
/** 今の画面の言語で書き出す Excel 形式の本文のフォント（engine/file/xlsx.ts の recommendedFont と同じ） */
const recommendedFontName = () => (locale === "ja" ? "BIZ UDゴシック" : "Noto Sans Mono");
/** 元のファイルのフォントが、今の言語で書き出すフォントと同じか（同じなら「フォントを変えます」と知らせない） */
const isRecommendedFont = (name: string) =>
  locale === "ja" ? /^BIZ ?UD ?(ゴシック|Gothic)$/i.test(name.trim()) : /^Noto ?Sans ?Mono$/i.test(name.trim());

/** Excel 形式（.xlsx・.xlsm・.xls） */
function isExcelFile(file: File): boolean {
  return /\.(xlsx|xlsm|xls)$/i.test(file.name);
}

/** 専用ファイル（.ishk） */
function isIshkFile(file: File): boolean {
  return /\.ishk$/i.test(file.name);
}

/** ダウンロードとして保存する（どのブラウザでも同じ動きにする） */
function download(file: Blob, fileName: string): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Excel 形式に書き出すとき、Excel の決まりに合わせて変えた名前の知らせ（なければ空文字） */
function renamedNotice(renamed: readonly RenamedName[]): string {
  if (renamed.length === 0) return "";
  const KIND = { sheet: "シート名", table: "テーブル名" } as const;
  const shown = renamed.slice(0, 3).map((r) => `${KIND[r.kind]}「${r.from}」→「${r.to}」`);
  const more = renamed.length > 3 ? `ほか${renamed.length - 3}件` : "";
  return `。Excel で使えない名前は、Excel の中だけ変えています：${shown.join("、")}${more}`;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** クリップボードに書く。値の用意を待つあいだも、操作の直後として扱われるよう ClipboardItem を使う */
async function writeClipboard(text: Promise<string>): Promise<void> {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    try {
      const blob = text.then((t) => new Blob([t], { type: "text/plain" }));
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
      return;
    } catch {
      // 下の方法で試す
    }
  }
  await navigator.clipboard.writeText(await text);
}

/** テーブルをまるごとクリップボードに書く（タブ区切りのテキストと、INOSHIKA のテーブルを埋めた HTML） */
async function writeClipboardTable(data: Promise<{ text: string; html: string }>): Promise<void> {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
    await navigator.clipboard.writeText((await data).text);
    return;
  }
  await navigator.clipboard.write([
    new ClipboardItem({
      "text/plain": data.then((d) => new Blob([d.text], { type: "text/plain" })),
      "text/html": data.then((d) => new Blob([d.html], { type: "text/html" })),
    }),
  ]);
}

declare global {
  interface Window {
    /** ?debug を付けて開いたときだけ置く。性能の計測とテストに使う */
    __inoshika?: { grid: GridView | null; lastFrame?: FrameInfo; frames?: number };
  }
}

const debug = new URLSearchParams(location.search).has("debug");

const MOD = IS_MAC ? "⌘" : "Ctrl+";

/** 表示倍率を10%の区切りに合わせて1段動かす（112% から拡大なら 120%） */
function stepZoom(zoom: number, dir: 1 | -1): number {
  const percent = Math.round(zoom * 100);
  const tens = dir > 0 ? Math.floor(percent / 10) + 1 : Math.ceil(percent / 10) - 1;
  return clampZoom(tens / 10);
}

/** 「3行」「1列」のような数え方。1つなら数を付けない（「行を削除」） */
/** 表の入力欄のほかの入力欄（検索の欄・列の設定など）にフォーカスがある */
const typingElsewhere = () => !!document.activeElement?.closest("input, select, textarea:not(.cell-editor), [contenteditable]");

/** 10万字を超えるため入れなかったセルの知らせ（「2セルは100,000字を超えるため貼り付けませんでした（3行目の「メモ」：123,456字）」） */
const tooLongMessage = (count: number, first: string | null, what: "貼り付け" | "置換") =>
  `${nf.format(count)}セルは1セルに入る${nf.format(MAX_TEXT_LENGTH)}字を超えるため${what === "貼り付け" ? "貼り付けませんでした" : "置換しませんでした"}（${first ?? ""}）`;

const counted = (n: number, unit: string) => (n > 1 ? `${nf.format(n)}${unit}` : unit);

/** ソースコードを公開している GitHub のページ */
const GITHUB_URL = "https://github.com/tomy5/inoshika";
/** 行と列を入れ替えた表示（読み取りのみ）で、値を変える操作をしようとしたときの理由と戻し方 */
const TRANSPOSED_MESSAGE = "行と列を入れ替えて表示しているあいだは変更できません。表示タブの「行と列を入れ替え」をもう一度押すと元に戻ります";
/** 行と列を入れ替えた表示のあいだ止める操作（値・列・並び・絞り込みの条件・表の設定を変えるもの） */
const TRANSPOSED_BLOCKED = new Set([
  "undo",
  "redo",
  "cut",
  "paste",
  "insertToday",
  "insertNow",
  "fillDown",
  "decodeUrls",
  "addRows",
  "addRowsAbove",
  "deleteRows",
  "addColumns",
  "addColumnsLeft",
  "addFormulaColumn",
  "deleteColumns",
  "moveColumnsLeft",
  "moveColumnsRight",
  "renameColumn",
  "hideRepeats",
  "hideRepeatsAll",
  "thousands",
  "sortAscending",
  "sortDescending",
  "sortMulti",
  "filter",
  "filterByCell",
  "clearFilter",
  "reapplyFilter",
  "replace",
  "columnSettings",
  "textPanel",
  "rowStripes",
  "columnStripes",
  "chooseSummary",
]);
/**
 * 読み取り専用のテーブルで止める操作（値・行・列・並びを変えるもの）。見た目だけの操作（絞り込み・同じ値を隠す・縞模様・集計行）と、
 * 元に戻す・やり直す（エンジンが、読み取り専用のテーブルを変える操作だけを止める）は止めない
 */
const READ_ONLY_BLOCKED = new Set([
  "cut",
  "paste",
  "insertToday",
  "insertNow",
  "fillDown",
  "decodeUrls",
  "addRows",
  "addRowsAbove",
  "deleteRows",
  "addColumns",
  "addColumnsLeft",
  "addFormulaColumn",
  "deleteColumns",
  "moveColumnsLeft",
  "moveColumnsRight",
  "renameColumn",
  "thousands",
  "sortAscending",
  "sortDescending",
  "sortMulti",
  "replace",
  "columnSettings",
  "textPanel",
]);
/** 「デコード」の説明（マウスを乗せたときに出す） */
const DECODE_DESCRIPTION = "URL の %E7%8C%AA のような部分を、読める日本語に戻します";
const SAVING_MESSAGE = "保存しているところです。保存が終わってから、もう一度開いてください";
const SWITCHING_MESSAGE = "ブックを切り替えています。開き終わってから、もう一度入力してください";

export function App({ localeChoices = ["ja"] }: { localeChoices?: readonly Locale[] }) {
  const [engine, setEngine] = useState<EngineClient | null>(null);
  const [status, setStatus] = useState<EngineStatus>({ kind: "connecting" });
  const [workbook, setWorkbook] = useState<WorkbookInfo>(EMPTY_WORKBOOK);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection>(single(0, 0));
  /** 右に出すパネル（一度に1つ）：列の設定か、選んだセルの全文か、定数の設定 */
  const [sidePanel, setSidePanel] = useState<"column" | "text" | "constant" | null>(null);
  /** 定数の設定で開いている定数の id */
  const [constantId, setConstantId] = useState<string | null>(null);
  const [constantFocus, setConstantFocus] = useState(0);
  const panelOpen = sidePanel === "column";
  const textPanelOpen = sidePanel === "text";
  /** 列の設定を開け閉めする（全文のパネルが開いていれば、開くときに入れ替える） */
  const setPanelOpen = useCallback((open: boolean) => setSidePanel((s) => (open ? "column" : s === "column" ? null : s)), []);
  const textPanel = useRef<TextPanelHandle>(null);
  /** 入力中の Alt+Enter で、全文のパネルで書き続ける文字 */
  const [textDraft, setTextDraft] = useState<{ text: string; caret: number; n: number } | null>(null);
  const [textPanelFocus, setTextPanelFocus] = useState(0);
  /** 左の一覧でテーブルをドラッグしているとき：どのテーブルを、どのすき間（gap 番目のテーブルの上）へ。gap が null なら動かさない */
  const [tableDrop, setTableDrop] = useState<{ tableId: string; gap: number | null } | null>(null);
  const suppressTableClick = useRef(false);
  /** 全文のパネルの幅。左の境界線を引っ張ると変わる（ページを開いているあいだだけ覚える） */
  const [textPanelWidth, setTextPanelWidth] = useState(TEXT_PANEL_DEFAULT_WIDTH);
  /** 列の見出しを押して列ごと選んだところか（そのときは選んだセルが変わっても、開いた列の設定を全文のパネルに入れ替えない） */
  const headerPicked = useRef(false);
  /** ブックを開いた回数（開き直すとテーブルの id が前と同じでも、選んだセルに合わせて全文のパネルを開け閉めし直すため） */
  const [bookOpened, setBookOpened] = useState(0);
  const [save, setSave] = useState<SaveStatus>("saved");
  /** 開いているブックを、このページで保存（ダウンロード）したか。保存先のファイルがないブックでも、保存したあとは「保存済み」を出す */
  const [downloaded, setDownloaded] = useState(false);
  /** 開いているブックの保存先のファイル（手元のファイルに保存できるブラウザだけ）。null は新しいブック */
  /** 開いているのが、起動したときの新しいブックのままか（ファイルを開いたら false） */
  const [startBook, setStartBook] = useState(true);
  const [fileTarget, setFileTarget] = useState<FileTarget | null>(null);
  const fileTargetRef = useRef(fileTarget);
  fileTargetRef.current = fileTarget;
  /**
   * 裏で行っている上書き保存（⌘S・保存ボタン）。保存中も入力を続けられ、上の帯には「保存中…」と出す。
   * 表の真ん中には何も出さない（進み具合は上の帯に出す。2026-12-09 に開発者が決めた）
   */
  const [savingInBackground, setSavingInBackground] = useState(false);
  const savingRef = useRef<Promise<boolean> | null>(null);
  /** 保存中にもう一度保存を頼まれたら、今の保存が終わってから1回だけ続けて保存する */
  const queuedSaveRef = useRef<Promise<boolean> | null>(null);
  /**
   * 保存・ダウンロードの進み具合。表の真ん中には出さず、上の帯（ブック名の右）に「保存中… 45%」のように出す
   * （2026-12-09 に開発者が決めた）。そのあいだも入力は止めない（保存する中身は頼んだ時点のもの。エンジンは頼まれた順に1つずつ処理する）
   */
  const [headerTask, setHeaderTask] = useState<{ label: string; loaded: number; total: number } | null>(null);
  const headerTaskIdRef = useRef(0);
  const headerProgress = useCallback((label: string) => {
    const id = ++headerTaskIdRef.current;
    setHeaderTask({ label, loaded: 0, total: 0 });
    return {
      progress: (loaded: number, total: number) => {
        if (headerTaskIdRef.current === id) setHeaderTask({ label, loaded, total });
      },
      done: () => {
        if (headerTaskIdRef.current === id) setHeaderTask(null);
      },
    };
  }, []);
  const [busy, setBusy] = useState<Busy | null>(null);
  /** 一覧に描かれたらフォーカスを置くテーブル（貼り付けたテーブル）。フレームを待つだけでは、まだ描かれていないことがある */
  const [focusTableItem, setFocusTableItem] = useState<string | null>(null);
  useEffect(() => {
    if (focusTableItem === null) return;
    const item = document.querySelector<HTMLElement>(`.table-item[data-table-id="${focusTableItem}"]`);
    if (!item) return;
    item.focus();
    setFocusTableItem(null);
  });
  /**
   * ブックを切り替えている途中（確認から新しいブックを表示するまで）。テーブルの id（t1 など）は
   * ブックをまたいで重なるので、この間の表への入力が切り替え先のブックに入らないよう受け付けない
   */
  const switching = useRef(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loadSeconds, setLoadSeconds] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [menu, setMenu] = useState<{ kind: ContextMenuKind; x: number; y: number } | null>(null);
  /** 集計行の集計を選ぶメニュー（列の id と、出す位置） */
  const [summaryMenu, setSummaryMenu] = useState<{ columnId: string; x: number; y: number } | null>(null);
  /** 集計の一覧に並べる、それぞれを選んだら出る値（一覧はすぐ出し、値は計算でき次第入れる） */
  const [summaryPreview, setSummaryPreview] = useState<{ columnId: string; results: Partial<Record<SummaryKind, SummaryResult>> } | null>(null);
  /** 左の一覧で右クリックしたテーブルのメニュー */
  const [tableMenu, setTableMenu] = useState<{ tableId: string; x: number; y: number } | null>(null);
  /** 左の一覧で名前を変えているテーブル */
  const [renamingId, setRenamingId] = useState<string | null>(null);
  /** 見出しの上で名前を変えている列 */
  const [renamingColumn, setRenamingColumn] = useState<string | null>(null);
  /** 列名の変更を始める（グリッドの操作から呼ぶので、いつも最新の関数を指す） */
  const startColumnRename = useRef<(col: number) => void>(() => {});
  /** 見出しの並べ替えのボタン（最初は昇順、昇順に並んでいる列でもう一度押すと降順） */
  const sortClicked = useRef<(col: number) => void>(() => {});
  /** 選んだセルの続きを、最後の行まで入れる（右下のつまみのダブルクリックと ⌘D） */
  const fillDown = useRef<(tableId: string, range: CellRange) => Promise<void>>(async () => {});
  /** 最後の行で Enter を押したとき（App の state を見るので、描くたびに入れ替える） */
  const appendRow = useRef<(tableId: string, at: number) => Promise<void>>(async () => {});
  const summaryClicked = useRef<(col: number) => void>(() => {});
  /** セルで数式を打つときの候補に出す定数（いつも最新のブックの定数） */
  const constantsRef = useRef<WorkbookInfo["constants"]>([]);
  constantsRef.current = workbook.constants;
  /** 見出しの「同じ値を隠す」のボタン（その列だけを切り替える） */
  const hideRepeatsClicked = useRef<(col: number) => void>(() => {});
  const filterClicked = useRef<(col: number) => void>(() => {});
  const typeIconClicked = useRef<(col: number) => void>(() => {});
  /** 見出しのドラッグで列を移す */
  const columnsDropped = useRef<(start: number, count: number, to: number) => void>(() => {});
  const [ribbonTab, setRibbonTab] = useState<RibbonTab>("home");
  /** リボンを隠しているか（タブの行だけを出す）。ブラウザに覚えさせる */
  const [ribbonCollapsed, setRibbonCollapsed] = useState(() => loadRibbonCollapsed());
  const toggleRibbon = useCallback(() => setRibbonCollapsed((c) => !c), []);
  useEffect(() => saveRibbonCollapsed(ribbonCollapsed), [ribbonCollapsed]);
  /** クイックアクセスツールバーに並べる操作（リボンのボタンの id）。ブラウザに覚えさせる */
  const [quickAccess, setQuickAccess] = useState<string[]>(() => loadQuickAccess((id) => RIBBON_ITEM_IDS.has(id)));
  /** クイックアクセスツールバーに足す・外すメニュー */
  const [quickMenu, setQuickMenu] = useState<{ id: string; x: number; y: number; from: "ribbon" | "quick" } | null>(null);
  /** ヘルプの画面（「INOSHIKA について」「ショートカットキー」） */
  const [help, setHelp] = useState<"about" | "shortcuts" | "formula" | null>(null);
  /** 複数の列で並べ替える窓を開いているか */
  const [sortDialog, setSortDialog] = useState(false);
  /** 表の表示倍率（1 = 100%） */
  const [zoom, setZoom] = useState(1);
  /** 行と列を入れ替えて表示しているか（読み取りのみ）。テーブルごとには覚えず、ブックを開き直すと元の表示に戻る */
  const [transposed, setTransposed] = useState(false);
  /** テーマ（ライト・ダーク） */
  const [colorScheme, setColorScheme] = useState<ColorScheme>(loadColorScheme);
  /** 開いているブック（名前は、開いたファイルか、保存したファイルの名前。新しいブックは「Book」） */
  const [book, setBook] = useState<BookInfo>({ name: "" });
  /** 「ダウンロード」のメニューを開く（ショートカットキーから。リボンのファイルのタブに切り替えてから開く） */
  const [downloadOpen, setDownloadOpen] = useState(false);
  /** 操作を探す画面（コマンドパレット） */
  const [paletteOpen, setPaletteOpen] = useState(false);
  /** 検索の欄（開いていなければ null）。replace は開いたときに置換の欄も開くか */
  const [findBar, setFindBar] = useState<{ replace: boolean } | null>(null);
  /** 開いている絞り込みの欄（どの列か、どこに出すか） */
  const [filterOpen, setFilterOpen] = useState<{ columnId: string; anchor: { left: number; top: number } } | null>(null);
  /** 開いている型のメニュー（列の見出しの型のアイコンを押したとき） */
  const [typeMenu, setTypeMenu] = useState<{ columnId: string; anchor: { left: number; top: number } } | null>(null);
  const findRef = useRef<FindBarHandle>(null);
  /** 列の設定を開いたときに、パネルへフォーカスを移す（キーボードで開いたとき）。数が変わるたびに移す */
  const [panelFocus, setPanelFocus] = useState(0);
  /** 数が変わったら、列の設定で今の列の数式の欄を出す */
  const [formulaRequest, setFormulaRequest] = useState(0);
  /** 変わったら、列の設定で列 columnId の集計の式の欄を出してフォーカスを移す */
  const [summaryFormulaRequest, setSummaryFormulaRequest] = useState<{ columnId: string; n: number } | null>(null);
  /** 保存していない変更があるときの確認 */
  const [unsavedAsk, setUnsavedAsk] = useState<{ resolve: (choice: UnsavedChoice) => void } | null>(null);
  /** 「開く」で使う（専用ファイル・Excel・CSV・TSV） */
  const openFileInput = useRef<HTMLInputElement>(null);
  /** 「開く」（下で決める） */
  const chooseFileRef = useRef<() => void>(() => {});
  const timing = useRef<LoadTiming | null>(null);
  const grid = useRef<GridView | null>(null);
  /** 列の設定の数式の欄で打っているあいだ、表の列を押したら列名を入れる */
  const setColumnPicker = useCallback((picker: ((col: number) => boolean) | null) => {
    if (grid.current) grid.current.columnPicker = picker;
  }, []);

  const tables = workbook.tables;
  const activeTable = tables.find((t) => t.id === activeId) ?? null;
  /** 今のテーブルの値を変えられない理由（行と列を入れ替えた表示・読み取り専用のテーブル）。変えられるなら null */
  const lockMessage = transposed ? TRANSPOSED_MESSAGE : activeTable?.readOnly ? readOnlyMessage(activeTable.name) : null;
  const lockRef = useRef(lockMessage);
  lockRef.current = lockMessage;

  /**
   * ブックのすべてが空なら保存しない（保存のボタンも使えなくしてある。⌘S のときに理由を出す）。
   * エンジンの返事を受け取った時点で入れ直す（入力の確定のすぐあとの ⌘S で、描き直す前の古い値を見ないように）
   */
  const blankRef = useRef(workbook.blank);
  blankRef.current = workbook.blank;

  /** 操作の結果のワークブックを画面に反映する */
  const apply = useCallback((next: WorkbookInfo, activate?: string) => {
    blankRef.current = next.blank;
    setWorkbook(next);
    setActiveId((current) => {
      const wanted = activate ?? current;
      return next.tables.some((t) => t.id === wanted) ? wanted : (next.tables[0]?.id ?? null);
    });
  }, []);

  useEffect(() => {
    const client = new EngineClient();
    let active = true;
    setEngine(client);
    const off = client.onEvent((event) => {
      if (event.type === "saveStatus") setSave(event.status);
    });
    (async () => {
      await client.request({ type: "ping" });
      // エンジンのエラーなどの文言も、画面と同じ言語にする
      if (locale !== "ja") await client.request({ type: "setLocale", locale });
      const opened = await client.request({ type: "open" });
      if (!active) return;
      apply(opened.workbook, opened.activeTableId ?? undefined);
      setBook(opened.book);
      setStatus({ kind: "ready" });
      // 起動したら、すぐ1つ目のセルに打てるようにする（ほかを押していなければ）
      requestAnimationFrame(() => {
        const idle = document.activeElement === document.body || document.activeElement === null;
        if (idle && !document.querySelector("[role=dialog]")) grid.current?.focus();
      });
    })().catch((e: unknown) => {
      if (active) setStatus({ kind: "failed", message: message(e) });
    });
    return () => {
      active = false;
      off();
      client.terminate();
    };
  }, [apply]);

  const fail = useCallback((e: unknown) => setError(message(e)), []);

  // ---- 元に戻す／やり直し ----

  const undo = useCallback(async () => {
    if (!engine) return;
    if (switching.current) return setError(SWITCHING_MESSAGE);
    try {
      const r = await engine.request({ type: "undo" });
      apply(r.workbook);
      setNotice(r.label ? `元に戻しました：${r.label}` : null);
    } catch (e) {
      fail(e);
    }
  }, [engine, apply, fail]);

  const redo = useCallback(async () => {
    if (!engine) return;
    if (switching.current) return setError(SWITCHING_MESSAGE);
    try {
      const r = await engine.request({ type: "redo" });
      apply(r.workbook);
      setNotice(r.label ? `やり直しました：${r.label}` : null);
    } catch (e) {
      fail(e);
    }
  }, [engine, apply, fail]);

  // ---- 保存（自動では保存しない） ----

  /** 10万字を超えるセルがあるとき、切り詰めて開く（貼り付ける）か聞く。message はどの列の何件か */
  const askTruncate = useCallback(
    (title: string, message: string, confirmLabel: string) =>
      new Promise<boolean>((resolve) =>
        setConfirm({
          title,
          message: (
            <>
              <p>{message}。</p>
              <p>超えた分は切り捨てて、{MAX_TEXT_LENGTH.toLocaleString("ja-JP")}字にします。切り捨てたくないときは、元のファイルで長い値を分けてから開き直してください。</p>
            </>
          ),
          confirmLabel,
          onConfirm: () => resolve(true),
          onCancel: () => resolve(false),
        }),
      ),
    [],
  );


  /** はい・いいえを聞く */
  const askConfirm = useCallback(
    (request: { title: string; message: ReactNode; confirmLabel: string; danger?: boolean }) =>
      new Promise<boolean>((resolve) => setConfirm({ ...request, onConfirm: () => resolve(true), onCancel: () => resolve(false) })),
    [],
  );

  const bookRef = useRef(book);
  bookRef.current = book;

  /**
   * 手元のファイルに保存する。isNew は「名前を付けて保存」で選んだばかりのファイル（確かめずに書く）。
   * 開いたファイルに初めて上書きするとき（Excel・CSV・TSV）と、開いたあとにほかで書き換えられていたときは、先に確かめる
   */
  const writeBook = useCallback(
    async (target: FileTarget & { handle: FileSystemFileHandle; format: FileFormat }, isNew: boolean): Promise<boolean> => {
      if (!engine) return false;
      const { handle, format } = target;
      if (!isNew && !target.overwriteChecked && format !== "ishk") {
        // 元のフォントが BIZ UDゴシックでなければ、変えることと、その理由を書く
        const otherFont = format === "xlsx" && target.font !== null && !isRecommendedFont(target.font) ? target.font : null;
        const ok = await askConfirm({
          title: `「${target.name}」に上書き保存`,
          message:
            format === "xlsx" ? (
              <>
                <p>上書きすると、このファイルは INOSHIKA が書き出す形になります。値は残りますが、数式・セルの色や罫線・グラフ・コメント・本文以外のフォントなど、INOSHIKA が読まなかったものは消えます。</p>
                {otherFont && (
                  <p>
                    本文のフォントは、元の「{otherFont}」から {recommendedFontName()} に変えます。{recommendedFontName()} は等幅なので、英字と数字の混ざったコードでも桁がずれません（入っていないパソコンでは、Excel がほかのフォントで表示します）。
                  </p>
                )}
              </>
            ) : (
              <p>
                {FORMAT_LABELS[format]} には値だけを書きます。列の型や選択肢の色などの INOSHIKA の設定はファイルに残りません。文字コードは UTF-8（BOM 付き）になります。設定も残したいときは、「名前を付けて保存」で INOSHIKA 形式（.ishk）を選んでください。
              </p>
            ),
          confirmLabel: "上書き保存",
        });
        if (!ok) return false;
      }
      if (!isNew && target.lastModified !== null) {
        const now = await lastModifiedOf(handle);
        if (now !== null && now !== target.lastModified) {
          const ok = await askConfirm({
            title: `「${target.name}」に上書き保存`,
            message: <p>このファイルは、開いたあと（前に保存したあと）に、ほかのアプリなどで書き換えられています。上書きすると、その変更は消えます。</p>,
            confirmLabel: "上書き保存",
            danger: true,
          });
          if (!ok) return false;
        }
      }
      // 保存は裏で行う：表の真ん中には何も出さず、上の帯に「保存中… 45%」と出す（上書き保存も名前を付けて保存も）
      const busyView = headerProgress("保存中…");
      setSavingInBackground(true);
      const run = (async () => {
        try {
          // 保存する中身は、ここで頼んだ時点のもの（このあとの入力は次の保存に入る）
          const r = await engine.request({ type: "fileContent", format }, busyView.progress);
          if (!r.ok) {
            setError(r.message);
            return false;
          }
          const lastModified = await writeToFile(handle, r.file);
          const done = await engine.request({ type: "fileSaved", revision: r.revision, name: baseName(handle.name) });
          setBook(done.book);
          const next = { handle, name: handle.name, format, lastModified, overwriteChecked: true, font: format === "xlsx" ? recommendedFontName() : target.font };
          // 続けて保存するときに、書き換えられたと見誤らないよう、すぐ覚え直す（画面を描き直すのを待たない）
          fileTargetRef.current = next;
          setFileTarget(next);
          setNotice(`「${handle.name}」に保存しました${renamedNotice(r.renamed)}`);
          return true;
        } catch (e) {
          if (e instanceof FileWriteError) setError(e.message);
          else fail(e);
          return false;
        } finally {
          busyView.done();
        }
      })();
      savingRef.current = run;
      try {
        return await run;
      } finally {
        savingRef.current = null;
        setSavingInBackground(false);
      }
    },
    [engine, askConfirm, fail, headerProgress],
  );

  /** 保存する場所・名前・形式を選んで、手元のファイルに保存する。初めは開いたときの形式（.xls なら .xlsx、新しいブックなら .ishk）を出す */
  const saveAsFile = useCallback(async (): Promise<boolean> => {
    const current = fileTargetRef.current?.format ?? null;
    const preferred: FileFormat = current === null ? "ishk" : current === "xls" ? "xlsx" : current;
    let handle: FileSystemFileHandle | null;
    try {
      handle = await pickFileToSave(`${bookRef.current.name}.${preferred}`, preferred);
    } catch (e) {
      fail(e);
      return false;
    }
    if (!handle) return false;
    const format = formatOfName(handle.name);
    if (format === null || format === "xls") {
      setError(`「${handle.name}」には保存できません。ファイル名の最後を .ishk・.xlsx・.csv・.tsv のどれかにしてください`);
      return false;
    }
    return writeBook({ handle, name: handle.name, format, lastModified: null, overwriteChecked: true, font: fileTargetRef.current?.font ?? null }, true);
  }, [writeBook, fail]);

  /**
   * 手元のファイルに保存できないブラウザ（Safari・Firefox）の保存：INOSHIKA 形式（.ishk）のファイルをダウンロードする。
   * ダウンロードできたかはページからは分からないので、作って渡せたら保存済みにする
   */
  const downloadBook = useCallback(async (): Promise<boolean> => {
    if (!engine) return false;
    const busyView = headerProgress("保存中…");
    try {
      const r = await engine.request({ type: "fileContent", format: "ishk" }, busyView.progress);
      if (!r.ok) {
        setError(r.message);
        return false;
      }
      const fileName = r.fileName;
      download(r.file, fileName);
      const done = await engine.request({ type: "fileSaved", revision: r.revision, name: bookRef.current.name });
      setBook(done.book);
      setDownloaded(true);
      setNotice(`「${fileName}」をダウンロードしました${renamedNotice(r.renamed)}`);
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      busyView.done();
    }
  }, [engine, fail, headerProgress]);

  /** 保存する。手元のファイルに保存できるなら、開いたファイルに上書きする（新しいブックなら保存先を聞く）。保存できたら true */
  const saveNow = useCallback(async (): Promise<boolean> => {
    if (!engine) return false;
    // 裏で保存しているあいだに頼まれたら、終わってから1回だけ続けて保存する（何回押しても1回）
    if (savingRef.current) {
      queuedSaveRef.current ??= savingRef.current.then(() => {
        queuedSaveRef.current = null;
        return saveNowRef.current();
      });
      return queuedSaveRef.current;
    }
    // 入力中のセルは先に確定する。型に合わなければ保存しない
    if (grid.current && !(await grid.current.commitEdit())) {
      setError("入力中のセルの値が型に合わないため、保存していません。値を直すか、Esc で入力を取り消してから保存してください");
      return false;
    }
    if (blankRef.current) {
      setNotice(`保存：${NOTHING_TO_SAVE}`);
      return false;
    }
    if (!FILE_SAVE) return downloadBook();
    const target = fileTargetRef.current;
    // 開いたファイルに上書きする（.xls には書けないので、保存先を選んでもらう）
    if (target?.handle && target.format !== null && target.format !== "xls") return writeBook({ ...target, handle: target.handle, format: target.format }, false);
    return saveAsFile();
  }, [engine, writeBook, saveAsFile, downloadBook]);
  const saveNowRef = useRef(saveNow);
  saveNowRef.current = saveNow;

  /** 「名前を付けて保存」。場所・名前・形式を選んで保存する。手元のファイルに保存できないブラウザでは、ダウンロードの形式を選ぶ */
  const saveAsNew = useCallback(async (): Promise<boolean> => {
    if (!engine) return false;
    if (!FILE_SAVE) {
      setRibbonTab("file");
      setDownloadOpen(true);
      return false;
    }
    if (grid.current && !(await grid.current.commitEdit())) {
      setError("入力中のセルの値が型に合わないため、保存していません。値を直すか、Esc で入力を取り消してから保存してください");
      return false;
    }
    if (blankRef.current) {
      setNotice(`名前を付けて保存：${NOTHING_TO_SAVE}`);
      return false;
    }
    return saveAsFile();
  }, [engine, saveAsFile]);

  // テーマ
  useLayoutEffect(() => {
    applyColorSchemeToPage(colorScheme);
    grid.current?.redraw();
  }, [colorScheme]);
  /** テーマのスイッチ：ライトとダークを切り替える */
  // ---- 画面の言葉 ----

  /** 今の言語（変えると画面を描き直す。文言そのものは src/shared/i18n の msg が持つ） */
  const [uiLocale, setUiLocale] = useState<Locale>(locale);
  const changeLocale = async (next: Locale) => {
    if (next === uiLocale) return;
    try {
      await setLocale(next);
      await engine?.request({ type: "setLocale", locale: next });
    } catch (e) {
      fail(e);
      return;
    }
    saveLocale(next);
    applyLocaleToPage(next);
    setUiLocale(next);
  };

  const toggleColorScheme = () => {
    const next: ColorScheme = colorScheme === "dark" ? "light" : "dark";
    setColorScheme(next);
    saveColorScheme(next);
  };

  // ⌘S / Ctrl+S で保存（ブラウザの「ページを保存」は出さない）。セルの入力中でも使える
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "s") return;
      e.preventDefault();
      // ダイアログ（名前の入力など）が出ているあいだは保存しない
      if (document.querySelector("[role=dialog]")) return;
      void saveNow();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [saveNow]);

  const hasUnsaved = save === "unsaved";
  const hasUnsavedRef = useRef(hasUnsaved);
  hasUnsavedRef.current = hasUnsaved;
  /** 「保存しない」を選んで画面を読み込み直すときは、ブラウザの確認を出さない */
  const leaving = useRef(false);

  /**
   * 保存していない変更があれば「保存する／保存しない／キャンセル」を聞く。
   * 続けてよければ true（保存できなかったときやキャンセルなら false）
   */
  const confirmDiscard = useCallback(async (): Promise<boolean> => {
    if (!hasUnsavedRef.current) return true;
    const choice = await new Promise<UnsavedChoice>((resolve) => setUnsavedAsk({ resolve }));
    if (choice === "cancel") return false;
    if (choice === "discard") return true;
    return saveNow();
  }, [saveNow]);

  const answerUnsaved = (choice: UnsavedChoice) => {
    unsavedAsk?.resolve(choice);
    setUnsavedAsk(null);
  };

  // 保存していない変更があるまま（裏で保存している途中も）閉じようとしたら、ブラウザの確認を出す（文言は変えられない）
  useEffect(() => {
    if (!hasUnsaved && !savingInBackground) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (leaving.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasUnsaved, savingInBackground]);

  // ⌘R / Ctrl+R / F5 で読み込み直すときは、ブラウザの確認の代わりに保存するかを聞く
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const reload = e.key === "F5" || ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "r");
      if (!reload || !hasUnsavedRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      if (unsavedAsk) return;
      void confirmDiscard().then((ok) => {
        if (!ok) return;
        leaving.current = true;
        location.reload();
      });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [confirmDiscard, unsavedAsk]);

  // ---- ブック ----

  /** 別のブックに切り替えたあと、画面を新しいブックに合わせる */
  const showBook = useCallback(
    (next: { workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo }) => {
      // テーブルの id（t1 など）はブックをまたいで重なるので、前の表の表示を先に捨てる
      grid.current?.setTable(null);
      setStartBook(false);
      setMenu(null);
      setTableMenu(null);
      setRenamingId(null);
      setPanelOpen(false);
      setSelection(single(0, 0));
      setError(null);
      setNotice(null);
      apply(next.workbook, next.activeTableId ?? undefined);
      setBook(next.book);
      setDownloaded(false);
      setTransposed(false);
      setBookOpened((n) => n + 1);
      // ブックを開いたら、すぐ1つ目のセルに打てるようにする（ダイアログが閉じてフォーカスを戻したあとに）。
      // そのあいだに別のダイアログ（操作を探すなど）や入力欄（検索の欄など）を開いていたら、そちらの入力を奪わない
      requestAnimationFrame(() => {
        if (!document.querySelector("[role=dialog]") && !typingElsewhere()) grid.current?.focus();
      });
    },
    [apply],
  );

  /**
   * 「新規」：新しいタブで新しいブックを開く（今のブックはそのまま残す。2026-12-09 に開発者が決めた）。
   * URL を開けば、いつも新しいブックで始まるので、同じページを開くだけでよい
   */
  const newBook = useCallback(() => {
    window.open(location.origin + location.pathname + location.search, "_blank", "noopener");
  }, []);

  useEffect(() => {
    if (book.name) document.title = `${book.name} - INOSHIKA`;
  }, [book.name]);

  // ⌘O / Ctrl+O で「開く」：ファイルを選ぶ画面を出す（ブラウザの「ファイルを開く」は出さない）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "o") return;
      e.preventDefault();
      if (document.querySelector("[role=dialog]") || status.kind !== "ready" || busy) return;
      chooseFileRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [status.kind, busy]);

  /** 選んだ形式でファイルを作り、ダウンロードする。CSV・TSV は開いているテーブルだけ */
  const saveToFile = useCallback(
    async (format: DownloadFormat) => {
      if (!engine) return;
      if (grid.current && !(await grid.current.commitEdit())) {
        setError("入力中のセルの値が型に合わないため、ダウンロードしていません。値を直すか、Esc で入力を取り消してからダウンロードしてください");
        return;
      }
      const tableId = activeId;
      const table = format === "csv" || format === "tsv";
      if (table && !tableId) {
        setError(`${format.toUpperCase()} にするテーブルがありません。左の一覧でテーブルを選んでください`);
        return;
      }
      // 表の真ん中には出さず、上の帯に「書き出し中… 45%」と出す（ブックのダウンロードは「保存中…」）
      const busyView = headerProgress(table || format === "xlsx" ? "書き出し中…" : "保存中…");
      try {
        const onProgress = busyView.progress;
        let renamed: RenamedName[] = [];
        let r;
        if (table && tableId) {
          r = await engine.request({ type: "exportCsv", tableId, delimiter: format === "tsv" ? "\t" : "," }, onProgress);
        } else if (format === "xlsx") {
          r = await engine.request({ type: "exportXlsx" }, onProgress);
          if (r.ok) renamed = r.renamed;
        } else {
          r = await engine.request({ type: "saveFile" }, onProgress);
        }
        if (!r.ok) {
          setError(r.message);
          return;
        }
        download(r.file, r.fileName);
        setNotice(`「${r.fileName}」をダウンロードしました${renamedNotice(renamed)}`);
      } catch (e) {
        fail(e);
      } finally {
        busyView.done();
      }
    },
    [engine, activeId, fail, headerProgress],
  );

  // 入力欄の外（ボタンなど）にフォーカスがあるときの Ctrl/⌘+Z
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      const k = e.key.toLowerCase();
      if (k === "z") {
        e.preventDefault();
        void (e.shiftKey ? redo() : undo());
      } else if (k === "y" && e.ctrlKey) {
        e.preventDefault();
        void redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  // ショートカットキー。⌘S・⌘O・⌘Z と、セルのコピー・貼り付けは、それぞれの場所で受け取る
  useEffect(() => {
    const handledElsewhere = new Set(["open", "save", "undo", "redo", "cut", "copy", "paste"]);
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (matchesShortcut(e, SHORTCUTS.commandPalette)) {
        e.preventDefault();
        e.stopPropagation();
        if (!document.querySelector("[role=dialog]")) setPaletteOpen(true);
        return;
      }
      const command = commandsRef.current.find((c) => c.shortcut && !handledElsewhere.has(c.id) && matchesShortcut(e, SHORTCUTS[c.shortcut]));
      if (!command) return;
      // ブラウザの同じキーの動き（拡大・縮小など）は止める
      e.preventDefault();
      e.stopPropagation();
      // ダイアログや、名前などの入力欄（セルの入力は除く）を使っているあいだは行わない
      if (document.querySelector("[role=dialog]")) return;
      const target = e.target as HTMLElement | null;
      // 検索の欄の中では、検索・置換のショートカット（置換の段の開け閉めなど）だけを行う
      if (target?.closest(".find-bar")) {
        if (command.group !== "検索") return;
      } else if (target?.closest(".text-panel")) {
        // 全文のパネルの中では、パネルを閉じるショートカットだけを行う
        if (command.id !== "textPanel") return;
      } else if (target?.closest("input, select, textarea:not(.cell-editor), [contenteditable]")) return;
      if (command.disabledReason) {
        setNotice(`${command.label}：${command.disabledReason}`);
        return;
      }
      void (async () => {
        // 今日の日付・今の日時は、入力中なら確定せずに文字を差し込む
        const inserts = command.id === "insertToday" || command.id === "insertNow";
        // 入力中のセルは先に確定する（型に合わなければ入力欄に理由が出て、操作はしない）
        if (grid.current && !(inserts && grid.current.isEditing) && !(await grid.current.commitEdit())) return;
        await commandsRef.current.find((c) => c.id === command.id)?.run();
      })();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // ---- ファイルから開く ----

  /**
   * ファイルを新しいブックとして開く（「開く」と、ドラッグ＆ドロップ）。
   * CSV・TSV の型は値から推測し、確かめる画面は出さない（違っていれば「列の設定」で直してもらう）
   */
  const openFromFile = async (file: File, handle: FileSystemFileHandle | null = null) => {
    if (!engine || busy) return;
    if (savingRef.current) {
      setError(SAVING_MESSAGE);
      return;
    }
    const excel = isExcelFile(file);
    const csv = !excel && isCsvFile(file);
    if (!csv && !excel && !isIshkFile(file)) {
      setError(
        /\.xlsb$/i.test(file.name)
          ? `「${file.name}」は開けません。バイナリ形式（.xlsb）のブックは読めないので、Excel で .xlsx 形式で保存し直してから開いてください`
          : `「${file.name}」は開けません。INOSHIKA のファイル（.ishk）、Excel のファイル（.xlsx・.xls）、CSV ファイル（.csv）・TSV ファイル（.tsv）のどれかを選んでください`,
      );
      return;
    }
    if (grid.current && !(await grid.current.commitEdit())) {
      setError("入力中のセルの値が型に合いません。値を直すか、Esc で入力を取り消してから開いてください");
      return;
    }
    switching.current = true;
    if (!(await confirmDiscard())) {
      switching.current = false;
      return;
    }
    const startedAt = performance.now();
    const label = `「${file.name}」を開いています…`;
    setBusy({ label, loaded: 0, total: 0 });
    try {
      const onProgress = (loaded: number, total: number) => setBusy({ label, loaded, total });
      const request = { file, fileName: file.name };
      const kind = csv ? "openCsv" : excel ? "openExcel" : null;
      let r = kind
        ? await engine.request({ type: kind, ...request }, onProgress)
        : { notice: null, ...(await engine.request({ type: "openFile", ...request }, onProgress)) };
      // 10万字を超えるセルがあれば、切り詰めて開くか聞いてから開き直す（黙って削らない）
      if (kind && !r.ok && "needTruncate" in r && r.needTruncate) {
        setBusy(null);
        if (!(await askTruncate(`「${file.name}」を開く`, r.message, "切り詰めて開く"))) return;
        setBusy({ label, loaded: 0, total: 0 });
        r = await engine.request({ type: kind, ...request, truncateLongText: true }, onProgress);
      }
      if (!r.ok) {
        setError(r.message);
        return;
      }
      showBook(r);
      // 手元のファイルに保存できるなら、開いたファイルを保存先として覚える（選ぶ画面を使わずに開いたときは、初めの保存で場所を選ぶ）
      setFileTarget(FILE_SAVE ? { handle, name: file.name, format: formatOfName(file.name), lastModified: handle ? file.lastModified : null, overwriteChecked: false, font: "font" in r && typeof r.font === "string" ? r.font : null } : null);
      if (kind && r.activeTableId) {
        // 読み込みを始めてから、表が描けるまでを測る
        timing.current = { tableId: r.activeTableId, startedAt };
        setLoadSeconds(null);
      }
      setNotice(r.notice ?? `「${file.name}」を開きました`);
      grid.current?.focus();
    } catch (e) {
      fail(e);
    } finally {
      switching.current = false;
      setBusy(null);
    }
  };

  /** 「開く」。手元のファイルに保存できるなら、選ぶ画面からファイルの場所ごと受け取る（あとで上書きできるように） */
  const chooseFile = () => {
    if (savingRef.current) {
      setError(SAVING_MESSAGE);
      return;
    }
    if (!FILE_SAVE) {
      openFileInput.current?.click();
      return;
    }
    void (async () => {
      const picked = await pickFileToOpen();
      if (picked) await openFromFile(picked.file, picked.handle);
    })().catch(fail);
  };
  chooseFileRef.current = chooseFile;

  // ---- グリッドからの操作 ----

  const gridActions = useMemo<GridActions>(() => {
    const need = () => {
      if (!engine) throw new Error("計算エンジンがまだ起動していません");
      return engine;
    };
    /** ブックの切り替え中なら、表を変える操作を断って理由を出す */
    const blocked = () => {
      if (switching.current) setError(SWITCHING_MESSAGE);
      return switching.current;
    };
    return {
      fetchRows: async (tableId, start, count) => {
        const { columns, repeats, rowNumbers, errors } = await need().request({ type: "getRows", tableId, start, count });
        return { columns, ...(repeats && { repeats }), ...(rowNumbers && { rowNumbers }), ...(errors && { errors }) };
      },
      getEditText: async (tableId, row, columnId) =>
        (await need().request({ type: "getEditText", tableId, row, columnId })).text,
      setCell: async (tableId, row, columnId, input, addChoice) => {
        if (switching.current) return { ok: false, message: SWITCHING_MESSAGE };
        const r = await need().request({ type: "setCell", tableId, row, columnId, input, addChoice });
        if (!r.ok) return r;
        apply(r.workbook);
        if (r.typeNotice) setNotice(r.typeNotice);
        return { ok: true, display: r.display, table: r.workbook.tables.find((t) => t.id === tableId) ?? null };
      },
      clearCells: (tableId, range) => {
        if (blocked()) return;
        need()
          .request({ type: "clearCells", tableId, range })
          .then((r) => apply(r.workbook), fail);
      },
      copyCells: (tableId, range, cut, transposed) => {
        const cells = (range.rowEnd - range.rowStart) * (range.colEnd - range.colStart);
        // 行と列を入れ替えた表示では、見えているとおりの並びでコピーする
        const text = need()
          .request({ type: "copyCells", tableId, range })
          .then((r) => (transposed ? transposeTsv(r.text) : r.text));
        writeClipboard(text)
          .then(async () => {
            if (cut && blocked()) return;
            if (cut) apply((await need().request({ type: "clearCells", tableId, range })).workbook);
            setNotice(`${nf.format(cells)}セルを${cut ? "切り取りました" : "コピーしました"}`);
          })
          .catch((e: unknown) => setError(`クリップボードに書き込めませんでした。${message(e)}`));
      },
      pasteCells: (tableId, row, col, values) => {
        if (blocked()) return;
        need()
          .request({ type: "pasteCells", tableId, row, col, values })
          .then((r) => {
            apply(r.workbook);
            const notes: string[] = [];
            if (r.rowsAdded > 0) notes.push(`${nf.format(r.rowsAdded)}行を追加しました`);
            if (r.columnsAdded > 0) notes.push(`${nf.format(r.columnsAdded)}列を追加しました`);
            if (r.typeNotice) notes.push(r.typeNotice);
            const errors: string[] = [];
            if (r.rejected > 0) errors.push(`${nf.format(r.rejected)}セルは型に合わないため貼り付けませんでした（${r.firstError ?? ""}）`);
            if (r.tooLong > 0) errors.push(tooLongMessage(r.tooLong, r.firstTooLong, "貼り付け"));
            if (errors.length > 0) setError(errors.join("。"));
            setNotice(`${nf.format(r.applied)}セルを貼り付けました${notes.length ? `。${notes.join("。")}` : ""}`);
          }, fail);
      },
      resizeColumn: (tableId, columnId, width) => {
        if (blocked()) return;
        need()
          .request({ type: "updateColumn", tableId, columnId, changes: { width } })
          .then((r) => (r.ok ? apply(r.workbook) : setError(r.message)), fail);
      },
      undo: () => void undo(),
      redo: () => void redo(),
      selectionChanged: (s) => setSelection(s),
      headerClicked: () => {
        headerPicked.current = true;
        requestAnimationFrame(() => (headerPicked.current = false));
        // 読み取り専用のテーブルでは列の設定（値を変えるパネル）を開かない
        if (!lockRef.current) setPanelOpen(true);
      },
      headerDoubleClicked: (col) => startColumnRename.current(col),
      sortClicked: (col) => sortClicked.current(col),
      hideRepeatsClicked: (col) => hideRepeatsClicked.current(col),
      filterClicked: (col) => filterClicked.current(col),
      typeIconClicked: (col) => typeIconClicked.current(col),
      summaryClicked: (col) => summaryClicked.current(col),
      formulaConstants: () => constantsRef.current,
      moveColumns: (_tableId, start, count, to) => columnsDropped.current(start, count, to),
      contextMenu: (kind, x, y) => setMenu({ kind, x, y }),
      zoomChanged: (z) => setZoom(z),
      readOnlyBlocked: () => setNotice(lockRef.current ?? TRANSPOSED_MESSAGE),
      formulaBlocked: (name) => setNotice(formulaCellMessage(name)),
      fillDown: (tableId, range) => void fillDown.current(tableId, range),
      appendRow: (tableId, at) => void appendRow.current(tableId, at),
      editInTextPanel: (draft) => {
        setSidePanel("text");
        if (draft) setTextDraft((d) => ({ ...draft, n: (d?.n ?? 0) + 1 }));
        else setTextPanelFocus((n) => n + 1);
      },
    };
  }, [engine, apply, fail, undo, redo, setPanelOpen]);

  // ---- 表の操作（ツールバー・列の設定） ----

  // 全文のパネル
  const loadCellText = useCallback(
    async (tableId: string, row: number, columnId: string) =>
      engine ? (await engine.request({ type: "getEditText", tableId, row, columnId })).text : "",
    [engine],
  );
  const saveCellText = useCallback(
    async (target: { tableId: string; row: number; columnId: string | null }, text: string) =>
      grid.current
        ? grid.current.setCellText(target.tableId, target.row, target.columnId, text)
        : { ok: false as const, message: "表がまだ用意できていません" },
    [],
  );

  const range: CellRange | null = activeTable
    ? {
        rowStart: Math.min(selection.anchor.row, selection.focus.row),
        rowEnd: Math.max(selection.anchor.row, selection.focus.row) + 1,
        colStart: Math.min(selection.anchor.col, selection.focus.col),
        colEnd: Math.max(selection.anchor.col, selection.focus.col) + 1,
      }
    : null;
  // 右端の空の列を選んでいるときは columns.length（列の設定にはその旨を出す）
  const activeCol = activeTable ? Math.min(selection.anchor.col, activeTable.columns.length) : 0;
  /** 選んだ範囲のうち、値の入る行・列（一番下の空の行と右端の空の列を除く） */
  const dataRange: CellRange | null =
    activeTable && range
      ? {
          rowStart: Math.min(range.rowStart, activeTable.rowCount),
          rowEnd: Math.min(range.rowEnd, activeTable.rowCount),
          colStart: Math.min(range.colStart, activeTable.columns.length),
          colEnd: Math.min(range.colEnd, activeTable.columns.length),
        }
      : null;
  const selectedRows = dataRange ? dataRange.rowEnd - dataRange.rowStart : 0;
  const selectedCols = dataRange ? dataRange.colEnd - dataRange.colStart : 0;
  /**
   * 選んだ範囲のうち、消せる行・列があるか。値の入っている最後の行（列）より下（右）の空の行・列は、
   * 表の下の空の行（右端の空の列）と同じに見え、消しても何も変わらないので消せない
   */
  const canDeleteRows = !!activeTable && !!dataRange && selectedRows > 0 && dataRange.rowStart < activeTable.dataRows;
  const canDeleteColumns = !!activeTable && !!dataRange && selectedCols > 0 && dataRange.colStart < activeTable.dataColumns;

  const tableOp = async <T extends { workbook: WorkbookInfo }>(request: Promise<T>): Promise<T | null> => {
    try {
      const r = await request;
      apply(r.workbook);
      return r;
    } catch (e) {
      fail(e);
      return null;
    } finally {
      grid.current?.focus();
    }
  };

  /** 選んだ範囲の上（above）か下に1行だけ足し、足した行を選ぶ（何行選んでいても1行） */
  const insertRows = async (above: boolean) => {
    if (!engine || !activeTable || !range || !dataRange || switching.current) return;
    const at = above ? dataRange.rowStart : Math.min(range.rowEnd, activeTable.rowCount);
    const r = await tableOp(engine.request({ type: "addRows", tableId: activeTable.id, at }));
    // 新しい表の情報がグリッドに届いてから選ぶ
    const col = selection.anchor.col;
    if (r) setTimeout(() => grid.current?.select({ anchor: { row: at, col }, focus: { row: at, col } }));
  };

  const deleteRows = () => {
    if (!engine || !activeTable || !dataRange || !canDeleteRows || switching.current) return;
    void tableOp(engine.request({ type: "deleteRows", tableId: activeTable.id, start: dataRange.rowStart, end: dataRange.rowEnd }));
  };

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
    setNotice(`${sortLabel(named)}ました`);
    const col = table.columns.findIndex((c) => c.id === keys[0]!.columnId);
    // 新しい表の情報がグリッドに届いてから選ぶ
    if (col >= 0) setTimeout(() => grid.current?.selectColumns(col));
  };

  /** 複数の列で並べ替える窓を開く。並べ替えてあればその指定、なければ今の列（右端の空の列なら1列目）の昇順を入れておく */
  const openSortDialog = () => {
    if (!activeTable || activeTable.columns.length === 0) return;
    setSortDialog(true);
  };
  const sortDialogInitial = (): SortKey[] => {
    const table = activeTable!;
    if (table.sorted?.length) return table.sorted;
    const meta = table.columns[activeCol] ?? table.columns[0]!;
    return [{ columnId: meta.id, direction: "asc" }];
  };

  /** 値を変えられないテーブルなら、理由を出して true */
  const lockedNotice = (): boolean => {
    if (lockMessage) setNotice(lockMessage);
    return lockMessage !== null;
  };

  sortClicked.current = (col: number) => {
    const meta = activeTable?.columns[col];
    if (!meta || busy !== null || lockedNotice()) return;
    void sortRows(nextSortDirection(activeTable!.sorted, meta.id), col);
  };

  /** 選んだ範囲の左（left）か右に1列だけ足し、足した列を選ぶ（何列選んでいても1列）。型は最初に入力した値で決まる */
  const insertColumns = async (left: boolean, openPanel: boolean | "formula" = false) => {
    if (!engine || !activeTable || !range || !dataRange || switching.current) return;
    const at = left ? dataRange.colStart : Math.min(range.colEnd, activeTable.columns.length);
    const r = await tableOp(engine.request({ type: "addColumns", tableId: activeTable.id, at }));
    if (!r) return;
    if (openPanel) setPanelOpen(true);
    const row = selection.anchor.row;
    setTimeout(() => {
      grid.current?.select({ anchor: { row, col: at }, focus: { row, col: at } });
      // 計算列を追加：足した列の数式の欄へ（選び直しが画面に届いてから）
      if (openPanel === "formula") setTimeout(() => setFormulaRequest((n) => n + 1));
    });
  };

  /** col 列目の数式を、列の設定で書く（計算列でなければ、確定したときに計算列になる） */
  const openFormulaEditor = (col: number) => {
    setPanelOpen(true);
    if (col !== activeCol) {
      const row = selection.anchor.row;
      grid.current?.select({ anchor: { row, col }, focus: { row, col } });
    }
    setTimeout(() => setFormulaRequest((n) => n + 1));
  };

  /**
   * start 列目から count 列を、ほかの列のあいだの to 番目へ移し、移した列を選ぶ（to は移す列を除いて数える）。
   * 固定する列の数は変えない
   */
  const moveColumns = async (start: number, count: number, to: number) => {
    if (!engine || !activeTable || switching.current) return;
    const r = await tableOp(engine.request({ type: "moveColumns", tableId: activeTable.id, start, count, to }));
    if (!r) return;
    setTimeout(() => {
      grid.current?.selectColumns(to, to + count);
      grid.current?.revealColumn(to > start ? to + count - 1 : to);
    });
  };

  columnsDropped.current = (start, count, to) => {
    if (busy !== null || lockedNotice()) return;
    void moveColumns(start, count, to);
  };

  /** 選んだ列を1列ずつ左（-1）か右（1）へ移す */
  const moveSelectedColumns = (direction: -1 | 1) => {
    if (!activeTable || !dataRange) return;
    void moveColumns(dataRange.colStart, dataRange.colEnd - dataRange.colStart, dataRange.colStart + direction);
  };
  const columnCount = activeTable?.columns.length ?? 0;
  const moveLeftReason =
    selectedCols === 0 ? "移す列を選んでください（右端の空の列は移せません）" : dataRange!.colStart === 0 ? "左端の列です" : null;
  const moveRightReason =
    selectedCols === 0 ? "移す列を選んでください（右端の空の列は移せません）" : dataRange!.colEnd >= columnCount ? "右端の列です" : null;

  const deleteColumns = (columnIds: string[]) => {
    if (!engine || !activeTable || columnIds.length === 0) return;
    const tableId = activeTable.id;
    void engine
      .request({ type: "deleteColumns", tableId, columnIds })
      .then((r) => (r.ok ? apply(r.workbook) : setError(r.message)), fail)
      .finally(() => grid.current?.focus());
  };

  const selectedColumnIds = () =>
    activeTable && dataRange ? activeTable.columns.slice(dataRange.colStart, dataRange.colEnd).map((c) => c.id) : [];

  /**
   * 今日の日付（kind = "date"）か今の日時を入れる。入力中ならカーソルの位置に文字を差し込み、
   * そうでなければ選んだセルすべてに入れて確定する（型の合わない列があれば理由を出して入れない）
   */
  const insertNow = async (kind: "date" | "datetime") => {
    if (!engine || !activeTable || !range || !dataRange || switching.current) return;
    const d = new Date();
    const p2 = (n: number) => String(n).padStart(2, "0");
    const date = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
    const now = { date, datetime: `${date} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}` };
    if (grid.current?.isEditing) {
      grid.current.insertText(kind === "date" ? now.date : now.datetime);
      return;
    }
    // 1つのセルだけなら、一番下の空の行や右端の空の列でもそこへ入れる。範囲なら値の入る行・列だけ
    const single = range.rowEnd - range.rowStart === 1 && range.colEnd - range.colStart === 1;
    const target = single || selectedRows === 0 || selectedCols === 0 ? { ...range, rowEnd: range.rowStart + 1, colEnd: range.colStart + 1 } : dataRange;
    const r = await tableOp(engine.request({ type: "insertNow", tableId: activeTable.id, range: target, kind, now }));
    if (!r) return;
    const what = kind === "date" ? `今日の日付（${now.date}）` : `今の日時（${now.datetime}）`;
    setNotice(`${what}を入れました${r.typeNotice ? `。${r.typeNotice}` : ""}`);
  };

  /**
   * 表の終わり（行番号 at）に空の行を1行足す（最後の行で Enter を押したとき）。足した行は元に戻すで消せる。
   * 選ぶのは GridView が先にしているので、足せなかったときだけ選び直す。続けて押したときも、頼んだ順に足す
   */
  appendRow.current = async (tableId: string, at: number) => {
    const col = selection.anchor.col;
    const back = () => void setTimeout(() => grid.current?.select(single(Math.max(0, (activeTable?.rowCount ?? 1) - 1), col)));
    if (!engine || !activeTable || activeTable.id !== tableId || switching.current || lockedNotice()) {
      back();
      return;
    }
    const r = await tableOp(engine.request({ type: "addRows", tableId, at }));
    if (!r) back();
  };

  fillDown.current = async (tableId: string, range: CellRange) => {
    if (!engine || switching.current) {
      if (switching.current) setError(SWITCHING_MESSAGE);
      return;
    }
    try {
      let r = await engine.request({ type: "fillDown", tableId, range });
      if (!r.ok && "needOverwrite" in r) {
        const ok = await askConfirm({
          title: "最後の行まで続きを入れる",
          message: <p>下の行に入っている {nf.format(r.needOverwrite)}件の値を上書きします。「元に戻す」で戻せます。</p>,
          confirmLabel: "上書きして入れる",
          danger: true,
        });
        if (!ok) return;
        r = await engine.request({ type: "fillDown", tableId, range, overwrite: true });
      }
      if (!r.ok) {
        if ("message" in r) setError(r.message);
        return;
      }
      apply(r.workbook);
      setNotice(`${nf.format(r.filled)}行に続きを入れました`);
    } catch (e) {
      fail(e);
    } finally {
      grid.current?.focus();
    }
  };

  /** 選んだ範囲の Web のアドレスの %xx（日本語などの部分だけ）を読める形に戻す */
  const decodeUrls = async () => {
    if (!engine || !activeTable || !dataRange || switching.current) return;
    const r = await tableOp(engine.request({ type: "decodeUrls", tableId: activeTable.id, range: dataRange }));
    if (!r) return;
    if (r.failed > 0) {
      setError(`${nf.format(r.failed)}セルは UTF-8 として読めないため、デコードしませんでした（${r.firstFailed ?? ""}。Shift_JIS などで作られたアドレスかもしれません）`);
    }
    if (r.decoded > 0) setNotice(`${nf.format(r.decoded)}セルをデコードしました`);
    else if (r.failed === 0) setNotice("デコードできる URL はありません（日本語などが %E7%8C%AA のような形になった http・https のアドレスをデコードします）");
  };

  const pasteFromClipboard = () => {
    navigator.clipboard
      .readText()
      .then((text) => grid.current?.pasteText(text))
      .catch(() => setError(`クリップボードを読めませんでした。${MOD}V で貼り付けてください`))
      .finally(() => grid.current?.focus());
  };

  /** 右クリックのメニュー。値を変えられないテーブルでは、見る・選ぶ・見た目を変える項目のほかは選べなくする */
  const menuItems = (kind: ContextMenuKind): MenuItem[] => {
    const items = allMenuItems(kind);
    if (!lockMessage) return items;
    const allowed = /^(コピー|この値で絞り込む|絞り込み…|絞り込みをやめる|上と同じ値を隠す)/;
    return items.map((item) => (item.kind === "item" && !allowed.test(item.label) ? { ...item, disabled: true } : item));
  };
  const allMenuItems = (kind: ContextMenuKind): MenuItem[] => {
    const clipboard: MenuItem[] = [
      { kind: "item", label: "切り取り", shortcut: `${MOD}X`, onSelect: () => grid.current?.copySelection(true) },
      { kind: "item", label: "コピー", shortcut: `${MOD}C`, onSelect: () => grid.current?.copySelection(false) },
      { kind: "item", label: "貼り付け", shortcut: `${MOD}V`, onSelect: pasteFromClipboard },
      { kind: "separator" },
    ];
    const rowItems: MenuItem[] = [
      { kind: "item", label: "上に行を挿入", onSelect: () => void insertRows(true) },
      { kind: "item", label: "下に行を挿入", onSelect: () => void insertRows(false) },
    ];
    const columnItems: MenuItem[] = [
      { kind: "item", label: "左に列を挿入", onSelect: () => void insertColumns(true) },
      { kind: "item", label: "右に列を挿入", onSelect: () => void insertColumns(false) },
    ];
    const noSortColumn = activeCol >= (activeTable?.columns.length ?? 0);
    const deleteRowItem: MenuItem = {
      kind: "item",
      label: `${counted(selectedRows, "行")}を削除`,
      danger: true,
      disabled: !canDeleteRows,
      onSelect: deleteRows,
    };
    const deleteColumnItem: MenuItem = {
      kind: "item",
      label: `${counted(selectedCols, "列")}を削除`,
      danger: true,
      disabled: !canDeleteColumns,
      onSelect: () => deleteColumns(selectedColumnIds()),
    };
    const decodeItem: MenuItem = { kind: "item", label: "デコード", title: DECODE_DESCRIPTION, disabled: selectedRows === 0 || selectedCols === 0, onSelect: () => void decodeUrls() };
    const filterOffItems: MenuItem[] = activeTable?.filter
      ? [{ kind: "item", label: "絞り込みをやめる（すべて表示）", onSelect: () => void clearFilter() }]
      : [];
    switch (kind) {
      case "row":
        return [...clipboard, ...rowItems, { kind: "separator" }, deleteRowItem];
      case "column":
        return [
          ...clipboard,
          ...columnItems,
          { kind: "item", label: "列名を変更", disabled: activeCol >= (activeTable?.columns.length ?? 0), onSelect: () => startColumnRename.current(activeCol) },
          {
            kind: "item",
            label: activeTable?.columns[activeCol]?.hideRepeats ? "上と同じ値を隠すのをやめる" : "上と同じ値を隠す",
            disabled: activeCol >= (activeTable?.columns.length ?? 0),
            onSelect: () => void toggleHideRepeats(),
          },
          { kind: "item", label: "列の設定", disabled: selectedCols === 0, onSelect: () => setPanelOpen(true) },
          decodeItem,
          { kind: "separator" },
          { kind: "item", label: "列を左へ移動", shortcut: formatShortcut(SHORTCUTS.moveColumnsLeft), disabled: moveLeftReason !== null, onSelect: () => moveSelectedColumns(-1) },
          { kind: "item", label: "列を右へ移動", shortcut: formatShortcut(SHORTCUTS.moveColumnsRight), disabled: moveRightReason !== null, onSelect: () => moveSelectedColumns(1) },
          { kind: "separator" },
          { kind: "item", label: "昇順で並べ替え", shortcut: formatShortcut(SHORTCUTS.sortAscending), disabled: noSortColumn, onSelect: () => void sortRows("asc") },
          { kind: "item", label: "降順で並べ替え", shortcut: formatShortcut(SHORTCUTS.sortDescending), disabled: noSortColumn, onSelect: () => void sortRows("desc") },
          { kind: "item", label: "複数の列で並べ替え…", shortcut: formatShortcut(SHORTCUTS.sortMulti), disabled: (activeTable?.columns.length ?? 0) === 0, onSelect: () => openSortDialog() },
          { kind: "item", label: "絞り込み…", shortcut: formatShortcut(SHORTCUTS.filter), disabled: noSortColumn, onSelect: () => openFilter() },
          ...filterOffItems,
          { kind: "separator" },
          deleteColumnItem,
        ];
      case "cell":
        return [
          ...clipboard,
          { kind: "item", label: "この値で絞り込む", disabled: noSortColumn || selection.anchor.row >= (activeTable?.rowCount ?? 0), onSelect: () => void filterByCell() },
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

  /** テーブルの並びを変える。to はほかのテーブルのあいだの位置（移すテーブルを除いて数える） */
  const moveTable = async (tableId: string, to: number) => {
    if (!engine || switching.current) return;
    await tableOp(engine.request({ type: "moveTable", tableId, to }));
  };

  /**
   * 左の一覧のテーブルをつかんで上下に動かす。4px 動かすまではドラッグにしない（押しただけなら切り替え）。
   * ファイルのドロップ（HTML のドラッグ＆ドロップ）と混ざらないよう、ポインターのイベントで作る
   */
  const startTableDrag = (e: React.PointerEvent<HTMLButtonElement>, tableId: string) => {
    if (e.button !== 0 || tables.length < 2) return;
    const list = e.currentTarget.closest<HTMLElement>(".table-list");
    if (!list) return;
    const startY = e.clientY;
    const from = tables.findIndex((t) => t.id === tableId);
    let gap: number | null = null;
    /** 何番目のテーブルの上に入るか（0〜テーブルの数） */
    const gapAt = (y: number) => {
      const items = [...list.querySelectorAll<HTMLElement>(".table-item")];
      const index = items.findIndex((el) => {
        const r = el.getBoundingClientRect();
        return y < r.top + r.height / 2;
      });
      return index < 0 ? items.length : index;
    };
    const move = (ev: PointerEvent) => {
      if (gap === null && Math.abs(ev.clientY - startY) < 4) return;
      gap = gapAt(ev.clientY);
      // 元の場所の上下（動かしても並びが変わらない所）には線を出さない
      setTableDrop({ tableId, gap: gap === from || gap === from + 1 ? null : gap });
    };
    const end = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setTableDrop(null);
      if (gap === null) return;
      // ドラッグのあとの click では、テーブルを切り替えない
      suppressTableClick.current = true;
      setTimeout(() => (suppressTableClick.current = false));
      if (ev.type === "pointercancel") return;
      const to = gap > from ? gap - 1 : gap;
      if (to !== from) void moveTable(tableId, to);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  const createTable = async () => {
    if (!engine) return;
    try {
      const r = await engine.request({ type: "createTable" });
      apply(r.workbook, r.tableId);
      setPanelOpen(false);
      grid.current?.focus();
    } catch (e) {
      fail(e);
    }
  };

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

  /** 定数を足して、その定数の設定を開く（名前の欄にフォーカスする） */
  const addConstant = async () => {
    if (!engine) return;
    try {
      const r = await engine.request({ type: "addConstant" });
      apply(r.workbook);
      setConstantId(r.constantId);
      setSidePanel("constant");
      setConstantFocus((n) => n + 1);
    } catch (e) {
      fail(e);
    }
  };
  const openConstant = (id: string) => {
    // 一覧から開いたときは名前の欄に移らない（パネルを作り直すと、前に足したときの頼みが残っていて欄に移るため 0 に戻す）
    setConstantFocus(0);
    setConstantId(id);
    setSidePanel("constant");
  };
  const constantOps: ConstantOps | null = engine
    ? {
        update: async (id, changes) => {
          try {
            const r = await engine.request({ type: "updateConstant", constantId: id, changes });
            if (!r.ok) return r.message;
            apply(r.workbook);
            return null;
          } catch (e) {
            return message(e);
          }
        },
        remove: async (id) => {
          try {
            const r = await engine.request({ type: "deleteConstant", constantId: id });
            if (!r.ok) {
              setError(r.message);
              return;
            }
            apply(r.workbook);
            setSidePanel((s) => (s === "constant" ? null : s));
            grid.current?.focus();
          } catch (e) {
            fail(e);
          }
        },
        confirm: setConfirm,
      }
    : null;
  const openedConstant = sidePanel === "constant" ? workbook.constants.find((c) => c.id === constantId) : undefined;
  // 元に戻すなどで開いている定数がなくなったら、定数の設定を閉じる
  useEffect(() => {
    if (sidePanel === "constant" && !openedConstant) setSidePanel(null);
  }, [sidePanel, openedConstant]);

  /** 選んだ列（なければ今の列）の「上と同じ値を隠す」を切り替える。今の列に合わせて、全部オンか全部オフにする */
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

  /** 選んだ列（なければ今の列）のうち、数値の列の桁区切りを切り替える。今の列に合わせて、全部オンか全部オフにする */
  const toggleThousands = async () => {
    const meta = activeTable?.columns[activeCol];
    if (!panelOps || !meta || meta.type !== "number") return;
    const next = !meta.format.thousands;
    const ids = selectedColumnIds();
    const many = ids.includes(meta.id) && dataRange !== null;
    const targets = (many ? activeTable!.columns.filter((c) => ids.includes(c.id)) : [meta]).filter((c) => c.type === "number");
    for (const column of targets) {
      if (column.format.thousands === next) continue;
      const problem = await panelOps.update(column.id, { format: { ...column.format, thousands: next } });
      if (problem) {
        setError(problem);
        return;
      }
    }
  };

  /** テーブルのすべての列の「上と同じ値を隠す」をそろえる。すべてオンならすべてオフに、それ以外はすべてオンにする */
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
    setNotice(next ? "すべての列で、上と同じ値を隠しました" : "すべての列で、上と同じ値を見せました");
    grid.current?.focus();
  };

  hideRepeatsClicked.current = (col: number) => {
    const meta = activeTable?.columns[col];
    if (!panelOps || !meta || busy !== null) return;
    void panelOps.update(meta.id, { hideRepeats: !meta.hideRepeats }).then((problem) => {
      if (problem) setError(problem);
      else setTimeout(() => grid.current?.selectColumns(col));
    });
  };

  // ---- 集計行 ----

  /** 集計行（いつも出す）の列 col のところに、集計を選ぶメニューを出す */
  const openSummaryMenu = (col = activeCol) => {
    const meta = activeTable?.columns[col];
    if (!engine || !activeTable || !meta || busy !== null) return;
    grid.current?.revealColumn(col);
    const rect = grid.current?.summaryScreenRect(col);
    setSummaryMenu({ columnId: meta.id, x: rect?.left ?? 200, y: rect?.top ?? 200 });
    setSummaryPreview(null);
    engine
      .request({ type: "summaryPreview", tableId: activeTable.id, columnId: meta.id })
      .then((r) => setSummaryPreview({ columnId: meta.id, results: r.results }))
      .catch(() => {});
  };
  summaryClicked.current = (col: number) => openSummaryMenu(col);

  const chooseSummary = (columnId: string, kind: SummaryKind | null) => {
    if (!panelOps) return;
    void panelOps.update(columnId, { summary: kind }).then((problem) => problem && setError(problem));
  };

  /** 集計行の col 列目の集計を、列の設定の「集計の式」で書く */
  const openSummaryFormulaEditor = (columnId: string) => {
    const col = activeTable?.columns.findIndex((c) => c.id === columnId) ?? -1;
    if (col < 0) return;
    setPanelOpen(true);
    if (col !== activeCol) {
      // テキストの列を選んでも、開いた列の設定を全文のパネルに入れ替えない（見出しを押したときと同じ）
      headerPicked.current = true;
      requestAnimationFrame(() => (headerPicked.current = false));
      const row = selection.anchor.row;
      grid.current?.select({ anchor: { row, col }, focus: { row, col } });
    }
    setSummaryFormulaRequest((r) => ({ columnId, n: (r?.n ?? 0) + 1 }));
  };

  const summaryMenuItems = (columnId: string): MenuItem[] => {
    const meta = activeTable?.columns.find((c) => c.id === columnId);
    if (!meta) return [];
    const kinds = summaryKindsFor(meta.type);
    const formula = meta.summaryFormula !== undefined;
    const current = !formula && meta.summary && kinds.includes(meta.summary) ? meta.summary : null;
    // 選んだら出る値。計算しているあいだは「…」、値がなければ（空の列の平均など）「—」
    const results = summaryPreview?.columnId === columnId ? summaryPreview.results : null;
    const detail = (k: SummaryKind) => (results ? results[k]?.text || "—" : "…");
    return [
      { kind: "item", label: "なし", checked: current === null && !formula, onSelect: () => chooseSummary(columnId, null) },
      { kind: "separator" },
      ...kinds.map((k): MenuItem => ({ kind: "item", label: summaryLabel(k, meta.type), detail: detail(k), checked: current === k, onSelect: () => chooseSummary(columnId, k) })),
      { kind: "separator" },
      {
        kind: "item",
        label: "式で書く…",
        ...(formula && { detail: meta.summaryFormula }),
        checked: formula,
        onSelect: () => openSummaryFormulaEditor(columnId),
      },
    ];
  };

  // ---- 型のメニュー ----

  typeIconClicked.current = (col: number) => {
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

  // ---- 絞り込み ----

  const nothingToFilter = "絞り込みに使う列を選んでください（右端の空の列には値がありません）";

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
  filterClicked.current = (col: number) => {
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
    setNotice(info.filter ? done : "絞り込みをやめました（すべての行を表示しています）");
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
      filterNotice(r.workbook.tables.find((t) => t.id === tableId), condition ? `「${name}」で絞り込みました` : `「${name}」の条件を消しました`);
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
      setError("絞り込みに使うセルを選んでください（一番下の空の行には値がありません）");
      return;
    }
    const tableId = activeTable.id;
    try {
      const r = await engine.request({ type: "filterByCell", tableId, row: selection.anchor.row, columnId: meta.id });
      if (!r.ok) setError(r.message);
      else {
        apply(r.workbook);
        filterNotice(r.workbook.tables.find((t) => t.id === tableId), `「${meta.name}」が選んだセルと同じ行だけにしました`);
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
    if (r) filterNotice(r.workbook.tables.find((t) => t.id === tableId), "今の条件で絞り込み直しました");
  };

  const loadFilterValues = useCallback(
    (tableId: string, columnId: string) => () => engine!.request({ type: "filterValues", tableId, columnId }),
    [engine],
  );

  startColumnRename.current = (col: number) => {
    const meta = activeTable?.columns[col];
    if (!meta || busy !== null || lockedNotice()) return;
    grid.current?.revealColumn(col);
    setRenamingColumn(meta.id);
  };

  /** 見出しの上の入力欄で決めた列名にする。name が null ならやめる。backToGrid なら表へフォーカスを戻す（Enter・Esc のとき） */
  const finishColumnRename = async (columnId: string, name: string | null, backToGrid: boolean) => {
    setRenamingColumn(null);
    if (backToGrid) grid.current?.focus();
    const meta = activeTable?.columns.find((c) => c.id === columnId);
    if (!panelOps || !meta || name === null) return;
    const next = name.trim();
    if (next === "" || next === meta.name) return;
    const problem = await panelOps.update(columnId, { name: next });
    if (problem) setError(problem);
  };

  /** 変えられなければ false（入力欄を元の名前に戻す） */
  const renameTable = async (tableId: string, name: string): Promise<boolean> => {
    if (!engine || name === tables.find((t) => t.id === tableId)?.name) return true;
    try {
      const r = await engine.request({ type: "renameTable", tableId, name });
      if (r.ok) {
        apply(r.workbook);
        return true;
      }
      setError(r.message);
    } catch (e) {
      fail(e);
    }
    return false;
  };

  /** テーブルをコピーし、コピーを開く */
  const duplicateTable = async (tableId: string) => {
    if (!engine) return;
    try {
      const r = await engine.request({ type: "duplicateTable", tableId });
      apply(r.workbook, r.tableId);
      setSelection(single(0, 0));
      grid.current?.focus();
    } catch (e) {
      fail(e);
    }
  };

  /** 確かめてからテーブルを消す（ツールバーと、一覧の右クリックから） */
  /** テーブルをまるごとクリップボードにコピーする（左の一覧で ⌘C）。行が多ければ先に確かめる */
  const copyTableToClipboard = (table: TableInfo) => {
    if (!engine) return;
    const rows = table.filter?.totalRows ?? table.rowCount;
    const run = () => {
      const label = `「${table.name}」をコピーしています…`;
      setBusy({ label, loaded: 0, total: 0 });
      const data = engine.request({ type: "copyTable", tableId: table.id }).then((r) => {
        if (!r.ok) throw new Error(r.message);
        return r;
      });
      writeClipboardTable(data)
        .then(async () => setNotice(`「${table.name}」をコピーしました（${(await data).rows.toLocaleString("ja-JP")}行）。左の一覧で ⌘V を押すとテーブルとして貼り付けます`))
        .catch((e: unknown) => setError(`コピーできませんでした：${message(e)}`))
        .finally(() => setBusy(null));
    };
    if (rows <= TABLE_COPY_WARN_ROWS) {
      run();
      return;
    }
    setConfirm({
      title: "テーブルのコピー",
      message: (
        <p>
          「{table.name}」は{rows.toLocaleString("ja-JP")}行あります。行が多いと、コピーに時間がかかったり、ブラウザが重くなったりすることがあります。
          ほかのアプリに渡すときは、「ダウンロード」の CSV もお使いください。
        </p>
      ),
      confirmLabel: "コピーする",
      onConfirm: run,
    });
  };

  /** クリップボードの中身をテーブルとして貼る（左の一覧で ⌘V）。after のテーブルのすぐ下に置く */
  const pasteTableFromClipboard = (after: string | null, html: string, text: string) => {
    if (!engine) return;
    const label = "貼り付けています…";
    setBusy({ label, loaded: 0, total: 0 });
    const request = { type: "pasteTable", afterTableId: after, html, text } as const;
    engine
      .request(request)
      .then(async (first) => {
        let r = first;
        // 10万字を超えるセルがあれば、切り詰めて貼るか聞いてから頼み直す
        if (!r.ok && r.needTruncate) {
          setBusy(null);
          if (!(await askTruncate("テーブルの貼り付け", r.message, "切り詰めて貼り付ける"))) return;
          setBusy({ label, loaded: 0, total: 0 });
          r = await engine.request({ ...request, truncateLongText: true });
        }
        if (!r.ok) {
          setError(r.message);
          return;
        }
        apply(r.workbook, r.tableId);
        const name = r.workbook.tables.find((t) => t.id === r.tableId)?.name ?? "";
        setNotice(`「${name}」を貼り付けました${r.notice ? `。${r.notice}` : ""}`);
        // 続けて貼り付け・コピーできるよう、一覧の貼ったテーブルにフォーカスを置く（一覧に描かれてから）
        setFocusTableItem(r.tableId);
      })
      .catch(fail)
      .finally(() => setBusy(null));
  };

  /** テーブルを読み取り専用にする・解除する。読み取り専用にするときは、値を変えるパネルやメニューを閉じる */
  const toggleReadOnly = async (table: TableInfo | null) => {
    if (!engine || !table) return;
    const on = !table.readOnly;
    if (on && table.id === activeId) {
      await grid.current?.commitEdit();
      closeEditingPanels();
    }
    const r = await tableOp(engine.request({ type: "setReadOnly", tableId: table.id, on }));
    if (r) setNotice(on ? `「${table.name}」を読み取り専用にしました` : `「${table.name}」の読み取り専用を解除しました`);
  };

  const deleteTable = (table: TableInfo | null) => {
    if (!engine || !table) return;
    setConfirm({
      title: "テーブルの削除",
      message: table.readOnly ? (
        <p>テーブル「{table.name}」は読み取り専用です。それでも削除しますか？「元に戻す」で取り消せます。</p>
      ) : (
        <p>テーブル「{table.name}」を削除しますか？「元に戻す」で取り消せます。</p>
      ),
      confirmLabel: "削除する",
      danger: true,
      onConfirm: () => void tableOp(engine.request({ type: "deleteTable", tableId: table.id })),
    });
  };

  // ---- 計測 ----

  const onFrame = useCallback((info: FrameInfo, table: TableInfo | null) => {
    if (debug && window.__inoshika) {
      window.__inoshika.lastFrame = info;
      window.__inoshika.frames = (window.__inoshika.frames ?? 0) + 1;
    }
    const t = timing.current;
    if (!t || !table || table.id !== t.tableId || info.missingCells > 0) return;
    timing.current = null;
    setLoadSeconds((performance.now() - t.startedAt) / 1000);
  }, []);

  const closeTableMenu = useCallback(() => setTableMenu(null), []);

  const closeMenu = useCallback(() => {
    setMenu(null);
    grid.current?.focus();
  }, []);

  const onReady = useCallback((g: GridView | null) => {
    grid.current = g;
    if (debug) window.__inoshika = { grid: g };
  }, []);
  /** 検索の欄が使う表（いつも同じ関数にして、検索欄の effect を余計に動かさない） */
  const getGrid = useCallback(() => grid.current, []);

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    // 手元のファイルに保存できるなら、ファイルの場所も受け取る（ドロップの処理の中で頼む必要がある）
    const item = event.dataTransfer.items?.[0] as (DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }) | undefined;
    const handle = FILE_SAVE && item?.getAsFileSystemHandle ? item.getAsFileSystemHandle().catch(() => null) : Promise.resolve(null);
    // 「開く」から選んだときと同じく、新しいブックとして開く（開けないファイルは理由を出して断る）
    if (file) void handle.then((h) => openFromFile(file, h?.kind === "file" ? (h as FileSystemFileHandle) : null));
  };

  const progress = busy && busy.total > 0 ? Math.floor((busy.loaded / busy.total) * 100) : null;

  const ready = engine !== null && status.kind === "ready";
  const selectedCells = range ? (range.rowEnd - range.rowStart) * (range.colEnd - range.colStart) : 0;

  // ---- すべての操作（コマンドパレットとショートカットキー） ----

  const tableIndex = tables.findIndex((t) => t.id === activeId);
  const showTable = (tableId: string) => {
    setActiveId(tableId);
    setSelection(single(0, 0));
    grid.current?.focus();
  };
  /** 列の設定を開け閉めする。開くときはパネルへ、閉じるときは表へフォーカスを移す */
  const toggleColumnSettings = (focusPanel: boolean) => {
    if (panelOpen) {
      setPanelOpen(false);
      grid.current?.focus();
    } else {
      setPanelOpen(true);
      if (focusPanel) setPanelFocus((n) => n + 1);
    }
  };
  /** 全文のパネルを開け閉めする。閉じるときは、書きかけの文章を先に確定する（確定できなければ閉じない） */
  const toggleTextPanel = async () => {
    if (textPanelOpen) {
      if (!(await textPanel.current?.commit()) && textPanel.current) return;
      setSidePanel(null);
      grid.current?.focus();
    } else {
      setSidePanel("text");
    }
  };
  /**
   * 選んだセル（起点）が移ったら、テキストの列なら全文のパネルを開き、それ以外の列なら閉じる（押す・Tab・矢印・検索など
   * 移り方によらない。2026-12-09 に開発者が決めた）。列の設定を開いていてもテキストの列なら入れ替える（テキスト以外では列の設定のまま）。
   * ×などで閉じても、次に移ったらまた開く。計算列・型がまだ決まっていない列・右端の空の列は、テキスト以外と同じに閉じる。
   * 行と列を入れ替えた表示・読み取り専用のテーブルでは開かない。列の見出しを押して列ごと選んだときは何もしない（列の設定を開くため）。
   * 表のフォーカスは動かさない（そのまま打てばセルに入る）。セルが移ったときだけ動かすので、閉じたパネルが勝手に開き直すことはない
   */
  // パネルを閉じたら、セルから渡した書きかけの文章を捨てる（次に開いたとき、前の書きかけが出ないように）
  useEffect(() => {
    if (!textPanelOpen) setTextDraft(null);
  }, [textPanelOpen]);
  const anchorRow = selection.anchor.row;
  const anchorCol = selection.anchor.col;
  useEffect(() => {
    if (headerPicked.current) return;
    const meta = activeTable?.columns[anchorCol];
    const text = !!activeTable && !!meta && meta.type === "text" && meta.formula === undefined && !activeTable.undecided.includes(meta.id) && lockMessage === null;
    if (text) {
      // パネルの欄にフォーカスを移さない（前に「全文で書く」を頼んだ回数が残っていると、開いたときに欄へ移るため 0 に戻す）
      setTextPanelFocus(0);
      // 定数の設定はセルを移っても開いたままにする（表を見ながら値を直せるように）
      setSidePanel((s) => (s === "constant" ? s : "text"));
    } else setSidePanel((s) => (s === "text" ? null : s));
    // 選んだセル・開いているテーブル・ブックが変わったときだけ動かす（パネルを閉じたあとや型を変えたときには動かさない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorRow, anchorCol, activeTable?.id, bookOpened]);
  /** 検索の欄を開く（開いていれば、その欄にフォーカスする） */
  /** 検索の欄を開く。replace（置換のショートカット）なら、開いている欄の置換の段を開け閉めする */
  const openFind = (replace: boolean) => {
    if (!findBar) setFindBar({ replace });
    else if (replace) findRef.current?.toggleReplace();
    else findRef.current?.focus(false);
  };
  /** 値を変えるパネル（列の設定・全文）とメニュー（型・列名の入力）を閉じる */
  const closeEditingPanels = () => {
    setSidePanel((s) => (s === "column" || s === "text" ? null : s));
    setMenu(null);
    setTypeMenu(null);
    setRenamingColumn(null);
  };
  // 読み取り専用のテーブルに切り替えたら（ほかで読み取り専用にしても）、値を変えるパネルやメニューを閉じる
  const activeReadOnly = activeTable?.readOnly === true;
  useEffect(() => {
    if (activeReadOnly) closeEditingPanels();
  }, [activeId, activeReadOnly]);
  /** 行と列を入れ替えた表示にする・やめる。入れ替えるときは、値を変えるパネルやメニューを閉じる */
  const toggleTranspose = () => {
    const next = !transposed;
    if (next) {
      setSidePanel(null);
      setMenu(null);
      setFilterOpen(null);
      closeEditingPanels();
    }
    setTransposed(next);
    setNotice(next ? "行と列を入れ替えて表示しました（読み取りのみ）" : "元の表示に戻しました");
    grid.current?.focus();
  };
  const closeFind = () => {
    setFindBar(null);
    grid.current?.focus();
  };
  const noBook = !ready || busy !== null ? "読み込み中は使えません" : null;
  const noTable = !activeTable ? "テーブルがありません。左の一覧の「＋」で足してください" : busy !== null ? "読み込み中は使えません" : null;
  /** ブックのすべてが空なら、保存もダウンロードもしない */
  const nothingToSave = workbook.blank ? NOTHING_TO_SAVE : null;
  /** まっさらなブック（起動したときの新しいブックで、何も変えておらず、保存したこともない）では「新規」を使えない（同じものがもう1つできるだけなので） */
  const freshBook = startBook && save === "saved" && fileTarget === null && !downloaded ? FRESH_BOOK : null;
  const allCommands: Command[] = [
    { id: "open", group: "ブック", label: "開く", keywords: "ブックを開く ファイルから開く csv tsv excel xlsx xls エクセル ishk inoshika 読み込み インポート", shortcut: "open", disabledReason: noBook, run: () => chooseFile() },
    { id: "newBook", group: "ブック", label: "新規", keywords: "新規作成 新しいブック", shortcut: "newBook", disabledReason: noBook ?? freshBook, run: newBook },
    {
      id: "save",
      group: "ブック",
      label: "保存",
      keywords: "ファイルに保存 上書き保存",
      shortcut: "save",
      disabledReason: noBook ?? nothingToSave,
      run: () => void saveNow(),
    },
    {
      id: "saveAs",
      group: "ブック",
      label: "名前を付けて保存",
      keywords: "別名で保存 コピー 複製 ファイルに保存 形式 書き出し エクスポート excel xlsx csv tsv ishk",
      shortcut: "saveAs",
      disabledReason: noBook ?? nothingToSave,
      run: () => void saveAsNew(),
    },
    {
      id: "download",
      group: "ブック",
      label: "ダウンロード（形式を選ぶ）",
      keywords: "ファイルに保存 書き出し エクスポート",
      shortcut: "download",
      disabledReason: noBook ?? nothingToSave,
      run: () => {
        setRibbonTab("file");
        setDownloadOpen(true);
      },
    },
    { id: "downloadIshk", group: "ブック", label: "ダウンロード：INOSHIKA 形式（.ishk）", keywords: "ファイルに保存 書き出し", disabledReason: noBook ?? nothingToSave, run: () => void saveNow() },
    { id: "downloadXlsx", group: "ブック", label: "ダウンロード：Excel 形式（.xlsx）", keywords: "ファイルに保存 書き出し エクセル xlsx", disabledReason: noBook ?? nothingToSave, run: () => void saveToFile("xlsx") },
    { id: "downloadCsv", group: "ブック", label: "ダウンロード：CSV 形式（.csv）", keywords: "ファイルに保存 書き出し カンマ", disabledReason: noTable ?? nothingToSave, run: () => void saveToFile("csv") },
    { id: "downloadTsv", group: "ブック", label: "ダウンロード：TSV 形式（.tsv）", keywords: "ファイルに保存 書き出し タブ", disabledReason: noTable ?? nothingToSave, run: () => void saveToFile("tsv") },
    {
      id: "undo",
      group: "編集",
      label: workbook.undoLabel ? `元に戻す：${workbook.undoLabel}` : "元に戻す",
      keywords: "取り消し アンドゥ",
      shortcut: "undo",
      disabledReason: busy !== null ? "読み込み中は使えません" : workbook.undoLabel ? null : "元に戻す操作はありません",
      run: () => void undo(),
    },
    {
      id: "redo",
      group: "編集",
      label: workbook.redoLabel ? `やり直す：${workbook.redoLabel}` : "やり直す",
      keywords: "リドゥ",
      shortcut: "redo",
      disabledReason: busy !== null ? "読み込み中は使えません" : workbook.redoLabel ? null : "やり直す操作はありません",
      run: () => void redo(),
    },
    { id: "cut", group: "編集", label: "切り取り", shortcut: "cut", disabledReason: noTable, run: () => grid.current?.copySelection(true) },
    { id: "copy", group: "編集", label: "コピー", shortcut: "copy", disabledReason: noTable, run: () => grid.current?.copySelection(false) },
    { id: "paste", group: "編集", label: "貼り付け", keywords: "ペースト", shortcut: "paste", disabledReason: noTable, run: pasteFromClipboard },
    {
      id: "decodeUrls",
      group: "編集",
      label: "デコード",
      description: DECODE_DESCRIPTION,
      keywords: "URL アドレス リンク 読める形に戻す パーセント エンコード %E3 日本語 文字化け",
      disabledReason: noTable ?? (selectedRows > 0 && selectedCols > 0 ? null : "戻すセルを選んでください"),
      run: () => void decodeUrls(),
    },
    {
      id: "insertToday",
      group: "編集",
      label: "今日の日付を入れる",
      keywords: "きょう 本日 日付 today",
      shortcut: "insertToday",
      disabledReason: noTable,
      run: () => void insertNow("date"),
    },
    {
      id: "insertNow",
      group: "編集",
      label: "今の日時を入れる",
      keywords: "いま 現在 日時 時刻 now",
      shortcut: "insertNow",
      disabledReason: noTable,
      run: () => void insertNow("datetime"),
    },
    {
      id: "fillDown",
      group: "編集",
      label: "最後の行まで続きを入れる",
      keywords: "フィル 連番 オートフィル コピー 下へ",
      shortcut: "fillDown",
      disabledReason: noTable ?? (selectedRows > 0 && selectedCols > 0 ? null : "続きの元になるセルを選んでください"),
      run: () => (activeTable && dataRange ? fillDown.current(activeTable.id, dataRange) : undefined),
    },
    { id: "addRows", group: "行", label: "下に行を追加", keywords: "行を追加 挿入", shortcut: "addRows", disabledReason: noTable, run: () => void insertRows(false) },
    { id: "addRowsAbove", group: "行", label: "上に行を追加", keywords: "行を追加 挿入", disabledReason: noTable, run: () => void insertRows(true) },
    {
      id: "deleteRows",
      group: "行",
      label: `${counted(selectedRows, "行")}を削除`,
      keywords: "行を削除 けす",
      shortcut: "deleteRows",
      disabledReason: noTable ?? (canDeleteRows ? null : "削除する行を選んでください（一番下の空の行は消せません）"),
      run: deleteRows,
    },
    { id: "addColumns", group: "列", label: "右に列を追加", keywords: "列を追加 挿入", shortcut: "addColumns", disabledReason: noTable, run: () => void insertColumns(false) },
    { id: "addColumnsLeft", group: "列", label: "左に列を追加", keywords: "列を追加 挿入", disabledReason: noTable, run: () => void insertColumns(true) },
    {
      id: "addFormulaColumn",
      group: "列",
      label: "計算列を追加",
      keywords: "数式 計算 式 formula fx 列を追加 挿入",
      disabledReason: noTable,
      run: () => void insertColumns(false, "formula"),
    },
    {
      id: "deleteColumns",
      group: "列",
      label: `${counted(selectedCols, "列")}を削除`,
      keywords: "列を削除 けす",
      shortcut: "deleteColumns",
      disabledReason: noTable ?? (canDeleteColumns ? null : "削除する列を選んでください（右端の空の列は消せません）"),
      run: () => deleteColumns(selectedColumnIds()),
    },
    {
      id: "moveColumnsLeft",
      group: "列",
      label: `${counted(Math.max(1, selectedCols), "列")}を左へ移動`,
      keywords: "列を移動 入れ替え 並べ替え 順番",
      shortcut: "moveColumnsLeft",
      disabledReason: noTable ?? moveLeftReason,
      run: () => moveSelectedColumns(-1),
    },
    {
      id: "moveColumnsRight",
      group: "列",
      label: `${counted(Math.max(1, selectedCols), "列")}を右へ移動`,
      keywords: "列を移動 入れ替え 並べ替え 順番",
      shortcut: "moveColumnsRight",
      disabledReason: noTable ?? moveRightReason,
      run: () => moveSelectedColumns(1),
    },
    {
      id: "renameColumn",
      group: "列",
      label: "列名を変更",
      keywords: "列の名前 名前を変更 見出し",
      disabledReason: noTable ?? (activeCol >= (activeTable?.columns.length ?? 0) ? "名前を変える列を選んでください（右端の空の列には名前がありません）" : null),
      run: () => startColumnRename.current(activeCol),
    },
    {
      id: "hideRepeats",
      group: "列",
      label: activeTable?.columns[activeCol]?.hideRepeats ? "上と同じ値を隠すのをやめる" : "上と同じ値を隠す",
      keywords: "同じ値 重複 繰り返し 結合 まとめる 非表示 グループ",
      disabledReason:
        noTable ?? (activeCol >= (activeTable?.columns.length ?? 0) ? "値を隠す列を選んでください（右端の空の列には値がありません）" : null),
      run: () => void toggleHideRepeats(),
    },
    {
      id: "thousands",
      group: "列",
      label: activeTable?.columns[activeCol]?.format.thousands && activeTable?.columns[activeCol]?.type === "number" ? "桁区切りを外す" : "桁区切りを付ける",
      keywords: "桁区切り カンマ 3桁 1,000 区切り 数値 書式",
      disabledReason:
        noTable ??
        (activeTable?.columns[activeCol]?.type !== "number"
          ? "桁区切りは数値の列で切り替えられます（通貨の列はいつも区切ります）"
          : null),
      run: () => void toggleThousands(),
    },
    {
      id: "hideRepeatsAll",
      group: "列",
      label: allHideRepeats ? "すべての列で、上と同じ値を隠すのをやめる" : "すべての列で、上と同じ値を隠す",
      keywords: "同じ値 重複 繰り返し 結合 まとめる 非表示 グループ 全部 全列 一括",
      disabledReason: noTable,
      run: () => void toggleHideRepeatsAll(),
    },
    ...(["asc", "desc"] as const).map((direction) => ({
      id: direction === "asc" ? "sortAscending" : "sortDescending",
      group: "並べ替え",
      label: direction === "asc" ? "昇順で並べ替え" : "降順で並べ替え",
      keywords:
        direction === "asc" ? "ソート 並び替え 小さい順 古い順 あいうえお順 昇順" : "ソート 並び替え 大きい順 新しい順 逆順 降順",
      shortcut: direction === "asc" ? ("sortAscending" as const) : ("sortDescending" as const),
      disabledReason:
        noTable ??
        (activeCol >= (activeTable?.columns.length ?? 0) ? "並べ替えに使う列を選んでください（右端の空の列には値がありません）" : null),
      run: () => void sortRows(direction),
    })),
    {
      id: "sortMulti",
      group: "並べ替え",
      label: "複数の列で並べ替え…",
      keywords: "ソート 並び替え 複数 キー 優先順位 ユーザー設定の並べ替え 昇順 降順",
      shortcut: "sortMulti",
      disabledReason: noTable ?? ((activeTable?.columns.length ?? 0) === 0 ? "並べ替える列がありません" : null),
      run: () => openSortDialog(),
    },
    {
      id: "filter",
      group: "絞り込み",
      label: "絞り込み…",
      keywords: "フィルタ フィルター 抽出 条件 絞る 表示する行",
      shortcut: "filter",
      disabledReason: noTable ?? (activeCol >= (activeTable?.columns.length ?? 0) ? nothingToFilter : null),
      run: () => openFilter(),
    },
    {
      id: "filterByCell",
      group: "絞り込み",
      label: "この値で絞り込む",
      keywords: "フィルタ フィルター 抽出 同じ値",
      disabledReason:
        noTable ??
        (activeCol >= (activeTable?.columns.length ?? 0) || selection.anchor.row >= (activeTable?.rowCount ?? 0)
          ? "絞り込みに使うセルを選んでください（一番下の空の行・右端の空の列には値がありません）"
          : null),
      run: () => void filterByCell(),
    },
    {
      id: "clearFilter",
      group: "絞り込み",
      label: "すべて表示",
      keywords: "絞り込みをやめる 解除 フィルタ フィルター クリア",
      disabledReason: noTable ?? (activeTable?.filter ? null : "絞り込んでいません"),
      run: () => void clearFilter(),
    },
    {
      id: "reapplyFilter",
      group: "絞り込み",
      label: "絞り込み直す",
      keywords: "再適用 フィルタ フィルター 更新",
      disabledReason: noTable ?? (activeTable?.filter ? null : "絞り込んでいません"),
      run: () => void reapplyFilter(),
    },
    {
      id: "find",
      group: "検索",
      label: "検索",
      keywords: "探す さがす 見つける find 正規表現",
      shortcut: "find",
      disabledReason: noTable,
      run: () => openFind(false),
    },
    {
      id: "replace",
      group: "検索",
      label: "置換",
      keywords: "置き換え 書き換え replace 正規表現",
      shortcut: "replace",
      disabledReason: noTable,
      run: () => openFind(true),
    },
    {
      id: "findNext",
      group: "検索",
      label: "次を検索",
      shortcut: "findNext",
      disabledReason: noTable,
      run: () => (findBar ? findRef.current?.step(1) : openFind(false)),
    },
    {
      id: "findPrevious",
      group: "検索",
      label: "前を検索",
      shortcut: "findPrevious",
      disabledReason: noTable,
      run: () => (findBar ? findRef.current?.step(-1) : openFind(false)),
    },
    {
      id: "columnSettings",
      group: "列",
      label: panelOpen ? "列の設定を閉じる" : "列の設定",
      keywords: "型 書式 名前 固定 小数",
      shortcut: "columnSettings",
      disabledReason: noTable,
      run: () => toggleColumnSettings(true),
    },
    { id: "newTable", group: "テーブル", label: "新しいテーブル", keywords: "追加", shortcut: "newTable", disabledReason: noBook, run: () => void createTable() },
    {
      id: "previousTable",
      group: "テーブル",
      label: "前のテーブルへ",
      keywords: "切り替え 上",
      shortcut: "previousTable",
      disabledReason: tableIndex <= 0 ? "前のテーブルはありません" : null,
      run: () => showTable(tables[tableIndex - 1]!.id),
    },
    {
      id: "nextTable",
      group: "テーブル",
      label: "次のテーブルへ",
      keywords: "切り替え 下",
      shortcut: "nextTable",
      disabledReason: tableIndex < 0 || tableIndex >= tables.length - 1 ? "次のテーブルはありません" : null,
      run: () => showTable(tables[tableIndex + 1]!.id),
    },
    {
      id: "moveTableUp",
      group: "テーブル",
      label: "テーブルを上へ移動",
      keywords: "並べ替え 入れ替え 順番 上",
      shortcut: "moveTableUp",
      disabledReason: noTable ?? (tableIndex <= 0 ? "一番上のテーブルです" : null),
      run: () => {
        if (activeId) void moveTable(activeId, tableIndex - 1);
      },
    },
    {
      id: "moveTableDown",
      group: "テーブル",
      label: "テーブルを下へ移動",
      keywords: "並べ替え 入れ替え 順番 下",
      shortcut: "moveTableDown",
      disabledReason: noTable ?? (tableIndex >= tables.length - 1 ? "一番下のテーブルです" : null),
      run: () => {
        if (activeId) void moveTable(activeId, tableIndex + 1);
      },
    },
    { id: "renameTable", group: "テーブル", label: "テーブルの名前を変更", keywords: "名前を変更", disabledReason: noTable, run: () => setRenamingId(activeId) },
    { id: "duplicateTable", group: "テーブル", label: "テーブルをコピー", keywords: "複製", disabledReason: noTable, run: () => activeId && void duplicateTable(activeId) },
    {
      id: "readOnly",
      group: "テーブル",
      label: activeTable?.readOnly ? "読み取り専用を解除" : "読み取り専用にする",
      keywords: "保護 ロック 鍵 かぎ 編集禁止 誤操作 誤って消さない",
      disabledReason: noTable,
      run: () => void toggleReadOnly(activeTable),
    },
    { id: "deleteTable", group: "テーブル", label: "テーブルを削除", keywords: "けす", disabledReason: noTable, run: () => deleteTable(activeTable) },
    ...tables.map(
      (t): Command => ({
        id: `table-${t.id}`,
        group: "テーブル",
        label: `「${t.name}」を開く`,
        keywords: "切り替え",
        disabledReason: t.id === activeId ? "開いています" : null,
        run: () => showTable(t.id),
      }),
    ),
    { id: "about", group: "ヘルプ", label: "INOSHIKA について", keywords: "趣旨 目的 使い方 説明 ヘルプ", run: () => setHelp("about") },
    {
      id: "github",
      group: "ヘルプ",
      label: "GitHub のページを開く",
      keywords: "ソース コード 公開 リポジトリ 不具合 報告 要望 更新",
      run: () => void window.open(GITHUB_URL, "_blank", "noopener"),
    },
    { id: "formulaGuide", group: "ヘルプ", label: "数式の書き方", keywords: "数式 関数 一覧 計算列 formula fx ヘルプ", run: () => setHelp("formula") },
    { id: "shortcutList", group: "ヘルプ", label: "ショートカットキーの一覧", keywords: "キー 一覧 ヘルプ", run: () => setHelp("shortcuts") },
    { id: "commandPalette", group: "ヘルプ", label: "操作を探す", shortcut: "commandPalette", run: () => setPaletteOpen(true) },
    { id: "zoomIn", group: "表示", label: "拡大", shortcut: "zoomIn", disabledReason: zoom >= ZOOM_MAX ? "これ以上は拡大できません" : null, run: () => grid.current?.setZoom(stepZoom(zoom, 1)) },
    { id: "zoomOut", group: "表示", label: "縮小", shortcut: "zoomOut", disabledReason: zoom <= ZOOM_MIN ? "これ以上は縮小できません" : null, run: () => grid.current?.setZoom(stepZoom(zoom, -1)) },
    { id: "zoomReset", group: "表示", label: "表示倍率を100%に戻す", shortcut: "zoomReset", run: () => grid.current?.setZoom(1) },
    {
      id: "colorScheme",
      group: "表示",
      label: `テーマを${COLOR_SCHEME_LABELS[colorScheme === "dark" ? "light" : "dark"]}にする`,
      shortcut: "toggleTheme",
      keywords: "テーマ ダークモード ライトモード 画面の色 暗い 明るい 黒 白 色 夜 切り替え",
      disabledReason: null,
      run: toggleColorScheme,
    },
    {
      id: "textPanel",
      group: "表示",
      label: textPanelOpen ? "全文のパネルを閉じる" : "全文のパネルを開く",
      keywords: "長文 改行 文章 テキスト 全部 読む 書く メモ",
      shortcut: "textPanel",
      disabledReason: noTable,
      run: () => toggleTextPanel(),
    },
    {
      id: "toggleRibbon",
      group: "表示",
      label: ribbonCollapsed ? "リボンを表示" : "リボンを隠す",
      keywords: "リボン メニュー ボタン 隠す 畳む 折りたたむ 最小化 広く 表示",
      shortcut: "toggleRibbon",
      disabledReason: null,
      run: toggleRibbon,
    },
    {
      id: "transpose",
      group: "表示",
      label: transposed ? "行と列の入れ替えをやめる" : "行と列を入れ替えて表示",
      keywords: "転置 縦横 縦と横 入れ替え 向き 回転 カード 読み取り",
      shortcut: "transpose",
      disabledReason: noTable,
      run: toggleTranspose,
    },
    ...(["rows", "columns"] as const).map((kind) => {
      const on = kind === "rows" ? !!activeTable?.rowStripes : !!activeTable?.columnStripes;
      const what = kind === "rows" ? "行" : "列";
      return {
        id: kind === "rows" ? "rowStripes" : "columnStripes",
        group: "表示",
        label: on ? `${what}の縞模様をやめる` : `${what}の縞模様を付ける`,
        keywords: `縞 しま ストライプ 交互 1${what}おき 色 見やすく`,
        disabledReason: noTable,
        run: () => {
          if (engine && activeTable) void tableOp(engine.request({ type: "setStripes", tableId: activeTable.id, [kind]: !on }));
        },
      };
    }),
    {
      id: "chooseSummary",
      group: "表示",
      label: "選んだ列の集計を選ぶ",
      keywords: "集計 合計 平均 件数 最大 最小 SUM AVERAGE COUNT",
      disabledReason: noTable ?? (activeTable && !activeTable.columns[activeCol] ? "集計する列を選んでください（右端の空の列には値がありません）" : null),
      run: () => openSummaryMenu(),
    },
  ];
  // 行と列を入れ替えた表示のあいだは、値などを変える操作を止める（ほかの理由で使えないときは、その理由のまま）
  // 読み取り専用のテーブルでも、値・行・列を変える操作を止める
  const viewCommands = transposed
    ? allCommands.map((c) => (TRANSPOSED_BLOCKED.has(c.id) && !c.disabledReason ? { ...c, disabledReason: TRANSPOSED_MESSAGE } : c))
    : activeTable?.readOnly
      ? allCommands.map((c) => (READ_ONLY_BLOCKED.has(c.id) && !c.disabledReason ? { ...c, disabledReason: lockMessage } : c))
      : allCommands;
  // 手元のファイルに保存できるブラウザでは、形式は「名前を付けて保存」で選ぶので、ダウンロードは置かない
  const commands = FILE_SAVE ? viewCommands.filter((c) => !c.id.startsWith("download")) : viewCommands;
  const commandById = new Map(commands.map((c) => [c.id, c]));
  const cmd = (id: string): Command => commandById.get(id)!;

  // リボンのボタンの定義。リボンとクイックアクセスツールバーの両方がここから作る
  const ribbonItems: Record<string, RibbonItem> = {
    newBook: { command: cmd("newBook"), icon: NewBookIcon },
    open: { command: cmd("open"), icon: OpenIcon },
    save: {
      command: cmd("save"),
      icon: SaveIcon,
      title: FILE_SAVE ? "手元のファイルに保存（開いたファイルには上書き）" : "INOSHIKA 形式（.ishk）のファイルをダウンロード",
    },
    saveAs: {
      command: cmd("saveAs"),
      icon: SaveAsIcon,
      title: FILE_SAVE ? "場所・名前・形式（INOSHIKA・Excel・CSV・TSV）を選んで保存" : "形式（INOSHIKA・Excel・CSV・TSV）を選んでダウンロード",
    },
    undo: { command: cmd("undo"), icon: UndoIcon, label: "元に戻す", title: workbook.undoLabel ? cmd("undo").label : undefined },
    redo: { command: cmd("redo"), icon: RedoIcon, label: "やり直す", title: workbook.redoLabel ? cmd("redo").label : undefined },
    paste: { command: cmd("paste"), icon: PasteIcon },
    cut: { command: cmd("cut"), icon: CutIcon },
    copy: { command: cmd("copy"), icon: CopyIcon },
    find: { command: cmd("find"), icon: SearchIcon },
    deleteRows: { command: cmd("deleteRows"), icon: DeleteRowIcon },
    deleteColumns: { command: cmd("deleteColumns"), icon: DeleteColumnIcon },
    sortMulti: {
      command: cmd("sortMulti"),
      icon: SortMultiIcon,
      label: "並べ替え",
      title: "複数の列を順に使って並べ替える（1列だけなら、列の見出しの ▲▼ でも並べ替えられます）",
    },
    columnSettings: {
      command: cmd("columnSettings"),
      icon: ColumnSettingsIcon,
      label: "列の設定",
      pressed: panelOpen,
      onClick: () => toggleColumnSettings(false),
    },
    newTable: { command: cmd("newTable"), icon: NewTableIcon },
    addRowsAbove: { command: cmd("addRowsAbove"), icon: AddRowAboveIcon },
    addRows: { command: cmd("addRows"), icon: AddRowIcon },
    addColumnsLeft: { command: cmd("addColumnsLeft"), icon: AddColumnLeftIcon },
    addColumns: { command: cmd("addColumns"), icon: AddColumnIcon, onClick: () => void insertColumns(false, true) },
    addFormulaColumn: { command: cmd("addFormulaColumn"), icon: AddFormulaColumnIcon, title: "右に列を足し、[単価] * [数量] のような数式で値を計算する" },
    zoomIn: { command: cmd("zoomIn"), icon: ZoomInIcon },
    zoomOut: { command: cmd("zoomOut"), icon: ZoomOutIcon },
    zoomReset: { command: cmd("zoomReset"), icon: ZoomResetIcon, label: "100%" },
    hideRepeats: {
      command: cmd("hideRepeats"),
      icon: HideRepeatsIcon,
      label: "同じ値を隠す",
      title: "上の行と同じ値を表示しない（値は消えません）",
      pressed: !!activeTable?.columns[activeCol]?.hideRepeats,
    },
    thousands: {
      command: cmd("thousands"),
      icon: ThousandsIcon,
      label: "桁区切り",
      title: "数値を 1,234 のように3桁ごとに区切る",
      pressed: activeTable?.columns[activeCol]?.type === "number" && !!activeTable.columns[activeCol]!.format.thousands,
    },
    hideRepeatsAll: {
      command: cmd("hideRepeatsAll"),
      icon: HideRepeatsAllIcon,
      label: "すべての列で隠す",
      title: "すべての列で、上の行と同じ値を表示しない（値は消えません）",
      pressed: allHideRepeats,
    },
    transpose: {
      command: cmd("transpose"),
      icon: TransposeIcon,
      label: "行と列を入れ替え",
      title: "見せ方だけを入れ替える（データは変わりません。入れ替えたあいだは読み取りのみ）",
      pressed: transposed,
    },
    textPanel: {
      command: cmd("textPanel"),
      icon: TextPanelIcon,
      label: "全文",
      title: "選んだセルの全文を右に出して読み書きする",
      pressed: textPanelOpen,
    },
    readOnly: { command: cmd("readOnly"), icon: LockIcon, label: "読み取り専用", title: "このテーブルの値・行・列を変えられないようにする（もう一度押すと解除）", pressed: !!activeTable?.readOnly },
    rowStripes: { command: cmd("rowStripes"), icon: RowStripesIcon, label: "行の縞", pressed: !!activeTable?.rowStripes },
    columnStripes: { command: cmd("columnStripes"), icon: ColumnStripesIcon, label: "列の縞", pressed: !!activeTable?.columnStripes },
    about: { command: cmd("about"), icon: InfoIcon },
    shortcutList: { command: cmd("shortcutList"), icon: KeyboardIcon, label: "ショートカットキー" },
    formulaGuide: { command: cmd("formulaGuide"), icon: FormulaGuideIcon },
    commandPalette: { command: cmd("commandPalette"), icon: SearchIcon },
    github: { command: cmd("github"), icon: CodeIcon, label: "GitHub" },
  };
  const openQuickMenu: QuickAccessMenuOpener = (id, x, y, from) => setQuickMenu({ id, x, y, from });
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
          label: "クイックアクセスツールバーに追加",
          onSelect: () => {
            const next = addQuickAccess(quickAccess, m.id);
            if (next) updateQuick(next);
            else setError(QUICK_ACCESS_FULL);
          },
        },
      ];
    }
    const remove: MenuItem = { kind: "item", label: "クイックアクセスツールバーから削除", onSelect: () => updateQuick(removeQuickAccess(quickAccess, m.id)) };
    if (m.from === "ribbon") return [remove];
    return [
      { kind: "item", label: "左へ移動", disabled: index === 0, onSelect: () => moveQuick(m.id, index - 1) },
      { kind: "item", label: "右へ移動", disabled: index === quickAccess.length - 1, onSelect: () => moveQuick(m.id, index + 1) },
      { kind: "separator" },
      remove,
    ];
  };
  const R = (id: string) => <RibbonCommand key={id} id={id} item={ribbonItems[id]!} onMenu={openQuickMenu} />;
  const commandsRef = useRef(commands);
  commandsRef.current = commands;

  return (
    <div className="app">
      <header className="app-header">
        <div className="topbar">
          <h1 className="app-title">
            <img className="app-icon" src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width={22} height={22} />
            INOSHIKA
          </h1>
          {book.name && (
            <span className="book-title" data-testid="book-name" title="ブックの名前（開いたファイルか、保存したファイルの名前）">
              {book.name}
            </span>
          )}
          {status.kind === "ready" && (
            <>
              {FILE_SAVE && fileTarget?.handle && (
                <span className="save-target" data-testid="save-target" title={`保存先のファイル：${fileTarget.name}`}>
                  {fileTarget.name}
                </span>
              )}
              <span className={`save-status ${headerTask || savingInBackground ? "saving" : save}`} data-testid="save-status" data-status={headerTask || savingInBackground ? "saving" : save}>
                {/* 保存先のファイルがなく、まだ保存（ダウンロード）していないブックで、変更がなければ何も出さない */}
                {headerTask
                  ? headerTask.label + (headerTask.total > 0 && headerTask.loaded < headerTask.total ? ` ${Math.floor((headerTask.loaded / headerTask.total) * 100)}%` : "")
                  : savingInBackground
                    ? "保存中…"
                    : save === "saved" && !fileTarget?.handle && !downloaded
                      ? ""
                      : SAVE_LABELS[save]}
              </span>
            </>
          )}
          <span className="spacer" />
          <button type="button" className="palette-button" onClick={() => setPaletteOpen(true)}>
            <SearchIcon />
            <span>操作を探す</span>
            <kbd>{formatShortcut(SHORTCUTS.commandPalette)}</kbd>
          </button>
        </div>
        <Ribbon
          tab={ribbonTab}
          onTab={setRibbonTab}
          collapsed={ribbonCollapsed}
          onToggleCollapsed={toggleRibbon}
          onContextMenu={(e) => ribbonContextMenu(e, openQuickMenu, "ribbon")}
        >
          {ribbonTab === "file" && (
            <>
              <RibbonGroup label="ブック">
                {R("newBook")}
                {R("open")}
              </RibbonGroup>
              <RibbonGroup label="保存">
                {R("save")}
                {FILE_SAVE && R("saveAs")}
                {!FILE_SAVE && (
                  <DownloadMenu
                    icon={<DownloadIcon size={22} />}
                    title={withShortcut("CSV・TSV は開いているテーブルだけ", "download")}
                    disabledReason={cmd("download").disabledReason ?? null}
                    bookName={book.name}
                    tableName={activeTable?.name ?? null}
                    openNow={downloadOpen}
                    onOpened={() => setDownloadOpen(false)}
                    onChoose={(format) => void (format === "ishk" ? saveNow() : saveToFile(format))}
                  />
                )}
              </RibbonGroup>
            </>
          )}
          {ribbonTab === "home" && (
            <>
              <RibbonGroup label="編集">
                {R("undo")}
                {R("redo")}
              </RibbonGroup>
              <RibbonGroup label="クリップボード">
                {R("paste")}
                {R("cut")}
                {R("copy")}
              </RibbonGroup>
              <RibbonGroup label="検索">
                {R("find")}
              </RibbonGroup>
              <RibbonGroup label="削除">
                {R("deleteRows")}
                {R("deleteColumns")}
              </RibbonGroup>
              <RibbonGroup label="並べ替え">
                {R("sortMulti")}
              </RibbonGroup>
              <RibbonGroup label="列">
                {R("columnSettings")}
              </RibbonGroup>
            </>
          )}
          {ribbonTab === "insert" && (
            <>
              <RibbonGroup label="テーブル">
                {R("newTable")}
              </RibbonGroup>
              <RibbonGroup label="行">
                {R("addRowsAbove")}
                {R("addRows")}
              </RibbonGroup>
              <RibbonGroup label="列">
                {R("addColumnsLeft")}
                {R("addColumns")}
                {R("addFormulaColumn")}
              </RibbonGroup>
            </>
          )}
          {ribbonTab === "view" && (
            <>
              <RibbonGroup label="表示倍率">
                {R("zoomIn")}
                {R("zoomOut")}
                {R("zoomReset")}
              </RibbonGroup>
              <RibbonGroup label="列">
                {R("hideRepeats")}
                {R("hideRepeatsAll")}
                {R("thousands")}
              </RibbonGroup>
              <RibbonGroup label="画面">
                {/* テーマのスイッチ。左が太陽（ライト）、右が月（ダーク）で、つまみが今のテーマの上に乗る */}
                <button
                  type="button"
                  className="ribbon-button"
                  role="switch"
                  aria-checked={colorScheme === "dark"}
                  aria-label="テーマ"
                  data-theme-value={colorScheme}
                  title={formatShortcut(SHORTCUTS.toggleTheme)}
                  onClick={toggleColorScheme}
                >
                  <span className={`theme-switch ${colorScheme}`} aria-hidden="true">
                    <span className="theme-switch-knob" />
                    <SunIcon size={14} />
                    <MoonIcon size={14} />
                  </span>
                  <span className="ribbon-label">テーマ</span>
                </button>
              </RibbonGroup>
              {localeChoices.length > 1 && (
                <RibbonGroup label={msg.language.group}>
                  <label className="ribbon-button ribbon-select" title={msg.language.title}>
                    <GlobeIcon size={20} />
                    <select aria-label={msg.language.label} data-testid="locale-select" value={uiLocale} onChange={(e) => void changeLocale(e.target.value as Locale)}>
                      {LOCALES.filter((l) => localeChoices.includes(l.id)).map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </RibbonGroup>
              )}
              <RibbonGroup label="向き">
                {R("transpose")}
              </RibbonGroup>
              <RibbonGroup label="文章">
                {R("textPanel")}
              </RibbonGroup>
              <RibbonGroup label="縞模様">
                {R("rowStripes")}
                {R("columnStripes")}
              </RibbonGroup>
              <RibbonGroup label="保護">
                {R("readOnly")}
              </RibbonGroup>
            </>
          )}
          {ribbonTab === "help" && (
            <RibbonGroup label="ヘルプ">
              {R("about")}
              {R("formulaGuide")}
              {R("shortcutList")}
              {R("commandPalette")}
              {R("github")}
            </RibbonGroup>
          )}
        </Ribbon>
        <QuickAccessBar ids={quickAccess} items={ribbonItems} onMenu={openQuickMenu} onMove={moveQuick} />
      </header>
      <div className="workspace">
        <aside className="sidebar" aria-label="テーブルの一覧">
          <input
            ref={openFileInput}
            type="file"
            accept=".ishk,.xlsx,.xlsm,.xls,.csv,.tsv,.txt,text/csv,text/tab-separated-values"
            hidden
            data-testid="open-file-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void openFromFile(file);
            }}
          />
          <div className="table-section">
          <div className="sidebar-heading">
            <h2>テーブル</h2>
            <button
              type="button"
              className="btn icon add-table"
              aria-label="新しいテーブル"
              title={withShortcut("新しいテーブル", "newTable")}
              disabled={!ready || busy !== null}
              onClick={() => void createTable()}
            >
              <PlusIcon size={14} />
            </button>
          </div>
          <nav
            className="table-list"
            aria-label="テーブル"
            onPaste={(e) => {
              // 一覧のテーブルにフォーカスがあるときの ⌘V：テーブルとして貼る（表の中の ⌘V はセルに貼る）
              const item = (e.target as HTMLElement).closest<HTMLElement>(".table-item");
              if (!item) return;
              e.preventDefault();
              pasteTableFromClipboard(item.dataset.tableId ?? activeId, e.clipboardData.getData("text/html"), e.clipboardData.getData("text/plain"));
            }}
          >
            {tables.length === 0 ? (
              <p className="sidebar-empty">まだありません</p>
            ) : (
              tables.map((t, i) =>
                t.id === renamingId ? (
                  <TableNameEditor
                    key={t.id}
                    name={t.name}
                    active={t.id === activeId}
                    onDone={(name) => {
                      setRenamingId(null);
                      if (name !== null) void renameTable(t.id, name);
                    }}
                  />
                ) : (
                  <button
                    key={t.id}
                    type="button"
                    data-table-id={t.id}
                    className={`table-item${t.id === activeId ? " active" : ""}${tableDrop?.tableId === t.id ? " dragging" : ""}${
                      tableDrop?.gap === i ? " drop-before" : ""
                    }${tableDrop?.gap === tables.length && i === tables.length - 1 ? " drop-after" : ""}`}
                    aria-current={t.id === activeId ? "page" : undefined}
                    onPointerDown={(e) => startTableDrag(e, t.id)}
                    onClick={() => {
                      if (suppressTableClick.current) return;
                      setActiveId(t.id);
                      setSelection(single(0, 0));
                    }}
                    onDoubleClick={() => setRenamingId(t.id)}
                    title="ダブルクリックで名前を変更。ドラッグで並べ替え"
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setTableMenu({ tableId: t.id, x: e.clientX, y: e.clientY });
                    }}
                    onKeyDown={(e) => {
                      // ⌘C：テーブルをまるごとコピーする
                      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "c") {
                        e.preventDefault();
                        copyTableToClipboard(t);
                        return;
                      }
                      // キーボードでも開ける（メニューキー、Shift+F10）
                      if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
                      e.preventDefault();
                      const box = e.currentTarget.getBoundingClientRect();
                      setTableMenu({ tableId: t.id, x: box.left + 16, y: box.bottom });
                    }}
                  >
                    <span className="table-name">{t.name}</span>
                    {t.readOnly && (
                      <span className="table-lock" title="読み取り専用" aria-label="読み取り専用" data-testid="table-lock">
                        <LockIcon size={12} />
                      </span>
                    )}
                  </button>
                ),
              )
            )}
          </nav>
          </div>
          <section className="constant-list" aria-label="定数">
            <div className="sidebar-heading">
              <h2>定数</h2>
              <button
                type="button"
                className="btn icon add-constant"
                aria-label="新しい定数"
                title="新しい定数（数式で {名前} と書いて使う値）"
                disabled={!ready || busy !== null}
                onClick={() => void addConstant()}
              >
                <PlusIcon size={14} />
              </button>
            </div>
            {workbook.constants.map((c) => (
              <button
                key={c.id}
                type="button"
                data-constant-id={c.id}
                className={`constant-item${openedConstant?.id === c.id ? " active" : ""}`}
                title={c.memo || `数式では {${c.name}} と書きます`}
                onClick={() => openConstant(c.id)}
              >
                <span className="constant-name">{c.name}</span>
                <span className="constant-value">{c.display === "" ? "（空）" : c.display}</span>
              </button>
            ))}
          </section>
        </aside>
        <main
          className={`main${dragging ? " dragging" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <div className="table-body">
            <div className="grid-area">
              <GridHost table={activeTable} transposed={transposed} actions={gridActions} onFrame={onFrame} onReady={onReady} />
              {findBar && activeTable && engine && (
                <FindBar
                  key="find"
                  engine={engine}
                  table={activeTable}
                  grid={getGrid}
                  initialReplace={findBar.replace}
                  readOnly={lockMessage}
                  handleRef={findRef}
                  commitEdit={() => grid.current?.commitEdit() ?? Promise.resolve(true)}
                  onReplaced={(r, all) => {
                    apply(r.workbook);
                    const errors: string[] = [];
                    if (r.rejected > 0) errors.push(`${nf.format(r.rejected)}セルは型に合わないため置換しませんでした（${r.firstError ?? ""}）`);
                    if (r.tooLong > 0) errors.push(tooLongMessage(r.tooLong, r.firstTooLong, "置換"));
                    if (errors.length > 0) setError(errors.join("。"));
                    if (all) setNotice(r.applied > 0 ? `${nf.format(r.applied)}セルを置換しました` : "置換したセルはありません");
                    else if (r.applied > 0) setNotice("1セルを置換しました");
                  }}
                  onError={setError}
                  confirm={setConfirm}
                  onClose={closeFind}
                />
              )}
              {typeMenu && activeTable && panelOps && (() => {
                const column = activeTable.columns.find((c) => c.id === typeMenu.columnId);
                if (!column) return null;
                return (
                  <TypeMenu
                    key={`${activeTable.id}/${column.id}`}
                    column={column}
                    undecided={activeTable.undecided.includes(column.id)}
                    anchor={typeMenu.anchor}
                    ops={panelOps}
                    onClose={closeTypeMenu}
                    onFormula={() => {
                      const col = activeTable.columns.indexOf(column);
                      if (col >= 0) openFormulaEditor(col);
                    }}
                  />
                );
              })()}
              {filterOpen && activeTable && engine && (() => {
                const column = activeTable.columns.find((c) => c.id === filterOpen.columnId);
                if (!column) return null;
                return (
                  <FilterPopover
                    key={`${activeTable.id}/${column.id}`}
                    column={column}
                    current={activeTable.filter?.conditions.find((f) => f.columnId === column.id)?.condition ?? null}
                    anchor={filterOpen.anchor}
                    loadValues={loadFilterValues(activeTable.id, column.id)}
                    apply={(condition) => setFilter(column.id, condition)}
                    onClose={closeFilter}
                  />
                );
              })()}
              {!activeTable && !busy && status.kind !== "connecting" && (
                <p className="empty-message">左の一覧の「＋」でテーブルを足してください。CSV・TSV・Excel や INOSHIKA のファイルは「開く」から開くか、ここにドロップすると開けます</p>
              )}
              {busy && (
                <div className="loading" role="status" aria-label="読み込みの状況">
                  <div>
                    {busy.label}
                    {progress !== null && ` ${progress}%`}
                  </div>
                  {progress !== null && <progress max={100} value={progress} aria-label="読み込みの進み具合" />}
                </div>
              )}
            </div>
            {textPanelOpen && activeTable && engine && (
              <TextPanel
                ref={textPanel}
                table={activeTable}
                row={Math.min(selection.anchor.row, activeTable.rowCount)}
                col={activeCol}
                loadText={loadCellText}
                save={saveCellText}
                draft={textDraft}
                focusRequest={textPanelFocus}
                onDone={() => grid.current?.focus()}
                onClose={() => void toggleTextPanel()}
                width={textPanelWidth}
                onResize={setTextPanelWidth}
              />
            )}
            {openedConstant && constantOps && (
              <ConstantPanel
                constant={openedConstant}
                ops={constantOps}
                focusRequest={constantFocus}
                onClose={() => {
                  setSidePanel(null);
                  grid.current?.focus();
                }}
              />
            )}
            {panelOpen && activeTable && panelOps && (
              <ColumnPanel
                table={activeTable}
                colIndex={activeCol}
                ops={panelOps}
                focusRequest={panelFocus}
                formulaRequest={formulaRequest}
                summaryFormulaRequest={summaryFormulaRequest}
                onFormulaGuide={() => setHelp("formula")}
                onColumnPicker={setColumnPicker}
                constants={workbook.constants}
                onClose={() => {
                  setPanelOpen(false);
                  grid.current?.focus();
                }}
              />
            )}
          </div>
        </main>
      </div>
      <footer className="statusbar">
        {activeTable &&
          (activeTable.filter ? (
            <span className="statusbar-filter" data-testid="table-size">
              <FilterIcon size={13} />
              {nf.format(activeTable.rowCount)} / {nf.format(activeTable.filter.totalRows)}行を表示 × {nf.format(activeTable.columns.length)}列
              <button type="button" className="statusbar-link" data-testid="filter-clear-all" onClick={() => void clearFilter()}>
                すべて表示
              </button>
            </span>
          ) : (
            <span data-testid="table-size">
              {nf.format(activeTable.rowCount)}行 × {nf.format(activeTable.columns.length)}列
            </span>
          ))}
        {activeTable?.readOnly && (
          <span className="statusbar-readonly" data-testid="read-only">
            <LockIcon size={13} />
            読み取り専用
            <button type="button" className="statusbar-link" onClick={() => void toggleReadOnly(activeTable)}>
              解除
            </button>
          </span>
        )}
        {activeTable?.filter && (activeTable.filter.stale > 0 || activeTable.filter.outdated) && (
          <span className="statusbar-filter-stale" data-testid="filter-stale">
            {activeTable.filter.stale > 0
              ? `条件に合わない行が${nf.format(activeTable.filter.stale)}行あります`
              : "条件が変わりました"}
            <button type="button" className="statusbar-link" data-testid="filter-reapply" onClick={() => void reapplyFilter()}>
              絞り込み直す
            </button>
          </span>
        )}
        {activeTable && selectedCells > 1 && range && (
          <span data-testid="selection-size">
            選択：{nf.format(range.rowEnd - range.rowStart)}行 × {nf.format(range.colEnd - range.colStart)}列
          </span>
        )}
        {/* エラーは知らせと同じ並びに出す（表の上に帯を出すと、表が下へずれるため）。閉じるまで残す */}
        {error && (
          <span className="statusbar-error" role="alert" data-testid="error">
            <span className="statusbar-error-text" title={error}>
              {error}
            </span>
            <button type="button" className="statusbar-error-close" aria-label="エラーを閉じる" title="エラーを閉じる" onClick={() => setError(null)}>
              <CloseIcon size={12} />
            </button>
          </span>
        )}
        {notice && (
          <span className="notice" role="status" data-testid="notice" title={notice}>
            {notice}
          </span>
        )}
        {loadSeconds !== null && (
          <span data-testid="load-time" data-seconds={loadSeconds.toFixed(3)}>
            読み込み：{loadSeconds.toFixed(1)}秒
          </span>
        )}
        <span className="spacer" />
        {/* ふだん（準備完了）は何も出さない。起動中とエラーのときだけ出す */}
        <span role="status" data-engine-status={status.kind} className={status.kind === "failed" ? "engine-error" : undefined}>
          {status.kind === "connecting" ? "計算エンジン：起動中…" : status.kind === "failed" ? `計算エンジン：エラー（${status.message}）` : ""}
        </span>
        {/* Excel と同じく右下に置く */}
        <ZoomControl zoom={zoom} onChange={(z) => grid.current?.setZoom(z)} />
      </footer>

      {confirm && <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />}
      {unsavedAsk && (
        <UnsavedDialog
          bookName={book.name}
          onSave={() => answerUnsaved("save")}
          onDiscard={() => answerUnsaved("discard")}
          onCancel={() => answerUnsaved("cancel")}
        />
      )}
      {sortDialog && activeTable && (
        <SortDialog
          columns={activeTable.columns}
          initial={sortDialogInitial()}
          onSort={(keys) => void sortByKeys(keys)}
          onClose={() => setSortDialog(false)}
        />
      )}
      {help === "about" && <AboutDialog onClose={() => setHelp(null)} />}
      {help === "shortcuts" && <ShortcutsDialog onClose={() => setHelp(null)} />}
      {help === "formula" && <FormulaGuideDialog onClose={() => setHelp(null)} />}
      {paletteOpen && (
        <CommandPalette
          commands={commands.filter((c) => c.id !== "commandPalette")}
          onClose={() => {
            setPaletteOpen(false);
            grid.current?.focus();
          }}
        />
      )}
      {renamingColumn && activeTable?.columns.some((c) => c.id === renamingColumn) && (
        <ColumnNameEditor
          key={renamingColumn}
          name={activeTable.columns.find((c) => c.id === renamingColumn)!.name}
          locate={() => {
            const col = activeTable.columns.findIndex((c) => c.id === renamingColumn);
            return col < 0 ? null : (grid.current?.columnNameRect(col) ?? null);
          }}
          onDone={(name, backToGrid) => void finishColumnRename(renamingColumn, name, backToGrid)}
        />
      )}
      {menu && activeTable && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={menu.kind === "row" ? "行のメニュー" : menu.kind === "column" ? "列のメニュー" : "セルのメニュー"}
          items={menuItems(menu.kind)}
          onClose={closeMenu}
        />
      )}
      {summaryMenu && (
        <ContextMenu
          x={summaryMenu.x}
          y={summaryMenu.y}
          label="集計のメニュー"
          items={summaryMenuItems(summaryMenu.columnId)}
          onClose={() => {
            setSummaryMenu(null);
            grid.current?.focus();
          }}
        />
      )}
      {quickMenu && (
        <ContextMenu
          x={quickMenu.x}
          y={quickMenu.y}
          label="クイックアクセスツールバーのメニュー"
          items={quickMenuItems(quickMenu)}
          onClose={() => setQuickMenu(null)}
        />
      )}
      {tableMenu && (
        <ContextMenu
          x={tableMenu.x}
          y={tableMenu.y}
          label="テーブルのメニュー"
          items={[
            { kind: "item", label: "名前を変更", onSelect: () => setRenamingId(tableMenu.tableId) },
            { kind: "item", label: "テーブルをコピー", onSelect: () => void duplicateTable(tableMenu.tableId) },
            {
              kind: "item",
              label: tables.find((t) => t.id === tableMenu.tableId)?.readOnly ? "読み取り専用を解除" : "読み取り専用にする",
              onSelect: () => void toggleReadOnly(tables.find((t) => t.id === tableMenu.tableId) ?? null),
            },
            { kind: "separator" },
            ...(() => {
              const index = tables.findIndex((t) => t.id === tableMenu.tableId);
              return [
                { kind: "item" as const, label: "上へ移動", disabled: index <= 0, onSelect: () => void moveTable(tableMenu.tableId, index - 1) },
                { kind: "item" as const, label: "下へ移動", disabled: index >= tables.length - 1, onSelect: () => void moveTable(tableMenu.tableId, index + 1) },
              ];
            })(),
            { kind: "separator" },
            {
              kind: "item",
              label: "テーブルを削除",
              danger: true,
              onSelect: () => deleteTable(tables.find((t) => t.id === tableMenu.tableId) ?? null),
            },
          ]}
          onClose={closeTableMenu}
        />
      )}
    </div>
  );
}

/** リボンのまとまり。ボタンを横に並べ、下にまとまりの名前を出す */
function RibbonGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="ribbon-group" role="group" aria-label={label}>
      <div className="ribbon-buttons">{children}</div>
      <div className="ribbon-group-label" aria-hidden="true">
        {label}
      </div>
    </div>
  );
}

type RibbonTab = "file" | "home" | "insert" | "view" | "help";

/** クイックアクセスツールバーに入れられる操作（リボンのボタンの id。ダウンロードとテーマのスイッチは作りが違うので入れない） */
const RIBBON_ITEM_IDS = new Set([
  "newBook", "open", "save", "saveAs", "undo", "redo", "paste", "cut", "copy", "find",
  "deleteRows", "deleteColumns", "sortMulti", "columnSettings", "newTable", "addRowsAbove", "addRows",
  "addColumnsLeft", "addColumns", "addFormulaColumn", "zoomIn", "zoomOut", "zoomReset", "hideRepeats", "hideRepeatsAll", "thousands", "transpose",
  "textPanel", "rowStripes", "columnStripes", "readOnly", "about", "formulaGuide", "shortcutList", "commandPalette", "github",
]);

const RIBBON_TAB_IDS: readonly RibbonTab[] = ["file", "home", "insert", "view", "help"];
/** リボンのタブ（名前は今の言語で） */
const ribbonTabs = () => RIBBON_TAB_IDS.map((id) => ({ id, label: msg.ribbon.tabs[id] }));

/**
 * リボン。上にタブ（ファイル・ホーム・挿入・表示）を並べ、選んだタブのボタンだけを下に出す。
 * タブは ←→ で移り、Home・End で端へ（選ぶとすぐ切り替わる）。
 * 隠しているとき（collapsed）はタブの行だけを出し、タブを押すとそのタブのボタンを表の上に重ねて一時的に出す
 * （ボタンを押す・外を押す・Esc で、また隠れる。表は動かない）。タブのダブルクリックと右端の ∧∨ のボタンで、隠す・戻すを切り替える
 */
function Ribbon({
  tab,
  onTab,
  collapsed,
  onToggleCollapsed,
  onContextMenu,
  children,
}: {
  tab: RibbonTab;
  onTab: (tab: RibbonTab) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onContextMenu: (e: React.MouseEvent<HTMLElement>) => void;
  children: ReactNode;
}) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const area = useRef<HTMLDivElement>(null);
  const tabRow = useRef<HTMLDivElement>(null);
  /** 隠しているときに、重ねて出しているか */
  const [peek, setPeek] = useState(false);
  const shown = !collapsed || peek;
  useEffect(() => {
    if (!collapsed) setPeek(false);
  }, [collapsed]);
  // 重ねて出しているあいだ：外を押すか Esc で隠す
  useEffect(() => {
    if (!peek) return;
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (area.current?.contains(t) || tabRow.current?.contains(t)) return;
      // 右クリックのメニュー（クイックアクセスツールバーに追加など）の中は除く
      if ((t as HTMLElement).closest?.("[role=menu]")) return;
      setPeek(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setPeek(false);
      tabs.current[RIBBON_TAB_IDS.findIndex((t) => t === tab)]?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [peek, tab]);
  const choose = (next: RibbonTab) => {
    if (collapsed) setPeek(next === tab ? !peek : true);
    onTab(next);
  };
  const move = (index: number) => {
    const next = (index + RIBBON_TAB_IDS.length) % RIBBON_TAB_IDS.length;
    onTab(RIBBON_TAB_IDS[next]!);
    tabs.current[next]?.focus();
  };
  const current = RIBBON_TAB_IDS.findIndex((t) => t === tab);
  const toggleLabel = collapsed ? "リボンを表示" : "リボンを隠す";
  return (
    <>
      <div className="ribbon-tabs" ref={tabRow}>
        <div className="ribbon-tab-list" role="tablist" aria-label="リボンのタブ">
          {ribbonTabs().map((t, i) => (
            <button
              key={t.id}
              ref={(el) => {
                tabs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`ribbon-tab-${t.id}`}
              aria-selected={t.id === tab}
              aria-controls="ribbon-panel"
              tabIndex={t.id === tab ? 0 : -1}
              className={`ribbon-tab${t.id === tab && shown ? " active" : ""}`}
              onClick={() => choose(t.id)}
              onDoubleClick={onToggleCollapsed}
              onKeyDown={(e) => {
                const to = { ArrowRight: current + 1, ArrowLeft: current - 1, Home: 0, End: RIBBON_TAB_IDS.length - 1 }[e.key];
                if (to === undefined) return;
                e.preventDefault();
                move(to);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <button
          type="button"
          className="ribbon-collapse"
          aria-label={toggleLabel}
          aria-expanded={!collapsed}
          title={`${toggleLabel}（${formatShortcut(SHORTCUTS.toggleRibbon)}）`}
          onClick={onToggleCollapsed}
        >
          {collapsed ? <ChevronDownIcon size={16} /> : <ChevronUpIcon size={16} />}
        </button>
      </div>
      <div className={`ribbon-area${collapsed ? " collapsed" : ""}`} ref={area}>
        <div
          id="ribbon-panel"
          className={`ribbon${collapsed ? " overlay" : ""}`}
          role="tabpanel"
          aria-labelledby={`ribbon-tab-${tab}`}
          hidden={!shown}
          onContextMenu={onContextMenu}
          onClick={(e) => {
            // 重ねて出しているときは、ボタンを押したら隠す（メニューを開くボタンは除く）
            const button = (e.target as HTMLElement).closest("button");
            if (collapsed && button && !button.hasAttribute("aria-haspopup")) setPeek(false);
          }}
        >
          <div className="ribbon-toolbar" role="toolbar" aria-label="メニュー">
            {children}
          </div>
        </div>
      </div>
    </>
  );
}

/** 右下の表示倍率。「−」「＋」で10%ずつ、つまみで自由に変える。倍率を押すと100%に戻す */
function ZoomControl({ zoom, onChange }: { zoom: number; onChange: (zoom: number) => void }) {
  const percent = Math.round(zoom * 100);
  const step = (dir: 1 | -1) => onChange(stepZoom(zoom, dir));
  return (
    <div className="zoom-control" role="group" aria-label="表示倍率">
      <button type="button" className="btn" aria-label="縮小" title={withShortcut("縮小", "zoomOut")} disabled={zoom <= ZOOM_MIN} onClick={() => step(-1)}>
        <MinusIcon size={14} />
      </button>
      <input
        type="range"
        aria-label="表示倍率"
        aria-valuetext={`${percent}%`}
        min={ZOOM_MIN * 100}
        max={ZOOM_MAX * 100}
        step={10}
        value={percent}
        onChange={(e) => onChange(Number(e.target.value) / 100)}
      />
      <button type="button" className="btn" aria-label="拡大" title={withShortcut("拡大", "zoomIn")} disabled={zoom >= ZOOM_MAX} onClick={() => step(1)}>
        <PlusIcon size={14} />
      </button>
      <button type="button" className="btn zoom-value" title={withShortcut("100%に戻す", "zoomReset")} data-testid="zoom-value" onClick={() => onChange(1)}>
        {percent}%
      </button>
    </div>
  );
}

type NameRect = { left: number; top: number; width: number; height: number; zoom: number };

/**
 * 列の見出しの上に重ねて出す、列名の入力欄。Enter で決め、Esc でやめる。ほかを押すと（フォーカスが外れると）決める。
 * 表をスクロールしても列名の上にあるよう、描くたびに位置を取り直す。列が見えなくなったら決めて閉じる
 */
function ColumnNameEditor({ name, locate, onDone }: { name: string; locate: () => NameRect | null; onDone: (name: string | null, backToGrid: boolean) => void }) {
  const [value, setValue] = useState(name);
  const [rect, setRect] = useState<NameRect | null>(() => locate());
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const valueRef = useRef(value);
  valueRef.current = value;
  const finish = (result: string | null, backToGrid: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(result, backToGrid);
  };
  const locateRef = useRef(locate);
  locateRef.current = locate;
  const finishRef = useRef(finish);
  finishRef.current = finish;
  useEffect(() => {
    // メニューやパレットを閉じたあとに表へフォーカスが戻るので、そのあとで入力欄へ移す
    input.current?.focus();
    input.current?.select();
    let frame = 0;
    const follow = () => {
      const next = locateRef.current();
      if (!next) {
        finishRef.current(valueRef.current, false);
        return;
      }
      setRect((prev) =>
        prev && prev.left === next.left && prev.top === next.top && prev.width === next.width && prev.zoom === next.zoom ? prev : next,
      );
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, []);
  if (!rect) return null;
  return (
    <input
      ref={input}
      className="column-name-input"
      aria-label="列名の変更"
      value={value}
      style={{
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        fontSize: 13 * rect.zoom,
        paddingInline: 9 * rect.zoom,
        // 列の型によらず、いつも左揃え（見出しの列名も左揃えで描いている。数値の列で右揃えだと打ちにくかった）
        textAlign: "left",
      }}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(value, false)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          finish(value, true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finish(null, true);
        }
      }}
    />
  );
}

function TableNameEditor({ name, active, onDone }: { name: string; active: boolean; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(name);
  const done = useRef(false);
  const finish = (result: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(result === null || result.trim() === "" || result === name ? null : result);
  };
  return (
    <input
      className={`table-item-input${active ? " active" : ""}`}
      aria-label="テーブル名の変更"
      value={value}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(value)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") finish(value);
        if (e.key === "Escape") finish(null);
      }}
    />
  );
}

