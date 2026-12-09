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
  SortDescendingIcon,
  FilterIcon,
  FilterOffIcon,
} from "./icons";
import type { BookInfo, CellRange, FileFormat, FilterCondition, RenamedName, SaveStatus, SummaryResult, TableInfo, WorkbookInfo } from "../shared/protocol";
import { nothingToSave as nothingToSaveMessage, TABLE_COPY_WARN_ROWS } from "../shared/protocol";
import { summaryKindsFor, summaryLabel, type ColumnType, type SummaryKind } from "../shared/schema";
import { ZOOM_MAX, ZOOM_MIN, clampZoom, type ContextMenuKind, type FrameInfo, type GridActions, type GridView, type Selection } from "../grid/GridView";
import { single } from "../grid/selection";
import { ConstantPanel, type ConstantOps } from "./ConstantPanel";
import { ColumnPanel, type PanelOps } from "./ColumnPanel";
import { formulaCellMessage } from "../shared/formulaMessages";
import { readOnlyMessage } from "../shared/readOnly";
import { colorSchemeLabel, applyColorSchemeToPage, loadColorScheme, saveColorScheme, type ColorScheme } from "./colorScheme";
import { TEXT_PANEL_DEFAULT_WIDTH, TextPanel, type TextPanelHandle } from "./TextPanel";
import { EngineClient } from "./engineClient";
import { GridHost } from "./GridHost";
import { ConfirmDialog, type ConfirmRequest } from "./Modal";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { CommandPalette, type Command } from "./CommandPalette";
import { IS_MAC, SHORTCUTS, formatShortcut, matchesShortcut, withShortcut } from "./shortcuts";
import { QuickAccessBar, RibbonCommand, ribbonContextMenu, type QuickAccessMenuOpener, type RibbonItem } from "./RibbonButtons";
import {
  quickAccessFull,
  addQuickAccess,
  loadQuickAccess,
  loadRibbonCollapsed,
  moveQuickAccess,
  removeQuickAccess,
  saveQuickAccess,
  saveRibbonCollapsed,
} from "./quickAccess";
import { BookNameDialog, UnsavedDialog } from "./BookDialogs";
import { DownloadMenu, type DownloadFormat } from "./DownloadMenu";
import { AboutDialog, FormulaGuideDialog, ShortcutsDialog } from "./HelpDialogs";
import { SortDialog } from "./SortDialog";
import { LOCALES, locale, msg, setLocale, type Locale } from "../shared/i18n";
import { applyLocaleToPage, saveLocale } from "./localeChoice";
import { LocaleMenu } from "./LocaleMenu";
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
/** 保存していない変更があるときの答え */
type UnsavedChoice = "save" | "discard" | "cancel";

/** 読み込みを始めてから、表の見えている範囲がすべて描けるまでの時間を測る */
type LoadTiming = { tableId: string; startedAt: number };

const nf = new Intl.NumberFormat("ja-JP");
const EMPTY_WORKBOOK: WorkbookInfo = { tables: [], constants: [], undoLabel: null, redoLabel: null, blank: true };

const saveLabel = (status: SaveStatus): string => (status === "saved" ? msg.app.saved : msg.app.unsaved);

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

