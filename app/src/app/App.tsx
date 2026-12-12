import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type ReactNode } from "react";
import type { TableHint } from "../shared/formulaComplete";
import { MAX_TEXT_LENGTH } from "../shared/textLimit";
import { transposeTsv } from "../shared/tsv";
import {
  AddColumnIcon,
  AddColumnLeftIcon,
  AddRowAboveIcon,
  AddRowIcon,
  CloseIcon,
  CopyIcon,
  CutIcon,
  DeleteColumnIcon,
  ColumnSettingsIcon,
  DeleteRowIcon,
  RemoveDuplicatesIcon,
  DownloadIcon,
  InfoIcon,
  VersionIcon,
  KeyboardIcon,
  ThousandsIcon,
  FormulaGuideIcon,
  NewBookIcon,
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
  PercentIcon,
  ColumnStripesIcon,
  TransposeIcon,
  TextPanelIcon,
  SunIcon,
  MoonIcon,
  CodeIcon,
  SortMultiIcon,
  FilterIcon,
} from "./icons";
import type { BookInfo, CellRange, SaveStatus, TableInfo, WorkbookInfo } from "../shared/protocol";
import { nothingToSave as nothingToSaveMessage } from "../shared/protocol";
import { ZOOM_MAX, ZOOM_MIN, type ContextMenuKind, type FrameInfo, type GridActions, type GridView, type Selection } from "../grid/GridView";
import { single } from "../grid/selection";
import { ConstantPanel } from "./ConstantPanel";
import { ColumnPanel } from "./ColumnPanel";
import { formulaCellMessage } from "../shared/formulaMessages";
import { readOnlyMessage } from "../shared/readOnly";
import { colorSchemeLabel, applyColorSchemeToPage, loadColorScheme, saveColorScheme, type ColorScheme } from "./colorScheme";
import { TEXT_PANEL_DEFAULT_WIDTH, TextPanel, type TextPanelHandle } from "./TextPanel";
import { EngineClient } from "./engineClient";
import { GridHost } from "./GridHost";
import { ConfirmDialog, type ConfirmRequest } from "./Modal";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { CommandPalette, type Command } from "./CommandPalette";
import { SHORTCUTS, formatShortcut, matchesShortcut, withShortcut } from "./shortcuts";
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
import { DownloadMenu } from "./DownloadMenu";
import { AboutDialog, FormulaGuideDialog, ShortcutsDialog, VersionDialog } from "./HelpDialogs";
import { SortDialog } from "./SortDialog";
import { DuplicateDialog } from "./DuplicateDialog";
import { LOCALES, locale, msg, setLocale, type Locale } from "../shared/i18n";
import { applyLocaleToPage, saveLocale } from "./localeChoice";
import { LocaleMenu } from "./LocaleMenu";
import { FindBar, type FindBarHandle } from "./FindBar";
import { FilterPopover } from "./FilterPopover";
import { TypeMenu } from "./TypeIcon";
import { browserFileAccess } from "./files/fileAccess";
import { BookFiles, type UnsavedChoice } from "./files/bookFiles";
import { MOD, many, message, nf, saveLabel, switchingMessage, tooLongMessage, transposedMessage } from "./appText";
import { writeClipboard } from "./clipboard";
import { columnActions } from "./actions/columns";
import { constantActions, type SidePanel } from "./actions/constants";
import { actionContext, type Busy } from "./actions/context";
import { filterActions, type ColumnPopover } from "./actions/filter";
import { rowColumnActions } from "./actions/rowsColumns";
import { sortDuplicateActions } from "./actions/sortDuplicates";
import { summaryActions, type SummaryPreview } from "./actions/summary";
import { tableActions, type PickedTables } from "./actions/tables";
import { FIND_COMMANDS, READ_ONLY_BLOCKED, TRANSPOSED_BLOCKED } from "./commandRules";
import { ColumnNameEditor, NEW_COLUMN, TableNameEditor } from "./NameEditors";
import { RIBBON_ITEM_IDS, Ribbon, RibbonGroup, type RibbonTab } from "./Ribbon";
import { ZoomControl, stepZoom } from "./ZoomControl";