/** 終わったときの知らせに、Excel 形式に書き出すとき Excel の決まりに合わせて変えた名前の知らせを足す（なければそのまま） */
function withRenamed(done: string, renamed: readonly RenamedName[]): string {
  if (renamed.length === 0) return done;
  const shown = renamed.slice(0, 3).map((r) => (r.kind === "sheet" ? msg.app.renamedSheet(r.from, r.to) : msg.app.renamedTable(r.from, r.to)));
  const more = renamed.length > 3 ? msg.app.renamedMore(renamed.length - 3) : "";
  return msg.app.sentences(done, msg.app.renamedNotice(shown.join(msg.app.listSeparator) + more));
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
const tooLongMessage = (count: number, first: string | null, what: "paste" | "replace") =>
  (what === "paste" ? msg.app.tooLongPaste : msg.app.tooLongReplace)(nf.format(count), nf.format(MAX_TEXT_LENGTH), first ?? "");

/** 2つ以上なら数（「3行を削除」の 3）。1つなら null（「行を削除」） */
const many = (n: number): string | null => (n > 1 ? nf.format(n) : null);
/** 検索の欄の中でも使える操作 */
const FIND_COMMANDS: ReadonlySet<string> = new Set(["find", "replace", "findNext", "findPrevious"]);

/** ソースコードを公開している GitHub のページ */
const GITHUB_URL = "https://github.com/tomy5/inoshika";
/** 行と列を入れ替えた表示（読み取りのみ）で、値を変える操作をしようとしたときの理由と戻し方 */
const transposedMessage = (): string => msg.app.transposed;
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
const savingMessage = (): string => msg.app.saving;
const switchingMessage = (): string => msg.app.switching;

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
  /** 開いているブック（名前は、開いたファイルか、保存したファイルの名前。新しいブックは名前が付いていない） */
  const [book, setBook] = useState<BookInfo>({ name: "", named: false });
  /** 名前のないブックをダウンロードする前に、名前を聞いているところ（null は名前を付けずにやめた） */
  const [nameAsk, setNameAsk] = useState<{ resolve: (name: string | null) => void } | null>(null);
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
  const lockMessage = transposed ? transposedMessage() : activeTable?.readOnly ? readOnlyMessage(activeTable.name) : null;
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
    if (switching.current) return setError(switchingMessage());
    try {
      const r = await engine.request({ type: "undo" });
      apply(r.workbook);
      setNotice(r.label ? msg.app.undone(r.label) : null);
    } catch (e) {
      fail(e);
    }
  }, [engine, apply, fail]);

  const redo = useCallback(async () => {
    if (!engine) return;
    if (switching.current) return setError(switchingMessage());
    try {
      const r = await engine.request({ type: "redo" });
      apply(r.workbook);
      setNotice(r.label ? msg.app.redone(r.label) : null);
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
              <p>{msg.app.sentenceEnd(message)}</p>
              <p>{msg.app.truncateNote(MAX_TEXT_LENGTH.toLocaleString("ja-JP"))}</p>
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
          title: msg.app.overwriteTitle(target.name),
          message:
            format === "xlsx" ? (
              <>
                <p>{msg.app.overwriteXlsx}</p>
                {otherFont && (
                  <p>
                    {msg.app.overwriteFont(otherFont, recommendedFontName())}
                  </p>
                )}
              </>
            ) : (
              <p>
                {msg.app.overwriteText(FORMAT_LABELS[format])}
              </p>
            ),
          confirmLabel: msg.app.overwrite,
        });
        if (!ok) return false;
      }
      if (!isNew && target.lastModified !== null) {
        const now = await lastModifiedOf(handle);
        if (now !== null && now !== target.lastModified) {
          const ok = await askConfirm({
            title: msg.app.overwriteTitle(target.name),
            message: <p>{msg.app.changedOutside}</p>,
            confirmLabel: msg.app.overwrite,
            danger: true,
          });
          if (!ok) return false;
        }
      }
      // 保存は裏で行う：表の真ん中には何も出さず、上の帯に「保存中… 45%」と出す（上書き保存も名前を付けて保存も）
      const busyView = headerProgress(msg.app.savingProgress);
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
          setNotice(withRenamed(msg.app.savedTo(handle.name), r.renamed));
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
      setError(msg.app.badExtension(handle.name));
      return false;
    }
    return writeBook({ handle, name: handle.name, format, lastModified: null, overwriteChecked: true, font: fileTargetRef.current?.font ?? null }, true);
  }, [writeBook, fail]);

  /**
   * ブックに名前が付いていなければ、ダウンロードの前に名前を聞いて付ける（ファイルの名前になり、上の帯にも出す）。
   * 名前を付けずにやめたら false
   */
  const ensureBookName = useCallback(async (): Promise<boolean> => {
    if (!engine) return false;
    if (bookRef.current.named) return true;
    const name = await new Promise<string | null>((resolve) => setNameAsk({ resolve }));
    setNameAsk(null);
    if (name === null) return false;
    const r = await engine.request({ type: "setBookName", name });
    bookRef.current = r.book;
    setBook(r.book);
    return r.book.named;
  }, [engine]);

  /**
   * 手元のファイルに保存できないブラウザ（Safari・Firefox）の保存：INOSHIKA 形式（.ishk）のファイルをダウンロードする。
   * ダウンロードできたかはページからは分からないので、作って渡せたら保存済みにする
   */
  const downloadBook = useCallback(async (): Promise<boolean> => {
    if (!engine) return false;
    if (!(await ensureBookName())) return false;
    const busyView = headerProgress(msg.app.savingProgress);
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
      setNotice(withRenamed(msg.app.downloaded(fileName), r.renamed));
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      busyView.done();
    }
  }, [engine, fail, headerProgress, ensureBookName]);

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
      setError(msg.app.invalidEditSave);
      return false;
    }
    if (blankRef.current) {
      setNotice(msg.app.labeled(msg.commands.save, nothingToSaveMessage()));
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
      setError(msg.app.invalidEditSave);
      return false;
    }
    if (blankRef.current) {
      setNotice(msg.app.labeled(msg.commands.saveAs, nothingToSaveMessage()));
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
  /** 言語を変える。選んだあとは言語の一覧からフォーカスを外し、表に戻す（ほかのリボンの操作と同じ。2026-12-10 に開発者が決めた） */
  const changeLocale = async (next: Locale) => {
    if (next === uiLocale) return grid.current?.focus();
    try {
      await setLocale(next);
      await engine?.request({ type: "setLocale", locale: next });
    } catch (e) {
      fail(e);
      return;
    } finally {
      grid.current?.focus();
    }
    saveLocale(next);
    applyLocaleToPage(next);
    grid.current?.applyLabels();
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
    // 名前のないブック（新しいブック）は、アプリの名前だけ
    document.title = book.named ? `${book.name} - INOSHIKA` : "INOSHIKA";
  }, [book.name, book.named]);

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
        setError(msg.app.invalidEditDownload);
        return;
      }
      const tableId = activeId;
      const table = format === "csv" || format === "tsv";
      if (table && !tableId) {
        setError(msg.app.noTableFor(format.toUpperCase()));
        return;
      }
      // ブック全体のファイルは、ブックの名前がファイルの名前になる（CSV・TSV はテーブルの名前）
      if (!table && !(await ensureBookName())) return;
      // 表の真ん中には出さず、上の帯に「書き出し中… 45%」と出す（ブックのダウンロードは「保存中…」）
      const busyView = headerProgress(table || format === "xlsx" ? msg.app.exportingProgress : msg.app.savingProgress);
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
        setNotice(withRenamed(msg.app.downloaded(r.fileName), renamed));
      } catch (e) {
        fail(e);
      } finally {
        busyView.done();
      }
    },
    [engine, activeId, fail, headerProgress, ensureBookName],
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
        if (!FIND_COMMANDS.has(command.id)) return;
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
      setError(savingMessage());
      return;
    }
    const excel = isExcelFile(file);
    const csv = !excel && isCsvFile(file);
    if (!csv && !excel && !isIshkFile(file)) {
      setError(
        /\.xlsb$/i.test(file.name)
          ? msg.app.cannotOpenXlsb(file.name)
          : msg.app.cannotOpen(file.name),
      );
      return;
    }
    if (grid.current && !(await grid.current.commitEdit())) {
      setError(msg.app.invalidEditOpen);
      return;
    }
    switching.current = true;
    if (!(await confirmDiscard())) {
      switching.current = false;
      return;
    }
    const startedAt = performance.now();
    const label = msg.app.opening(file.name);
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
        if (!(await askTruncate(msg.app.openTitle(file.name), r.message, msg.app.truncateOpen))) return;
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
      setNotice(r.notice ?? msg.app.opened(file.name));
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
      setError(savingMessage());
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
      if (!engine) throw new Error(msg.app.engineNotStarted);
      return engine;
    };
    /** ブックの切り替え中なら、表を変える操作を断って理由を出す */
    const blocked = () => {
      if (switching.current) setError(switchingMessage());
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
        if (switching.current) return { ok: false, message: switchingMessage() };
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
            setNotice((cut ? msg.app.cutCells : msg.app.copiedCells)(nf.format(cells)));
          })
          .catch((e: unknown) => setError(msg.app.clipboardWriteFailed(message(e))));
      },
      pasteCells: (tableId, row, col, values) => {
        if (blocked()) return;
        need()
          .request({ type: "pasteCells", tableId, row, col, values })
          .then((r) => {
            apply(r.workbook);
            const notes: string[] = [];
            if (r.rowsAdded > 0) notes.push(msg.app.rowsAdded(nf.format(r.rowsAdded)));
            if (r.columnsAdded > 0) notes.push(msg.app.columnsAdded(nf.format(r.columnsAdded)));
            if (r.typeNotice) notes.push(r.typeNotice);
            const errors: string[] = [];
            if (r.rejected > 0) errors.push(msg.app.pasteRejected(nf.format(r.rejected), r.firstError ?? ""));
            if (r.tooLong > 0) errors.push(tooLongMessage(r.tooLong, r.firstTooLong, "paste"));
            if (errors.length > 0) setError(errors.join(msg.handler.sentenceSeparator));
            setNotice([msg.app.pasted(nf.format(r.applied)), ...notes].reduce((a, b) => msg.app.sentences(a, b)));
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
      readOnlyBlocked: () => setNotice(lockRef.current ?? transposedMessage()),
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
        : { ok: false as const, message: msg.app.gridNotReady },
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
    setNotice(msg.app.sorted(sortLabel(named)));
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
    selectedCols === 0 ? msg.commands.reasons.moveColumnsSelect : dataRange!.colStart === 0 ? msg.commands.reasons.leftmost : null;
  const moveRightReason =
    selectedCols === 0 ? msg.commands.reasons.moveColumnsSelect : dataRange!.colEnd >= columnCount ? msg.commands.reasons.rightmost : null;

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
    const done = kind === "date" ? msg.app.insertedToday(now.date) : msg.app.insertedNow(now.datetime);
    setNotice(r.typeNotice ? msg.app.sentences(done, r.typeNotice) : done);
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
      if (switching.current) setError(switchingMessage());
      return;
    }
    try {
      let r = await engine.request({ type: "fillDown", tableId, range });
      if (!r.ok && "needOverwrite" in r) {
        const ok = await askConfirm({
          title: msg.commands.fillDown,
          message: <p>{msg.app.fillOverwrite(nf.format(r.needOverwrite))}</p>,
          confirmLabel: msg.app.fillConfirm,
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
      setNotice(msg.app.filled(nf.format(r.filled)));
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
      setError(msg.app.decodeFailed(nf.format(r.failed), r.firstFailed ?? ""));
    }
    if (r.decoded > 0) setNotice(msg.app.decoded(nf.format(r.decoded)));
    else if (r.failed === 0) setNotice(msg.app.nothingToDecode);
  };

  const pasteFromClipboard = () => {
    navigator.clipboard
      .readText()
      .then((text) => grid.current?.pasteText(text))
      .catch(() => setError(msg.app.clipboardReadFailed(`${MOD}V`)))
      .finally(() => grid.current?.focus());
  };

  /** 右クリックのメニュー。値を変えられないテーブルでは、見る・選ぶ・見た目を変える項目のほかは選べなくする */
  const menuItems = (kind: ContextMenuKind): MenuItem[] => {
    const items = allMenuItems(kind);
    if (!lockMessage) return items;
    const allowed = new Set([msg.commands.copy, msg.commands.filterByCell, msg.commands.filter, msg.app.clearFilterMenu, msg.commands.hideRepeats, msg.commands.showRepeats]);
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
          { kind: "item", label: msg.commands.renameColumn, disabled: activeCol >= (activeTable?.columns.length ?? 0), onSelect: () => startColumnRename.current(activeCol) },
          {
            kind: "item",
            label: activeTable?.columns[activeCol]?.hideRepeats ? msg.commands.showRepeats : msg.commands.hideRepeats,
            disabled: activeCol >= (activeTable?.columns.length ?? 0),
            onSelect: () => void toggleHideRepeats(),
          },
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
    setNotice(next ? msg.app.hidRepeatsAll : msg.app.shownRepeatsAll);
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
      { kind: "item", label: msg.app.summaryNone, checked: current === null && !formula, onSelect: () => chooseSummary(columnId, null) },
      { kind: "separator" },
      ...kinds.map((k): MenuItem => ({ kind: "item", label: summaryLabel(k, meta.type), detail: detail(k), checked: current === k, onSelect: () => chooseSummary(columnId, k) })),
      { kind: "separator" },
      {
        kind: "item",
        label: msg.app.summaryFormula,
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
      const label = msg.app.copyingTable(table.name);
      setBusy({ label, loaded: 0, total: 0 });
      const data = engine.request({ type: "copyTable", tableId: table.id }).then((r) => {
        if (!r.ok) throw new Error(r.message);
        return r;
      });
      writeClipboardTable(data)
        .then(async () => setNotice(msg.app.copiedTable(table.name, (await data).rows.toLocaleString("ja-JP"), `${MOD}V`)))
        .catch((e: unknown) => setError(msg.app.copyFailed(message(e))))
        .finally(() => setBusy(null));
    };
    if (rows <= TABLE_COPY_WARN_ROWS) {
      run();
      return;
    }
    setConfirm({
      title: msg.app.copyTableTitle,
      message: (
        <p>
          {msg.app.copyTableWarn(table.name, rows.toLocaleString("ja-JP"))}
        </p>
      ),
      confirmLabel: msg.app.copyTableConfirm,
      onConfirm: run,
    });
  };

  /** クリップボードの中身をテーブルとして貼る（左の一覧で ⌘V）。after のテーブルのすぐ下に置く */
  const pasteTableFromClipboard = (after: string | null, html: string, text: string) => {
    if (!engine) return;
    const label = msg.app.pasting;
    setBusy({ label, loaded: 0, total: 0 });
    const request = { type: "pasteTable", afterTableId: after, html, text } as const;
    engine
      .request(request)
      .then(async (first) => {
        let r = first;
        // 10万字を超えるセルがあれば、切り詰めて貼るか聞いてから頼み直す
        if (!r.ok && r.needTruncate) {
          setBusy(null);
          if (!(await askTruncate(msg.app.pasteTableTitle, r.message, msg.app.truncatePaste))) return;
          setBusy({ label, loaded: 0, total: 0 });
          r = await engine.request({ ...request, truncateLongText: true });
        }
        if (!r.ok) {
          setError(r.message);
          return;
        }
        apply(r.workbook, r.tableId);
        const name = r.workbook.tables.find((t) => t.id === r.tableId)?.name ?? "";
        setNotice(r.notice ? msg.app.sentences(msg.app.pastedTable(name), r.notice) : msg.app.pastedTable(name));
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
    if (r) setNotice(on ? msg.app.madeReadOnly(table.name) : msg.app.removedReadOnly(table.name));
  };

  const deleteTable = (table: TableInfo | null) => {
    if (!engine || !table) return;
    setConfirm({
      title: msg.app.deleteTableTitle,
      message: table.readOnly ? (
        <p>{msg.app.deleteReadOnlyTable(table.name)}</p>
      ) : (
        <p>{msg.app.deleteTableMessage(table.name)}</p>
      ),
      confirmLabel: msg.app.deleteConfirm,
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
    setNotice(next ? msg.app.transposedOn : msg.app.transposedOff);
    grid.current?.focus();
  };
  const closeFind = () => {
    setFindBar(null);
    grid.current?.focus();
  };
  const noBook = !ready || busy !== null ? msg.commands.reasons.loading : null;
  const noTable = !activeTable ? msg.commands.reasons.noTable : busy !== null ? msg.commands.reasons.loading : null;
  /** ブックのすべてが空なら、保存もダウンロードもしない */
  const nothingToSave = workbook.blank ? nothingToSaveMessage() : null;
  /** まっさらなブック（起動したときの新しいブックで、何も変えておらず、保存したこともない）では「新規」を使えない（同じものがもう1つできるだけなので） */
  const freshBook = startBook && save === "saved" && fileTarget === null && !downloaded ? msg.app.freshBook : null;
  const G = msg.commands.groups;
  const C = msg.commands;
  const WHY = msg.commands.reasons;
  const allCommands: Command[] = [
    { id: "open", group: G.book, label: C.open, keywords: C.openKeywords, shortcut: "open", disabledReason: noBook, run: () => chooseFile() },
    { id: "newBook", group: G.book, label: C.newBook, keywords: C.newBookKeywords, shortcut: "newBook", disabledReason: noBook ?? freshBook, run: newBook },
    {
      id: "save",
      group: G.book,
      label: C.save,
      keywords: C.saveKeywords,
      shortcut: "save",
      disabledReason: noBook ?? nothingToSave,
      run: () => void saveNow(),
    },
    {
      id: "saveAs",
      group: G.book,
      label: C.saveAs,
      keywords: C.saveAsKeywords,
      shortcut: "saveAs",
      disabledReason: noBook ?? nothingToSave,
      run: () => void saveAsNew(),
    },
    {
      id: "download",
      group: G.book,
      label: C.download,
      keywords: C.downloadKeywords,
      shortcut: "download",
      disabledReason: noBook ?? nothingToSave,
      run: () => {
        setRibbonTab("file");
        setDownloadOpen(true);
      },
    },
    { id: "downloadIshk", group: G.book, label: C.downloadIshk, keywords: C.downloadIshkKeywords, disabledReason: noBook ?? nothingToSave, run: () => void saveNow() },
    { id: "downloadXlsx", group: G.book, label: C.downloadXlsx, keywords: C.downloadXlsxKeywords, disabledReason: noBook ?? nothingToSave, run: () => void saveToFile("xlsx") },
    { id: "downloadCsv", group: G.book, label: C.downloadCsv, keywords: C.downloadCsvKeywords, disabledReason: noTable ?? nothingToSave, run: () => void saveToFile("csv") },
    { id: "downloadTsv", group: G.book, label: C.downloadTsv, keywords: C.downloadTsvKeywords, disabledReason: noTable ?? nothingToSave, run: () => void saveToFile("tsv") },
    {
      id: "undo",
      group: G.edit,
      label: workbook.undoLabel ? C.undoWith(workbook.undoLabel) : C.undo,
      keywords: C.undoKeywords,
      shortcut: "undo",
      disabledReason: busy !== null ? WHY.loading : workbook.undoLabel ? null : WHY.nothingToUndo,
      run: () => void undo(),
    },
    {
      id: "redo",
      group: G.edit,
      label: workbook.redoLabel ? C.redoWith(workbook.redoLabel) : C.redo,
      keywords: C.redoKeywords,
      shortcut: "redo",
      disabledReason: busy !== null ? WHY.loading : workbook.redoLabel ? null : WHY.nothingToRedo,
      run: () => void redo(),
    },
    { id: "cut", group: G.edit, label: C.cut, shortcut: "cut", disabledReason: noTable, run: () => grid.current?.copySelection(true) },
    { id: "copy", group: G.edit, label: C.copy, shortcut: "copy", disabledReason: noTable, run: () => grid.current?.copySelection(false) },
    { id: "paste", group: G.edit, label: C.paste, keywords: C.pasteKeywords, shortcut: "paste", disabledReason: noTable, run: pasteFromClipboard },
    {
      id: "decodeUrls",
      group: G.edit,
      label: C.decode,
      description: msg.commands.decodeDescription,
      keywords: C.decodeKeywords,
      disabledReason: noTable ?? (selectedRows > 0 && selectedCols > 0 ? null : WHY.decodeSelect),
      run: () => void decodeUrls(),
    },
    {
      id: "insertToday",
      group: G.edit,
      label: C.insertToday,
      keywords: C.insertTodayKeywords,
      shortcut: "insertToday",
      disabledReason: noTable,
      run: () => void insertNow("date"),
    },
    {
      id: "insertNow",
      group: G.edit,
      label: C.insertNow,
      keywords: C.insertNowKeywords,
      shortcut: "insertNow",
      disabledReason: noTable,
      run: () => void insertNow("datetime"),
    },
    {
      id: "fillDown",
      group: G.edit,
      label: C.fillDown,
      keywords: C.fillDownKeywords,
      shortcut: "fillDown",
      disabledReason: noTable ?? (selectedRows > 0 && selectedCols > 0 ? null : WHY.fillSelect),
      run: () => (activeTable && dataRange ? fillDown.current(activeTable.id, dataRange) : undefined),
    },
    { id: "addRows", group: G.row, label: C.addRows, keywords: C.addRowsKeywords, shortcut: "addRows", disabledReason: noTable, run: () => void insertRows(false) },
    { id: "addRowsAbove", group: G.row, label: C.addRowsAbove, keywords: C.addRowsKeywords, disabledReason: noTable, run: () => void insertRows(true) },
    {
      id: "deleteRows",
      group: G.row,
      label: msg.commands.deleteRows(many(selectedRows)),
      keywords: C.deleteRowsKeywords,
      shortcut: "deleteRows",
      disabledReason: noTable ?? (canDeleteRows ? null : WHY.deleteRowsSelect),
      run: deleteRows,
    },
    { id: "addColumns", group: G.column, label: C.addColumns, keywords: C.addColumnsKeywords, shortcut: "addColumns", disabledReason: noTable, run: () => void insertColumns(false) },
    { id: "addColumnsLeft", group: G.column, label: C.addColumnsLeft, keywords: C.addColumnsKeywords, disabledReason: noTable, run: () => void insertColumns(true) },
    {
      id: "addFormulaColumn",
      group: G.column,
      label: C.addFormulaColumn,
      keywords: C.addFormulaColumnKeywords,
      disabledReason: noTable,
      run: () => void insertColumns(false, "formula"),
    },
    {
      id: "deleteColumns",
      group: G.column,
      label: msg.commands.deleteColumns(many(selectedCols)),
      keywords: C.deleteColumnsKeywords,
      shortcut: "deleteColumns",
      disabledReason: noTable ?? (canDeleteColumns ? null : WHY.deleteColumnsSelect),
      run: () => deleteColumns(selectedColumnIds()),
    },
    {
      id: "moveColumnsLeft",
      group: G.column,
      label: C.moveColumnsLeft(many(selectedCols)),
      keywords: C.moveColumnsKeywords,
      shortcut: "moveColumnsLeft",
      disabledReason: noTable ?? moveLeftReason,
      run: () => moveSelectedColumns(-1),
    },
    {
      id: "moveColumnsRight",
      group: G.column,
      label: C.moveColumnsRight(many(selectedCols)),
      keywords: C.moveColumnsKeywords,
      shortcut: "moveColumnsRight",
      disabledReason: noTable ?? moveRightReason,
      run: () => moveSelectedColumns(1),
    },
    {
      id: "renameColumn",
      group: G.column,
      label: C.renameColumn,
      keywords: C.renameColumnKeywords,
      disabledReason: noTable ?? (activeCol >= (activeTable?.columns.length ?? 0) ? WHY.renameSelect : null),
      run: () => startColumnRename.current(activeCol),
    },
    {
      id: "hideRepeats",
      group: G.column,
      label: activeTable?.columns[activeCol]?.hideRepeats ? C.showRepeats : C.hideRepeats,
      keywords: C.hideRepeatsKeywords,
      disabledReason:
        noTable ?? (activeCol >= (activeTable?.columns.length ?? 0) ? WHY.hideRepeatsSelect : null),
      run: () => void toggleHideRepeats(),
    },
    {
      id: "thousands",
      group: G.column,
      label: activeTable?.columns[activeCol]?.format.thousands && activeTable?.columns[activeCol]?.type === "number" ? C.thousandsOff : C.thousandsOn,
      keywords: C.thousandsKeywords,
      disabledReason:
        noTable ??
        (activeTable?.columns[activeCol]?.type !== "number"
          ? WHY.thousandsNumberOnly
          : null),
      run: () => void toggleThousands(),
    },
    {
      id: "hideRepeatsAll",
      group: G.column,
      label: allHideRepeats ? C.showRepeatsAll : C.hideRepeatsAll,
      keywords: C.hideRepeatsAllKeywords,
      disabledReason: noTable,
      run: () => void toggleHideRepeatsAll(),
    },
    ...(["asc", "desc"] as const).map((direction) => ({
      id: direction === "asc" ? "sortAscending" : "sortDescending",
      group: G.sort,
      label: direction === "asc" ? C.sortAscending : C.sortDescending,
      keywords:
        direction === "asc" ? C.sortAscendingKeywords : C.sortDescendingKeywords,
      shortcut: direction === "asc" ? ("sortAscending" as const) : ("sortDescending" as const),
      disabledReason:
        noTable ??
        (activeCol >= (activeTable?.columns.length ?? 0) ? WHY.sortSelect : null),
      run: () => void sortRows(direction),
    })),
    {
      id: "sortMulti",
      group: G.sort,
      label: C.sortMulti,
      keywords: C.sortMultiKeywords,
      shortcut: "sortMulti",
      disabledReason: noTable ?? ((activeTable?.columns.length ?? 0) === 0 ? WHY.noColumnsToSort : null),
      run: () => openSortDialog(),
    },
    {
      id: "filter",
      group: G.filter,
      label: C.filter,
      keywords: C.filterKeywords,
      shortcut: "filter",
      disabledReason: noTable ?? (activeCol >= (activeTable?.columns.length ?? 0) ? nothingToFilter : null),
      run: () => openFilter(),
    },
    {
      id: "filterByCell",
      group: G.filter,
      label: C.filterByCell,
      keywords: C.filterByCellKeywords,
      disabledReason:
        noTable ??
        (activeCol >= (activeTable?.columns.length ?? 0) || selection.anchor.row >= (activeTable?.rowCount ?? 0)
          ? WHY.filterSelectCell
          : null),
      run: () => void filterByCell(),
    },
    {
      id: "clearFilter",
      group: G.filter,
      label: C.clearFilter,
      keywords: C.clearFilterKeywords,
      disabledReason: noTable ?? (activeTable?.filter ? null : WHY.notFiltered),
      run: () => void clearFilter(),
    },
    {
      id: "reapplyFilter",
      group: G.filter,
      label: C.reapplyFilter,
      keywords: C.reapplyFilterKeywords,
      disabledReason: noTable ?? (activeTable?.filter ? null : WHY.notFiltered),
      run: () => void reapplyFilter(),
    },
    {
      id: "find",
      group: G.find,
      label: C.find,
      keywords: C.findKeywords,
      shortcut: "find",
      disabledReason: noTable,
      run: () => openFind(false),
    },
    {
      id: "replace",
      group: G.find,
      label: C.replace,
      keywords: C.replaceKeywords,
      shortcut: "replace",
      disabledReason: noTable,
      run: () => openFind(true),
    },
    {
      id: "findNext",
      group: G.find,
      label: C.findNext,
      shortcut: "findNext",
      disabledReason: noTable,
      run: () => (findBar ? findRef.current?.step(1) : openFind(false)),
    },
    {
      id: "findPrevious",
      group: G.find,
      label: C.findPrevious,
      shortcut: "findPrevious",
      disabledReason: noTable,
      run: () => (findBar ? findRef.current?.step(-1) : openFind(false)),
    },
    {
      id: "columnSettings",
      group: G.column,
      label: panelOpen ? C.closeColumnSettings : C.columnSettings,
      keywords: C.columnSettingsKeywords,
      shortcut: "columnSettings",
      disabledReason: noTable,
      run: () => toggleColumnSettings(true),
    },
    { id: "newTable", group: G.table, label: C.newTable, keywords: C.newTableKeywords, shortcut: "newTable", disabledReason: noBook, run: () => void createTable() },
    {
      id: "previousTable",
      group: G.table,
      label: C.previousTable,
      keywords: C.previousTableKeywords,
      shortcut: "previousTable",
      disabledReason: tableIndex <= 0 ? WHY.noPreviousTable : null,
      run: () => showTable(tables[tableIndex - 1]!.id),
    },
    {
      id: "nextTable",
      group: G.table,
      label: C.nextTable,
      keywords: C.nextTableKeywords,
      shortcut: "nextTable",
      disabledReason: tableIndex < 0 || tableIndex >= tables.length - 1 ? WHY.noNextTable : null,
      run: () => showTable(tables[tableIndex + 1]!.id),
    },
    {
      id: "moveTableUp",
      group: G.table,
      label: C.moveTableUp,
      keywords: C.moveTableUpKeywords,
      shortcut: "moveTableUp",
      disabledReason: noTable ?? (tableIndex <= 0 ? WHY.topTable : null),
      run: () => {
        if (activeId) void moveTable(activeId, tableIndex - 1);
      },
    },
    {
      id: "moveTableDown",
      group: G.table,
      label: C.moveTableDown,
      keywords: C.moveTableDownKeywords,
      shortcut: "moveTableDown",
      disabledReason: noTable ?? (tableIndex >= tables.length - 1 ? WHY.bottomTable : null),
      run: () => {
        if (activeId) void moveTable(activeId, tableIndex + 1);
      },
    },
    { id: "renameTable", group: G.table, label: C.renameTable, keywords: C.renameTableKeywords, disabledReason: noTable, run: () => setRenamingId(activeId) },
    { id: "duplicateTable", group: G.table, label: C.duplicateTable, keywords: C.duplicateTableKeywords, disabledReason: noTable, run: () => activeId && void duplicateTable(activeId) },
    {
      id: "readOnly",
      group: G.table,
      label: activeTable?.readOnly ? C.readOnlyOff : C.readOnlyOn,
      keywords: C.readOnlyKeywords,
      disabledReason: noTable,
      run: () => void toggleReadOnly(activeTable),
    },
    { id: "deleteTable", group: G.table, label: C.deleteTable, keywords: C.deleteTableKeywords, disabledReason: noTable, run: () => deleteTable(activeTable) },
    ...tables.map(
      (t): Command => ({
        id: `table-${t.id}`,
        group: G.table,
        label: C.openTable(t.name),
        keywords: C.openTableKeywords,
        disabledReason: t.id === activeId ? WHY.alreadyOpen : null,
        run: () => showTable(t.id),
      }),
    ),
    { id: "about", group: G.help, label: C.about, keywords: C.aboutKeywords, run: () => setHelp("about") },
    {
      id: "github",
      group: G.help,
      label: C.github,
      keywords: C.githubKeywords,
      run: () => void window.open(GITHUB_URL, "_blank", "noopener"),
    },
    { id: "formulaGuide", group: G.help, label: C.formulaGuide, keywords: C.formulaGuideKeywords, run: () => setHelp("formula") },
    { id: "shortcutList", group: G.help, label: C.shortcutList, keywords: C.shortcutListKeywords, run: () => setHelp("shortcuts") },
    { id: "commandPalette", group: G.help, label: C.commandPalette, shortcut: "commandPalette", run: () => setPaletteOpen(true) },
    { id: "zoomIn", group: G.view, label: C.zoomIn, shortcut: "zoomIn", disabledReason: zoom >= ZOOM_MAX ? WHY.maxZoom : null, run: () => grid.current?.setZoom(stepZoom(zoom, 1)) },
    { id: "zoomOut", group: G.view, label: C.zoomOut, shortcut: "zoomOut", disabledReason: zoom <= ZOOM_MIN ? WHY.minZoom : null, run: () => grid.current?.setZoom(stepZoom(zoom, -1)) },
    { id: "zoomReset", group: G.view, label: C.zoomReset, shortcut: "zoomReset", run: () => grid.current?.setZoom(1) },
    {
      id: "colorScheme",
      group: G.view,
      label: msg.shell.themeSwitchTo(colorSchemeLabel(colorScheme === "dark" ? "light" : "dark")),
      shortcut: "toggleTheme",
      keywords: C.colorSchemeKeywords,
      disabledReason: null,
      run: toggleColorScheme,
    },
    {
      id: "textPanel",
      group: G.view,
      label: textPanelOpen ? C.textPanelClose : C.textPanelOpen,
      keywords: C.textPanelKeywords,
      shortcut: "textPanel",
      disabledReason: noTable,
      run: () => toggleTextPanel(),
    },
    {
      id: "toggleRibbon",
      group: G.view,
      label: ribbonCollapsed ? C.ribbonShow : C.ribbonHide,
      keywords: C.ribbonKeywords,
      shortcut: "toggleRibbon",
      disabledReason: null,
      run: toggleRibbon,
    },
    {
      id: "transpose",
      group: G.view,
      label: transposed ? C.transposeOff : C.transposeOn,
      keywords: C.transposeKeywords,
      shortcut: "transpose",
      disabledReason: noTable,
      run: toggleTranspose,
    },
    ...(["rows", "columns"] as const).map((kind) => {
      const on = kind === "rows" ? !!activeTable?.rowStripes : !!activeTable?.columnStripes;
      return {
        id: kind === "rows" ? "rowStripes" : "columnStripes",
        group: G.view,
        label: kind === "rows" ? (on ? C.rowStripesOff : C.rowStripesOn) : on ? C.columnStripesOff : C.columnStripesOn,
        keywords: kind === "rows" ? C.rowStripesKeywords : C.columnStripesKeywords,
        disabledReason: noTable,
        run: () => {
          if (engine && activeTable) void tableOp(engine.request({ type: "setStripes", tableId: activeTable.id, [kind]: !on }));
        },
      };
    }),
    {
      id: "chooseSummary",
      group: G.view,
      label: C.chooseSummary,
      keywords: C.chooseSummaryKeywords,
      disabledReason: noTable ?? (activeTable && !activeTable.columns[activeCol] ? WHY.summarySelect : null),
      run: () => openSummaryMenu(),
    },
  ];
  // 行と列を入れ替えた表示のあいだは、値などを変える操作を止める（ほかの理由で使えないときは、その理由のまま）
  // 読み取り専用のテーブルでも、値・行・列を変える操作を止める
  const viewCommands = transposed
    ? allCommands.map((c) => (TRANSPOSED_BLOCKED.has(c.id) && !c.disabledReason ? { ...c, disabledReason: transposedMessage() } : c))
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
      title: FILE_SAVE ? msg.ribbon.saveTitle : msg.ribbon.downloadIshkTitle,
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
    newTable: { command: cmd("newTable"), icon: NewTableIcon },
    addRowsAbove: { command: cmd("addRowsAbove"), icon: AddRowAboveIcon },
    addRows: { command: cmd("addRows"), icon: AddRowIcon },
    addColumnsLeft: { command: cmd("addColumnsLeft"), icon: AddColumnLeftIcon },
    addColumns: { command: cmd("addColumns"), icon: AddColumnIcon, onClick: () => void insertColumns(false, true) },
    addFormulaColumn: { command: cmd("addFormulaColumn"), icon: AddFormulaColumnIcon, title: msg.ribbon.addFormulaColumnTitle(msg.columnPanel.formulaExample) },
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
    hideRepeatsAll: {
      command: cmd("hideRepeatsAll"),
      icon: HideRepeatsAllIcon,
      label: msg.ribbon.hideRepeatsAll,
      title: msg.ribbon.hideRepeatsAllTitle,
      pressed: allHideRepeats,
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
    readOnly: { command: cmd("readOnly"), icon: LockIcon, label: msg.ribbon.readOnly, title: msg.ribbon.readOnlyTitle, pressed: !!activeTable?.readOnly },
    rowStripes: { command: cmd("rowStripes"), icon: RowStripesIcon, label: msg.ribbon.rowStripes, pressed: !!activeTable?.rowStripes },
    columnStripes: { command: cmd("columnStripes"), icon: ColumnStripesIcon, label: msg.ribbon.columnStripes, pressed: !!activeTable?.columnStripes },
    about: { command: cmd("about"), icon: InfoIcon },
    shortcutList: { command: cmd("shortcutList"), icon: KeyboardIcon, label: msg.ribbon.shortcutList },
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
          {book.named && (
            <span className="book-title" data-testid="book-name" title={msg.app.bookName}>
              {book.name}
            </span>
          )}
          {status.kind === "ready" && (
            <>
              {FILE_SAVE && fileTarget?.handle && (
                <span className="save-target" data-testid="save-target" title={msg.app.saveTarget(fileTarget.name)}>
                  {fileTarget.name}
                </span>
              )}
              <span className={`save-status ${headerTask || savingInBackground ? "saving" : save}`} data-testid="save-status" data-status={headerTask || savingInBackground ? "saving" : save}>
                {/* 保存先のファイルがなく、まだ保存（ダウンロード）していないブックで、変更がなければ何も出さない */}
                {headerTask
                  ? headerTask.label + (headerTask.total > 0 && headerTask.loaded < headerTask.total ? ` ${Math.floor((headerTask.loaded / headerTask.total) * 100)}%` : "")
                  : savingInBackground
                    ? msg.app.savingProgress
                    : save === "saved" && !fileTarget?.handle && !downloaded
                      ? ""
                      : saveLabel(save)}
              </span>
            </>
          )}
          <span className="spacer" />
          <button type="button" className="palette-button" onClick={() => setPaletteOpen(true)}>
            <SearchIcon />
            <span>{msg.palette.title}</span>
            <kbd>{formatShortcut(SHORTCUTS.commandPalette)}</kbd>
          </button>
          {/* 画面そのものの設定（ブックには入れず、ブラウザに覚える）は、どのタブを開いていてもすぐ切り替えられるように上の帯の右端に置く
              （操作を探す・テーマ・言語の順。2026-12-10 に開発者が決めた） */}
          {/* テーマのスイッチ。左が太陽（ライト）、右が月（ダーク）で、つまみが今のテーマの上に乗る */}
          <button
            type="button"
            className="theme-button"
            role="switch"
            aria-checked={colorScheme === "dark"}
            aria-label={msg.app.theme}
            data-theme-value={colorScheme}
            title={withShortcut(msg.app.theme, "toggleTheme")}
            onClick={() => {
              toggleColorScheme();
              grid.current?.focus();
            }}
          >
            <span className={`theme-switch ${colorScheme}`} aria-hidden="true">
              <span className="theme-switch-knob" />
              <SunIcon size={14} />
              <MoonIcon size={14} />
            </span>
          </button>
          {/* 言語の切り替え。言語の名前はそれぞれの言語で書く（どの言語の画面からでも自分の言語を見つけられるように） */}
          {localeChoices.length > 1 && (
            <LocaleMenu
              current={uiLocale}
              choices={LOCALES.filter((l) => localeChoices.includes(l.id))}
              onChoose={(l) => void changeLocale(l)}
              onDone={() => grid.current?.focus()}
            />
          )}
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
              <RibbonGroup label={msg.ribbon.groups.book}>
                {R("newBook")}
                {R("open")}
              </RibbonGroup>
              <RibbonGroup label={msg.ribbon.groups.save}>
                {R("save")}
                {FILE_SAVE && R("saveAs")}
                {!FILE_SAVE && (
                  <DownloadMenu
                    icon={<DownloadIcon size={22} />}
                    title={withShortcut(msg.ribbon.downloadNote, "download")}
                    disabledReason={cmd("download").disabledReason ?? null}
                    bookName={book.named ? book.name : null}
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
              <RibbonGroup label={msg.ribbon.groups.edit}>
                {R("undo")}
                {R("redo")}
              </RibbonGroup>
              <RibbonGroup label={msg.ribbon.groups.clipboard}>
                {R("paste")}
                {R("cut")}
                {R("copy")}
              </RibbonGroup>
              <RibbonGroup label={msg.ribbon.groups.column}>
                {R("columnSettings")}
                {R("thousands")}
              </RibbonGroup>
              <RibbonGroup label={msg.ribbon.groups.delete}>
                {R("deleteRows")}
                {R("deleteColumns")}
              </RibbonGroup>
              <RibbonGroup label={msg.ribbon.groups.sortFilter}>
                {R("sortMulti")}
                {R("filter")}
              </RibbonGroup>
              <RibbonGroup label={msg.ribbon.groups.find}>
                {R("find")}
              </RibbonGroup>
            </>
          )}
          {ribbonTab === "insert" && (
            <>
              <RibbonGroup label={msg.ribbon.groups.table}>
                {R("newTable")}
              </RibbonGroup>
              <RibbonGroup label={msg.ribbon.groups.row}>
                {R("addRowsAbove")}
                {R("addRows")}
              </RibbonGroup>
              <RibbonGroup label={msg.ribbon.groups.column}>
                {R("addColumnsLeft")}
                {R("addColumns")}
                {R("addFormulaColumn")}
              </RibbonGroup>
            </>
          )}
          {ribbonTab === "view" && (
            <>
              <RibbonGroup label={msg.ribbon.groups.column}>
                {R("hideRepeats")}
                {R("hideRepeatsAll")}
              </RibbonGroup>
              <RibbonGroup label={msg.ribbon.groups.stripes}>
                {R("rowStripes")}
                {R("columnStripes")}
              </RibbonGroup>
              <RibbonGroup label={msg.ribbon.groups.orientation}>
                {R("transpose")}
              </RibbonGroup>
              <RibbonGroup label={msg.ribbon.groups.text}>
                {R("textPanel")}
              </RibbonGroup>
              <RibbonGroup label={msg.ribbon.groups.zoom}>
                {R("zoomIn")}
                {R("zoomOut")}
                {R("zoomReset")}
              </RibbonGroup>
              <RibbonGroup label={msg.ribbon.groups.protect}>
                {R("readOnly")}
              </RibbonGroup>
            </>
          )}
          {ribbonTab === "help" && (
            <RibbonGroup label={msg.ribbon.groups.help}>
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
        <aside className="sidebar" aria-label={msg.app.tablesList}>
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
            <h2>{msg.app.tables}</h2>
            <button
              type="button"
              className="btn icon add-table"
              aria-label={msg.commands.newTable}
              title={withShortcut(msg.commands.newTable, "newTable")}
              disabled={!ready || busy !== null}
              onClick={() => void createTable()}
            >
              <PlusIcon size={14} />
            </button>
          </div>
          <nav
            className="table-list"
            aria-label={msg.app.tables}
            onPaste={(e) => {
              // 一覧のテーブルにフォーカスがあるときの ⌘V：テーブルとして貼る（表の中の ⌘V はセルに貼る）
              const item = (e.target as HTMLElement).closest<HTMLElement>(".table-item");
              if (!item) return;
              e.preventDefault();
              pasteTableFromClipboard(item.dataset.tableId ?? activeId, e.clipboardData.getData("text/html"), e.clipboardData.getData("text/plain"));
            }}
          >
            {tables.length === 0 ? (
              <p className="sidebar-empty">{msg.app.noTables}</p>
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
                    title={msg.app.tableItemHint}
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
                      <span className="table-lock" title={msg.app.readOnly} aria-label={msg.app.readOnly} data-testid="table-lock">
                        <LockIcon size={12} />
                      </span>
                    )}
                  </button>
                ),
              )
            )}
          </nav>
          </div>
          <section className="constant-list" aria-label={msg.app.constants}>
            <div className="sidebar-heading">
              <h2>{msg.app.constants}</h2>
              <button
                type="button"
                className="btn icon add-constant"
                aria-label={msg.app.newConstant}
                title={msg.app.newConstantTitle}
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
                title={c.memo || msg.app.constantHint(c.name)}
                onClick={() => openConstant(c.id)}
              >
                <span className="constant-name">{c.name}</span>
                <span className="constant-value">{c.display === "" ? msg.app.emptyValue : c.display}</span>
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
                    if (r.rejected > 0) errors.push(msg.app.replaceRejected(nf.format(r.rejected), r.firstError ?? ""));
                    if (r.tooLong > 0) errors.push(tooLongMessage(r.tooLong, r.firstTooLong, "replace"));
                    if (errors.length > 0) setError(errors.join(msg.handler.sentenceSeparator));
                    if (all) setNotice(r.applied > 0 ? msg.app.replaced(nf.format(r.applied)) : msg.app.nothingReplaced);
                    else if (r.applied > 0) setNotice(msg.app.replacedOne);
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
                <p className="empty-message">{msg.app.emptyBook}</p>
              )}
              {busy && (
                <div className="loading" role="status" aria-label={msg.app.loadingStatus}>
                  <div>
                    {busy.label}
                    {progress !== null && ` ${progress}%`}
                  </div>
                  {progress !== null && <progress max={100} value={progress} aria-label={msg.app.loadingProgress} />}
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
              {msg.app.filteredSize(nf.format(activeTable.rowCount), nf.format(activeTable.filter.totalRows), nf.format(activeTable.columns.length))}
              <button type="button" className="statusbar-link" data-testid="filter-clear-all" onClick={() => void clearFilter()}>
                {msg.app.showAll}
              </button>
            </span>
          ) : (
            <span data-testid="table-size">
              {msg.app.tableSize(nf.format(activeTable.rowCount), nf.format(activeTable.columns.length))}
            </span>
          ))}
        {activeTable?.readOnly && (
          <span className="statusbar-readonly" data-testid="read-only">
            <LockIcon size={13} />
            {msg.app.readOnly}
            <button type="button" className="statusbar-link" onClick={() => void toggleReadOnly(activeTable)}>
              {msg.app.unlock}
            </button>
          </span>
        )}
        {activeTable?.filter && (activeTable.filter.stale > 0 || activeTable.filter.outdated) && (
          <span className="statusbar-filter-stale" data-testid="filter-stale">
            {activeTable.filter.stale > 0
              ? msg.app.staleRows(nf.format(activeTable.filter.stale))
              : msg.app.conditionChanged}
            <button type="button" className="statusbar-link" data-testid="filter-reapply" onClick={() => void reapplyFilter()}>
              {msg.app.refilter}
            </button>
          </span>
        )}
        {activeTable && selectedCells > 1 && range && (
          <span data-testid="selection-size">
            {msg.app.selectionSize(nf.format(range.rowEnd - range.rowStart), nf.format(range.colEnd - range.colStart))}
          </span>
        )}
        {/* エラーは知らせと同じ並びに出す（表の上に帯を出すと、表が下へずれるため）。閉じるまで残す */}
        {error && (
          <span className="statusbar-error" role="alert" data-testid="error">
            <span className="statusbar-error-text" title={error}>
              {error}
            </span>
            <button type="button" className="statusbar-error-close" aria-label={msg.app.closeError} title={msg.app.closeError} onClick={() => setError(null)}>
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
            {msg.app.loadTime(loadSeconds.toFixed(1))}
          </span>
        )}
        <span className="spacer" />
        {/* ふだん（準備完了）は何も出さない。起動中とエラーのときだけ出す */}
        <span role="status" data-engine-status={status.kind} className={status.kind === "failed" ? "engine-error" : undefined}>
          {status.kind === "connecting" ? msg.app.engineStarting : status.kind === "failed" ? msg.app.engineError(status.message) : ""}
        </span>
        {/* Excel と同じく右下に置く */}
        <ZoomControl zoom={zoom} onChange={(z) => grid.current?.setZoom(z)} />
      </footer>

      {confirm && <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />}
      {unsavedAsk && (
        <UnsavedDialog
          bookName={book.named ? book.name : null}
          onSave={() => answerUnsaved("save")}
          onDiscard={() => answerUnsaved("discard")}
          onCancel={() => answerUnsaved("cancel")}
        />
      )}
      {nameAsk && <BookNameDialog onDownload={(name) => nameAsk.resolve(name)} onCancel={() => nameAsk.resolve(null)} />}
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
          label={menu.kind === "row" ? msg.app.rowMenu : menu.kind === "column" ? msg.app.columnMenu : msg.app.cellMenu}
          items={menuItems(menu.kind)}
          onClose={closeMenu}
        />
      )}
      {summaryMenu && (
        <ContextMenu
          x={summaryMenu.x}
          y={summaryMenu.y}
          label={msg.app.summaryMenu}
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
          label={msg.app.quickAccessMenu}
          items={quickMenuItems(quickMenu)}
          onClose={() => setQuickMenu(null)}
        />
      )}
      {tableMenu && (
        <ContextMenu
          x={tableMenu.x}
          y={tableMenu.y}
          label={msg.app.tableMenu}
          items={[
            { kind: "item", label: msg.app.rename, onSelect: () => setRenamingId(tableMenu.tableId) },
            { kind: "item", label: msg.commands.duplicateTable, onSelect: () => void duplicateTable(tableMenu.tableId) },
            {
              kind: "item",
              label: tables.find((t) => t.id === tableMenu.tableId)?.readOnly ? msg.commands.readOnlyOff : msg.commands.readOnlyOn,
              onSelect: () => void toggleReadOnly(tables.find((t) => t.id === tableMenu.tableId) ?? null),
            },
            { kind: "separator" },
            ...(() => {
              const index = tables.findIndex((t) => t.id === tableMenu.tableId);
              return [
                { kind: "item" as const, label: msg.app.moveUp, disabled: index <= 0, onSelect: () => void moveTable(tableMenu.tableId, index - 1) },
                { kind: "item" as const, label: msg.app.moveDown, disabled: index >= tables.length - 1, onSelect: () => void moveTable(tableMenu.tableId, index + 1) },
              ];
            })(),
            { kind: "separator" },
            {
              kind: "item",
              label: msg.commands.deleteTable,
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
  const toggleLabel = collapsed ? msg.commands.ribbonShow : msg.commands.ribbonHide;
  return (
    <>
      <div className="ribbon-tabs" ref={tabRow}>
        <div className="ribbon-tab-list" role="tablist" aria-label={msg.app.ribbonTabs}>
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
          <div className="ribbon-toolbar" role="toolbar" aria-label={msg.app.menu}>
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
    <div className="zoom-control" role="group" aria-label={msg.app.zoom}>
      <button type="button" className="btn" aria-label={msg.commands.zoomOut} title={withShortcut(msg.commands.zoomOut, "zoomOut")} disabled={zoom <= ZOOM_MIN} onClick={() => step(-1)}>
        <MinusIcon size={14} />
      </button>
      <input
        type="range"
        aria-label={msg.app.zoom}
        aria-valuetext={`${percent}%`}
        min={ZOOM_MIN * 100}
        max={ZOOM_MAX * 100}
        step={10}
        value={percent}
        onChange={(e) => onChange(Number(e.target.value) / 100)}
      />
      <button type="button" className="btn" aria-label={msg.commands.zoomIn} title={withShortcut(msg.commands.zoomIn, "zoomIn")} disabled={zoom >= ZOOM_MAX} onClick={() => step(1)}>
        <PlusIcon size={14} />
      </button>
      <button type="button" className="btn zoom-value" title={withShortcut(msg.app.zoomResetShort, "zoomReset")} data-testid="zoom-value" onClick={() => onChange(1)}>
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
      aria-label={msg.app.renameColumn}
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
      aria-label={msg.app.renameTable}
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