type EngineStatus = { kind: "connecting" } | { kind: "ready" } | { kind: "failed"; message: string };

/** 読み込みを始めてから、表の見えている範囲がすべて描けるまでの時間を測る */
type LoadTiming = { tableId: string; startedAt: number };

const EMPTY_WORKBOOK: WorkbookInfo = { tables: [], constants: [], undoLabel: null, redoLabel: null, blank: true };

declare global {
  interface Window {
    /** ?debug を付けて開いたときだけ置く。性能の計測とテストに使う */
    __frogel?: { grid: GridView | null; lastFrame?: FrameInfo; frames?: number };
  }
}

const debug = new URLSearchParams(location.search).has("debug");

/** 表の入力欄のほかの入力欄（検索の欄・列の設定など）にフォーカスがある */
const typingElsewhere = () => !!document.activeElement?.closest("input, select, textarea:not(.cell-editor), [contenteditable]");

/** ソースコードを公開している GitHub のページ */
const GITHUB_URL = "https://github.com/tomy5/frogel";

export function App({ localeChoices = ["ja"] }: { localeChoices?: readonly Locale[] }) {
  const [engine, setEngine] = useState<EngineClient | null>(null);
  const [status, setStatus] = useState<EngineStatus>({ kind: "connecting" });
  const [workbook, setWorkbook] = useState<WorkbookInfo>(EMPTY_WORKBOOK);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection>(single(0, 0));
  /** 右に出すパネル（一度に1つ）：列の設定か、選んだセルの全文か、定数の設定 */
  const [sidePanel, setSidePanel] = useState<SidePanel>(null);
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
  /** 左の一覧で複数選んだテーブル（Shift・⌘＋クリック、Shift+↑↓）。null なら開いているテーブルだけ。anchor は Shift で広げる起点 */
  const [pickedTables, setPickedTables] = useState<PickedTables | null>(null);
  /** 全文のパネルの幅。左の境界線を引っ張ると変わる（ページを開いているあいだだけ覚える） */
  const [textPanelWidth, setTextPanelWidth] = useState(TEXT_PANEL_DEFAULT_WIDTH);
  /** 列の見出しを押して列ごと選んだところか（そのときは選んだセルが変わっても、開いた列の設定を全文のパネルに入れ替えない） */
  const headerPicked = useRef(false);
  /** ブックを開いた回数（開き直すとテーブルの id が前と同じでも、選んだセルに合わせて全文のパネルを開け閉めし直すため） */
  const [bookOpened, setBookOpened] = useState(0);
  const [save, setSave] = useState<SaveStatus>("saved");
  /** 開いているのが、起動したときの新しいブックのままか（ファイルを開いたら false） */
  const [startBook, setStartBook] = useState(true);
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
  const headerProgressRef = useRef(headerProgress);
  const [busy, setBusy] = useState<Busy | null>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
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
  const [summaryPreview, setSummaryPreview] = useState<SummaryPreview | null>(null);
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
  /** 数式の候補に出すテーブル（LOOKUP・EXISTS で使う 商品[単価] のため） */
  const formulaTables = useMemo<TableHint[]>(() => workbook.tables.map((t) => ({ name: t.name, columns: t.columns.map((c) => c.name) })), [workbook.tables]);
  const formulaTablesRef = useRef<TableHint[]>([]);
  formulaTablesRef.current = formulaTables;
  /** 見出しの「グループ化」のボタン（その列だけを切り替える） */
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
  /** ヘルプの画面（「Frogel について」「ショートカットキー」） */
  const [help, setHelp] = useState<"about" | "version" | "shortcuts" | "formula" | null>(null);
  /** 複数の列で並べ替える窓を開いているか */
  const [sortDialog, setSortDialog] = useState(false);
  const [duplicateDialog, setDuplicateDialog] = useState(false);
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
  const [filterOpen, setFilterOpen] = useState<ColumnPopover | null>(null);
  /** 開いている型のメニュー（列の見出しの型のアイコンを押したとき） */
  const [typeMenu, setTypeMenu] = useState<ColumnPopover | null>(null);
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
  /**
   * ファイルの出し入れ（ブラウザごとの違いはこの中）。Chrome・Edge は手元のファイルに直接保存し、
   * Safari・Firefox は、Frogel 形式（.frogel）のファイルをダウンロードする（ほかの形式も「ダウンロード」で作る）
   */
  const [access] = useState(() => browserFileAccess(() => openFileInput.current?.click()));
  const FILE_SAVE = access.canWriteInPlace;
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

  const engineRef = useRef(engine);
  engineRef.current = engine;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const tablesRef = useRef(tables);
  tablesRef.current = tables;
  /** 外で変わったファイルを読み直したとき、表が描けたあとで戻す表示（開いていた表・スクロールの位置・選んだセル） */
  const keptView = useRef<{ tableId: string; scroll: { x: number; y: number }; selection: Selection; transposed: boolean } | null>(null);
  // GridHost が新しい表を受け取ったあと（子の effect が先に動く）に戻す。行や列が減っていれば、選ぶ範囲は収まるように縮める
  useEffect(() => {
    const kept = keptView.current;
    if (!kept || !grid.current || activeTable?.id !== kept.tableId) return;
    keptView.current = null;
    grid.current.select(kept.selection);
    grid.current.scrollTo(kept.scroll.x, kept.scroll.y);
  }, [activeTable]);
  /**
   * 保存・読み込みの入口（app/src/app/files/bookFiles.ts）。手順はそちらが持ち、ここは画面とのやり取りの関数を渡すだけ。
   * 保存は裏で行い、保存中も入力を続けられる。上の帯には「保存中…」と出し、表の真ん中には何も出さない（2026-12-09 に開発者が決めた）
   */
  const [files] = useState(
    () =>
      new BookFiles(access, {
        engine: () => engineRef.current,
        book: () => bookRef.current,
        setBook: (b) => {
          bookRef.current = b;
          setBook(b);
        },
        isBlank: () => blankRef.current,
        commitEdit: async () => !grid.current || (await grid.current.commitEdit()),
        confirm: ({ paragraphs, ...rest }) =>
          new Promise<boolean>((resolve) =>
            setConfirm({
              ...rest,
              message: (
                <>
                  {paragraphs.map((p, i) => (
                    <p key={i}>{p}</p>
                  ))}
                </>
              ),
              onConfirm: () => resolve(true),
              onCancel: () => resolve(false),
            }),
          ),
        askBookName: async () => {
          const name = await new Promise<string | null>((resolve) => setNameAsk({ resolve }));
          setNameAsk(null);
          return name;
        },
        headerProgress: (label) => headerProgressRef.current(label),
        notice: (text) => setNotice(text),
        error: (text) => setError(text),
        fail: (e) => setError(message(e)),
        openDownloadMenu: () => {
          setRibbonTab("file");
          setDownloadOpen(true);
        },
        activeTableId: () => activeIdRef.current,
        hasUnsaved: () => hasUnsavedRef.current,
        askUnsaved: () => new Promise<UnsavedChoice>((resolve) => setUnsavedAsk({ resolve })),
        isBusy: () => busyRef.current !== null,
        setBusy: (b) => {
          busyRef.current = b;
          setBusy(b);
        },
        setSwitching: (on) => {
          switching.current = on;
        },
        askTruncate: (title, text, label) => askTruncate(title, text, label),
        showBook: (opened, keepView) => showBookRef.current(opened, keepView),
        isInteracting: () => !!grid.current?.isEditing || document.querySelector("[role=dialog]") !== null,
        measureLoad: (tableId, startedAt) => {
          timing.current = { tableId, startedAt };
          setLoadSeconds(null);
        },
        focusGrid: () => grid.current?.focus(),
      }),
  );
  const filesState = useSyncExternalStore(files.subscribe, files.getState);
  const fileTarget = filesState.target;
  const downloaded = filesState.downloaded;
  const savingInBackground = filesState.saving;
  // インストールしたアプリで .frogel をダブルクリックしたときのファイルは、エンジンの準備ができてから受け取る（それまではブラウザが預かる）
  useEffect(() => {
    if (status.kind === "ready") files.listenLaunch();
  }, [status.kind, files]);
  // 開いている .frogel が外（マクロなど）で書き換えられたら読み直す（Chrome・Edge）
  useEffect(() => {
    if (status.kind === "ready") return files.watchOutside();
  }, [status.kind, files]);
  const saveNow = files.save;
  const saveAsNew = files.saveAs;
  const saveToFile = files.download;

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

  const confirmDiscard = files.confirmDiscard;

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

  /**
   * 別のブックに切り替えたあと、画面を新しいブックに合わせる。
   * keepView（外で変わったファイルの読み直し）なら、開いていた表（名前で探す）・スクロールの位置・選んだセルを、表が描けたあとで戻す
   */
  const showBook = useCallback(
    (next: { workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo }, keepView = false) => {
      let activate = next.activeTableId ?? undefined;
      keptView.current = null;
      if (keepView && grid.current) {
        const name = tablesRef.current.find((t) => t.id === activeIdRef.current)?.name;
        const same = next.workbook.tables.find((t) => t.name === name);
        if (same) {
          activate = same.id;
          keptView.current = { tableId: same.id, scroll: grid.current.scrollPosition, selection: grid.current.selection, transposed };
        }
      }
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
      apply(next.workbook, activate);
      setBook(next.book);
      setTransposed(keptView.current?.transposed ?? false);
      setBookOpened((n) => n + 1);
      // ブックを開いたら、すぐ1つ目のセルに打てるようにする（ダイアログが閉じてフォーカスを戻したあとに）。
      // そのあいだに別のダイアログ（操作を探すなど）や入力欄（検索の欄など）を開いていたら、そちらの入力を奪わない
      requestAnimationFrame(() => {
        if (!document.querySelector("[role=dialog]") && !typingElsewhere()) grid.current?.focus();
      });
    },
    [apply, transposed],
  );
  const showBookRef = useRef(showBook);
  showBookRef.current = showBook;

  /**
   * 「新規」：新しいタブで新しいブックを開く（今のブックはそのまま残す。2026-12-09 に開発者が決めた）。
   * URL を開けば、いつも新しいブックで始まるので、同じページを開くだけでよい
   */
  const newBook = useCallback(() => {
    window.open(location.origin + location.pathname + location.search, "_blank", "noopener");
  }, []);

  useEffect(() => {
    // 名前のないブック（新しいブック）は、アプリの名前だけ
    document.title = book.named ? `${book.name} - Frogel` : "Frogel";
  }, [book.name, book.named]);

  // ⌘O / Ctrl+O で「開く」：ファイルを選ぶ画面を出す（ブラウザの「ファイルを開く」は出さない）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "o") return;
      e.preventDefault();
      if (document.querySelector("[role=dialog]") || status.kind !== "ready" || busy) return;
      void files.chooseToOpen();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [status.kind, busy]);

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
      filterClicked: (col) => filterClicked.current(col),
      typeIconClicked: (col) => typeIconClicked.current(col),
      summaryClicked: (col) => summaryClicked.current(col),
      formulaConstants: () => constantsRef.current,
      formulaTables: () => formulaTablesRef.current,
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

  /** 操作（actions/）に渡す材料。描き直すたびに作り直す */
  const ctx = actionContext({ engine, grid, switching, busy, tables, activeTable, lockMessage, selection, apply, fail, setError, setNotice, setConfirm, setPanelOpen });
  const { range, activeCol, dataRange, selectedRows, selectedCols, canDeleteRows, canDeleteColumns, tableOp, selectedColumnIds } = ctx;

  /** 値を変えるパネル（列の設定・全文）とメニュー（型・列名の入力）を閉じる */
  const closeEditingPanels = () => {
    setSidePanel((s) => (s === "column" || s === "text" ? null : s));
    setMenu(null);
    setTypeMenu(null);
    setRenamingColumn(null);
  };

  const { sortRows, sortByKeys, countDuplicates, removeDuplicates, openSortDialog, sortDialogInitial, clickSort } = sortDuplicateActions(ctx, { setSortDialog });
  const rowColumns = rowColumnActions(ctx, { askConfirm, setFormulaRequest });
  const { insertRows, deleteRows, insertColumns, openFormulaEditor, moveSelectedColumns, moveLeftReason, moveRightReason, deleteColumns } = rowColumns;
  const { insertNow, decodeUrls, pasteFromClipboard } = rowColumns;
  const { nothingToFilter, openFilter, clickFilter, closeFilter, setFilter, filterByCell, clearFilter, reapplyFilter } = filterActions(ctx, { filterOpen, setFilterOpen });
  const columnOps = columnActions(ctx, { deleteColumns, setFilter, typeMenu, setTypeMenu, setRenamingColumn });
  const { panelOps, toggleHideRepeats, toggleNumberFormat, allHideRepeats, toggleHideRepeatsAll, closeTypeMenu, finishColumnRename, tabColumnRename } = columnOps;
  const { openSummaryMenu, summaryMenuItems } = summaryActions(ctx, {
    panelOps,
    headerPicked,
    summaryPreview,
    setSummaryMenu,
    setSummaryPreview,
    setSummaryFormulaRequest,
  });
  const { addConstant, openConstant, constantOps } = constantActions(ctx, { setSidePanel, setConstantId, setConstantFocus });
  const tableListOps = tableActions(ctx, {
    activeId,
    pickedTables,
    suppressTableClick,
    askTruncate,
    closeEditingPanels,
    setBusy,
    setFocusTableItem,
    setPickedTables,
    setRenamingId,
    setSelection,
    setTableDrop,
  });
  const { createTable, moveTable, startTableDrag, startTableRename, renameTable, duplicateTable, copyTableToClipboard, pasteTableFromClipboard } = tableListOps;
  const { toggleReadOnly, deleteTable, deleteTables, pickedTableList, pickTableRange } = tableListOps;

  // 表（GridView）からの知らせは gridActions が ref を通して呼ぶ。いつも今の値で作った操作になるよう、描き直すたびに入れ直す
  sortClicked.current = clickSort;
  filterClicked.current = clickFilter;
  typeIconClicked.current = columnOps.clickTypeIcon;
  summaryClicked.current = (col: number) => openSummaryMenu(col);
  startColumnRename.current = columnOps.startColumnRename;
  columnsDropped.current = rowColumns.dropColumns;
  fillDown.current = rowColumns.fillDown;
  appendRow.current = rowColumns.appendRow;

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

  const openedConstant = sidePanel === "constant" ? workbook.constants.find((c) => c.id === constantId) : undefined;
  // 元に戻すなどで開いている定数がなくなったら、定数の設定を閉じる
  useEffect(() => {
    if (sidePanel === "constant" && !openedConstant) setSidePanel(null);
  }, [sidePanel, openedConstant]);

  const loadFilterValues = useCallback(
    (tableId: string, columnId: string) => () => engine!.request({ type: "filterValues", tableId, columnId }),
    [engine],
  );

  // 名前の入力中に読み取り専用にしたら、変えずに閉じる
  useEffect(() => {
    if (renamingId !== null && tables.find((t) => t.id === renamingId)?.readOnly) setRenamingId(null);
  }, [renamingId, tables]);

  // テーブルが消えたり（元に戻すなどで）入れ替わったりしたら、なくなったものを選びから外す
  useEffect(() => {
    setPickedTables((p) => {
      if (!p) return p;
      const ids = p.ids.filter((id) => tables.some((t) => t.id === id));
      if (ids.length === p.ids.length) return p;
      return ids.length === 0 ? null : { ids, anchor: ids.includes(p.anchor) ? p.anchor : ids[0]! };
    });
  }, [tables]);

  // ---- 計測 ----

  const onFrame = useCallback((info: FrameInfo, table: TableInfo | null) => {
    if (debug && window.__frogel) {
      window.__frogel.lastFrame = info;
      window.__frogel.frames = (window.__frogel.frames ?? 0) + 1;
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
    if (debug) window.__frogel = { grid: g };
  }, []);
  /** 検索の欄が使う表（いつも同じ関数にして、検索欄の effect を余計に動かさない） */
  const getGrid = useCallback(() => grid.current, []);

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    // 手元のファイルに保存できるなら、ファイルの場所も受け取る。「開く」から選んだときと同じく、新しいブックとして開く（開けないファイルは理由を出して断る）
    void files.openDropped(event.dataTransfer);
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
    { id: "open", group: G.book, label: C.open, keywords: C.openKeywords, shortcut: "open", disabledReason: noBook, run: () => void files.chooseToOpen() },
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
    { id: "downloadFrogel", group: G.book, label: C.downloadFrogel, keywords: C.downloadFrogelKeywords, disabledReason: noBook ?? nothingToSave, run: () => void saveNow() },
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
    {
      id: "removeDuplicates",
      group: G.row,
      label: C.removeDuplicates,
      keywords: C.removeDuplicatesKeywords,
      disabledReason: noTable,
      run: () => setDuplicateDialog(true),
    },
    { id: "addColumns", group: G.column, label: C.addColumns, keywords: C.addColumnsKeywords, shortcut: "addColumns", disabledReason: noTable, run: () => void insertColumns(false) },
    { id: "addColumnsLeft", group: G.column, label: C.addColumnsLeft, keywords: C.addColumnsKeywords, disabledReason: noTable, run: () => void insertColumns(true) },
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
      run: () => void toggleNumberFormat("thousands"),
    },
    {
      id: "percent",
      group: G.column,
      label: activeTable?.columns[activeCol]?.format.percent && activeTable?.columns[activeCol]?.type === "number" ? C.percentOff : C.percentOn,
      keywords: C.percentKeywords,
      disabledReason:
        noTable ??
        (activeTable?.columns[activeCol]?.type !== "number"
          ? WHY.percentNumberOnly
          : null),
      run: () => void toggleNumberFormat("percent"),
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
    { id: "renameTable", group: G.table, label: C.renameTable, keywords: C.renameTableKeywords, disabledReason: noTable, run: () => startTableRename(activeId) },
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
    { id: "version", group: G.help, label: C.version, keywords: C.versionKeywords, run: () => setHelp("version") },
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
            Frogel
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
                    onChoose={(format) => void (format === "frogel" ? saveNow() : saveToFile(format))}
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
              <RibbonGroup label={msg.ribbon.groups.sortFilter}>
                {R("sortMulti")}
                {R("filter")}
              </RibbonGroup>
              <RibbonGroup label={msg.ribbon.groups.find}>
                {R("find")}
              </RibbonGroup>
            </>
          )}
          {ribbonTab === "actions" && (
            <>
              <RibbonGroup label={msg.ribbon.groups.row}>
                {R("addRowsAbove")}
                {R("addRows")}
                {R("deleteRows")}
                {R("removeDuplicates")}
              </RibbonGroup>
              <RibbonGroup label={msg.ribbon.groups.column}>
                {R("addColumnsLeft")}
                {R("addColumns")}
                {R("deleteColumns")}
                {R("columnSettings")}
              </RibbonGroup>
            </>
          )}
          {ribbonTab === "view" && (
            <>
              <RibbonGroup label={msg.ribbon.groups.numberFormat}>
                {R("thousands")}
                {R("percent")}
              </RibbonGroup>
              <RibbonGroup label={msg.ribbon.groups.grouping}>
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
            </>
          )}
          {ribbonTab === "help" && (
            <RibbonGroup label={msg.ribbon.groups.help}>
              {R("about")}
              {R("formulaGuide")}
              {R("shortcutList")}
              {R("commandPalette")}
              {R("github")}
              {R("version")}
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
            accept=".frogel,.xlsx,.xlsm,.xls,.csv,.tsv,.txt,text/csv,text/tab-separated-values"
            hidden
            data-testid="open-file-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void files.open({ file, handle: null });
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
                    className={`table-item${t.id === activeId ? " active" : ""}${pickedTables?.ids.includes(t.id) ? " picked" : ""}${tableDrop?.tableId === t.id ? " dragging" : ""}${
                      tableDrop?.gap === i ? " drop-before" : ""
                    }${tableDrop?.gap === tables.length && i === tables.length - 1 ? " drop-after" : ""}`}
                    aria-current={t.id === activeId ? "page" : undefined}
                    onPointerDown={(e) => {
                      if (e.shiftKey || e.metaKey || e.ctrlKey) return;
                      startTableDrag(e, t.id);
                    }}
                    onClick={(e) => {
                      if (suppressTableClick.current) return;
                      // Safari・Mac の Firefox はボタンをクリックしてもフォーカスを置かないので、自分で置く（続けて Delete・Backspace・↑↓ を使えるように）
                      e.currentTarget.focus();
                      // Shift＋クリック：起点から続けて選ぶ。⌘（Ctrl）＋クリック：1つずつ足す・外す。開いているテーブルは変えない
                      if (e.shiftKey) {
                        pickTableRange(pickedTables?.anchor ?? activeId ?? t.id, t.id);
                        return;
                      }
                      if (e.metaKey || e.ctrlKey) {
                        const ids = pickedTables?.ids ?? (activeId ? [activeId] : []);
                        const next = ids.includes(t.id) ? ids.filter((id) => id !== t.id) : [...ids, t.id];
                        setPickedTables(next.length === 0 ? null : { ids: next, anchor: t.id });
                        return;
                      }
                      setPickedTables(null);
                      setActiveId(t.id);
                      setSelection(single(0, 0));
                    }}
                    onDoubleClick={() => startTableRename(t.id)}
                    title={msg.app.tableItemHint}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setTableMenu({ tableId: t.id, x: e.clientX, y: e.clientY });
                    }}
                    onKeyDown={(e) => {
                      const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
                      // ↑↓：上下のテーブルを開く。Shift+↑↓：選ぶ範囲を広げる・縮める（開いているテーブルは変えない）
                      if (plain && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                        e.preventDefault();
                        const next = tables[i + (e.key === "ArrowUp" ? -1 : 1)];
                        if (!next) return;
                        if (e.shiftKey) {
                          pickTableRange(pickedTables?.anchor ?? t.id, next.id);
                        } else {
                          setPickedTables(null);
                          setActiveId(next.id);
                          setSelection(single(0, 0));
                        }
                        setFocusTableItem(next.id);
                        return;
                      }
                      // Delete・Backspace：選んでいるテーブルを（確かめてから）消す
                      if (plain && !e.shiftKey && (e.key === "Delete" || e.key === "Backspace")) {
                        e.preventDefault();
                        deleteTables(pickedTableList(t.id));
                        return;
                      }
                      if (e.key === "Escape" && pickedTables) {
                        e.preventDefault();
                        setPickedTables(null);
                        return;
                      }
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
                tables={formulaTables}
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
      {duplicateDialog && activeTable && (
        <DuplicateDialog
          columns={activeTable.columns.filter((c) => c.formula === undefined)}
          filtered={!!activeTable.filter}
          count={countDuplicates}
          onRemove={(ids) => void removeDuplicates(ids)}
          onClose={() => setDuplicateDialog(false)}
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
      {help === "version" && <VersionDialog onClose={() => setHelp(null)} />}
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
      {renamingColumn && activeTable && (renamingColumn === NEW_COLUMN || activeTable.columns.some((c) => c.id === renamingColumn)) && (
        <ColumnNameEditor
          // 右端の空の列は、列を足すたびに別の入力欄にする（空の名前から始める）
          key={renamingColumn === NEW_COLUMN ? `${NEW_COLUMN}${activeTable.columns.length}` : renamingColumn}
          name={renamingColumn === NEW_COLUMN ? "" : activeTable.columns.find((c) => c.id === renamingColumn)!.name}
          locate={() => {
            const col = renamingColumn === NEW_COLUMN ? activeTable.columns.length : activeTable.columns.findIndex((c) => c.id === renamingColumn);
            return col < 0 ? null : (grid.current?.columnNameRect(col) ?? null);
          }}
          onDone={(name, backToGrid) => void finishColumnRename(renamingColumn, name, backToGrid)}
          onTab={(name, back) => tabColumnRename(renamingColumn, name, back)}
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
            { kind: "item", label: msg.app.rename, onSelect: () => startTableRename(tableMenu.tableId) },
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
              label: pickedTableList(tableMenu.tableId).length > 1 ? msg.commands.deleteTables(pickedTableList(tableMenu.tableId).length) : msg.commands.deleteTable,
              danger: true,
              onSelect: () => deleteTables(pickedTableList(tableMenu.tableId)),
            },
          ]}
          onClose={closeTableMenu}
        />
      )}
    </div>
  );
}
