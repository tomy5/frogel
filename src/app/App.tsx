import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import type { BookInfo, CellRange, CsvPreview, ImportFailure, SaveStatus, SavedBook, TableInfo, WorkbookInfo } from "../shared/protocol";
import type { ColumnType } from "../shared/schema";
import { ZOOM_MAX, ZOOM_MIN, clampZoom, type ContextMenuKind, type FrameInfo, type GridActions, type GridView, type Selection } from "../grid/GridView";
import { single } from "../grid/selection";
import { ColumnPanel, type PanelOps } from "./ColumnPanel";
import { EngineClient } from "./engineClient";
import { GridHost } from "./GridHost";
import { ImportFailuresDialog, ImportTypesDialog, specsFor } from "./ImportDialog";
import { ConfirmDialog, type ConfirmRequest } from "./Modal";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { OpenBookDialog, SaveAsDialog, UnsavedDialog } from "./BookDialogs";

type EngineStatus = { kind: "connecting" } | { kind: "ready" } | { kind: "failed"; message: string };

type Busy = { label: string; loaded: number; total: number };

/** 保存していない変更があるときの答え */
type UnsavedChoice = "save" | "discard" | "cancel";

type ImportState =
  | { phase: "types"; preview: CsvPreview; types: ColumnType[] }
  | { phase: "failures"; preview: CsvPreview; types: ColumnType[]; pendingId: string; rowCount: number; failures: ImportFailure[] };

/** 読み込みを始めてから、表の見えている範囲がすべて描けるまでの時間を測る */
type LoadTiming = { tableId: string; startedAt: number };

const nf = new Intl.NumberFormat("ja-JP");
const EMPTY_WORKBOOK: WorkbookInfo = { tables: [], undoLabel: null, redoLabel: null };

const SAVE_LABELS: Record<SaveStatus, string> = {
  saved: "保存済み",
  unsaved: "保存していない変更があります",
  saving: "保存中…",
  error: "保存できませんでした",
  unavailable: "保存されません",
};

function isCsvFile(file: File): boolean {
  return /\.(csv|txt)$/i.test(file.name) || file.type === "text/csv";
}

/** 専用ファイル（.sheetless） */
function isSheetlessFile(file: File): boolean {
  return /\.sheetless$/i.test(file.name);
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

declare global {
  interface Window {
    /** ?debug を付けて開いたときだけ置く。性能の計測とテストに使う */
    __sheetless?: { grid: GridView | null; lastFrame?: FrameInfo; frames?: number };
  }
}

const debug = new URLSearchParams(location.search).has("debug");

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = isMac ? "⌘" : "Ctrl+";

/** 「3行」「1列」のような数え方。1つなら数を付けない（「行を削除」） */
const counted = (n: number, unit: string) => (n > 1 ? `${nf.format(n)}${unit}` : unit);

export function App() {
  const [engine, setEngine] = useState<EngineClient | null>(null);
  const [status, setStatus] = useState<EngineStatus>({ kind: "connecting" });
  const [workbook, setWorkbook] = useState<WorkbookInfo>(EMPTY_WORKBOOK);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection>(single(0, 0));
  const [panelOpen, setPanelOpen] = useState(false);
  const [save, setSave] = useState<{ status: SaveStatus; message?: string }>({ status: "saved" });
  const [busy, setBusy] = useState<Busy | null>(null);
  const [importState, setImportState] = useState<ImportState | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loadSeconds, setLoadSeconds] = useState<number | null>(null);
  const [restoreSeconds, setRestoreSeconds] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [menu, setMenu] = useState<{ kind: ContextMenuKind; x: number; y: number } | null>(null);
  /** 左の一覧で右クリックしたテーブルのメニュー */
  const [tableMenu, setTableMenu] = useState<{ tableId: string; x: number; y: number } | null>(null);
  /** 左の一覧で名前を変えているテーブル */
  const [renamingId, setRenamingId] = useState<string | null>(null);
  /** 表の表示倍率（1 = 100%） */
  const [zoom, setZoom] = useState(1);
  /** 開いているブック（id が null なら、まだ保存していない新しいブック） */
  const [book, setBook] = useState<BookInfo>({ id: null, name: "" });
  /** 「開く」の一覧（books が null なら読み込み中） */
  const [bookList, setBookList] = useState<{ books: SavedBook[] | null } | null>(null);
  /** 新しいブックを初めて保存するときの名前の入力 */
  const [saveAs, setSaveAs] = useState<{ resolve: (saved: boolean) => void } | null>(null);
  /** 保存していない変更があるときの確認 */
  const [unsavedAsk, setUnsavedAsk] = useState<{ resolve: (choice: UnsavedChoice) => void } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  /** 「開く」の「ファイルから開く…」で使う（専用ファイルと CSV） */
  const openFileInput = useRef<HTMLInputElement>(null);
  const timing = useRef<LoadTiming | null>(null);
  const grid = useRef<GridView | null>(null);

  const tables = workbook.tables;
  const activeTable = tables.find((t) => t.id === activeId) ?? null;

  /** 操作の結果のワークブックを画面に反映する */
  const apply = useCallback((next: WorkbookInfo, activate?: string) => {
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
      if (event.type === "saveStatus") setSave(event.message ? { status: event.status, message: event.message } : { status: event.status });
    });
    void navigator.storage?.persist?.().catch(() => false);
    (async () => {
      await client.request({ type: "ping" });
      const opened = await client.request({ type: "open" });
      if (!active) return;
      apply(opened.workbook, opened.activeTableId ?? undefined);
      setBook(opened.book);
      if (opened.warning) setError(opened.warning);
      setStatus({ kind: "ready" });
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
    try {
      const r = await engine.request({ type: "redo" });
      apply(r.workbook);
      setNotice(r.label ? `やり直しました：${r.label}` : null);
    } catch (e) {
      fail(e);
    }
  }, [engine, apply, fail]);

  // ---- 保存（自動では保存しない） ----

  /** 保存する。新しいブックなら名前を聞く。保存できたら true */
  const saveNow = useCallback(async (): Promise<boolean> => {
    if (!engine) return false;
    // 入力中のセルは先に確定する。型に合わなければ保存しない
    if (grid.current && !(await grid.current.commitEdit())) {
      setError("入力中のセルの値が型に合わないため、保存していません。値を直すか、Esc で入力を取り消してから保存してください");
      return false;
    }
    try {
      const r = await engine.request({ type: "save" });
      if (r.ok) {
        setBook(r.book);
        return true;
      }
      if (!r.needName) {
        setError(r.message);
        return false;
      }
      // 新しいブック：名前を聞いてから保存する（SaveAsDialog が resolve する）
      return await new Promise<boolean>((resolve) => setSaveAs({ resolve }));
    } catch (e) {
      fail(e);
      return false;
    }
  }, [engine, fail]);

  /** 名前を付けて保存する。使えない名前なら理由を返し、入力を続けてもらう */
  const saveWithName = useCallback(
    async (name: string): Promise<string | null> => {
      if (!engine || !saveAs) return null;
      try {
        const r = await engine.request({ type: "save", name });
        if (!r.ok && r.needName) return r.message;
        setSaveAs(null);
        if (r.ok) setBook(r.book);
        else setError(r.message);
        saveAs.resolve(r.ok);
      } catch (e) {
        setSaveAs(null);
        fail(e);
        saveAs.resolve(false);
      }
      return null;
    },
    [engine, saveAs, fail],
  );

  const cancelSaveAs = useCallback(() => {
    saveAs?.resolve(false);
    setSaveAs(null);
  }, [saveAs]);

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

  const hasUnsaved = save.status === "unsaved" || save.status === "error";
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

  // 保存していない変更があるまま閉じようとしたら、ブラウザの確認を出す（文言は変えられない）
  useEffect(() => {
    if (!hasUnsaved) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (leaving.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasUnsaved]);

  // ⌘R / Ctrl+R / F5 で読み込み直すときは、ブラウザの確認の代わりに保存するかを聞く
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const reload = e.key === "F5" || ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "r");
      if (!reload || !hasUnsavedRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      if (unsavedAsk || saveAs) return;
      void confirmDiscard().then((ok) => {
        if (!ok) return;
        leaving.current = true;
        location.reload();
      });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [confirmDiscard, unsavedAsk, saveAs]);

  // ---- ブック ----

  /** 別のブックに切り替えたあと、画面を新しいブックに合わせる */
  const showBook = useCallback(
    (next: { workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo }) => {
      // テーブルの id（t1 など）はブックをまたいで重なるので、前の表の表示を先に捨てる
      grid.current?.setTable(null);
      setMenu(null);
      setTableMenu(null);
      setRenamingId(null);
      setPanelOpen(false);
      setSelection(single(0, 0));
      setError(null);
      setNotice(null);
      apply(next.workbook, next.activeTableId ?? undefined);
      setBook(next.book);
    },
    [apply],
  );

  const showBookList = useCallback(async () => {
    if (!engine) return;
    setBookList({ books: null });
    try {
      const r = await engine.request({ type: "listBooks" });
      setBookList((current) => (current ? { books: r.books } : current));
    } catch (e) {
      setBookList(null);
      fail(e);
    }
  }, [engine, fail]);

  const openBook = useCallback(
    async (target: SavedBook) => {
      if (!engine) return;
      setBookList(null);
      if (target.id === book.id && !hasUnsavedRef.current) return;
      if (grid.current && !(await grid.current.commitEdit())) {
        setError("入力中のセルの値が型に合いません。値を直すか、Esc で入力を取り消してから開いてください");
        return;
      }
      if (!(await confirmDiscard())) return;
      setBusy({ label: `「${target.name}」を開いています…`, loaded: 0, total: 0 });
      try {
        const r = await engine.request({ type: "openBook", bookId: target.id });
        if (!r.ok) {
          setError(r.message);
          return;
        }
        showBook(r);
        setRestoreSeconds(r.restoredMs / 1000);
      } catch (e) {
        fail(e);
      } finally {
        setBusy(null);
      }
    },
    [engine, book.id, confirmDiscard, showBook, fail],
  );

  const newBook = useCallback(async () => {
    if (!engine) return;
    if (grid.current && !(await grid.current.commitEdit())) {
      setError("入力中のセルの値が型に合いません。値を直すか、Esc で入力を取り消してください");
      return;
    }
    if (!(await confirmDiscard())) return;
    try {
      showBook(await engine.request({ type: "newBook" }));
      setRestoreSeconds(null);
    } catch (e) {
      fail(e);
    }
  }, [engine, confirmDiscard, showBook, fail]);

  const bookOps = useMemo(
    () => ({
      open: (b: SavedBook) => void openBook(b),
      chooseFile: () => openFileInput.current?.click(),
      rename: async (b: SavedBook, name: string) => {
        if (!engine) return null;
        const r = await engine.request({ type: "renameBook", bookId: b.id, name });
        if (!r.ok) return r.message;
        setBookList({ books: r.books });
        setBook(r.book);
        return null;
      },
      remove: async (b: SavedBook) => {
        if (!engine) return null;
        const r = await engine.request({ type: "deleteBook", bookId: b.id });
        if (!r.ok) return r.message;
        setBookList({ books: r.books });
        return null;
      },
    }),
    [engine, openBook],
  );

  useEffect(() => {
    if (book.name) document.title = `${book.name} - Sheetless`;
  }, [book.name]);

  // ⌘O / Ctrl+O で「開く」（ブラウザの「ファイルを開く」は出さない）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "o") return;
      e.preventDefault();
      if (document.querySelector("[role=dialog]") || status.kind !== "ready" || busy) return;
      void showBookList();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [showBookList, status.kind, busy]);

  /** 今のブックを専用ファイルに保存する（ダウンロード）。ブラウザの中への保存とは別 */
  const saveToFile = useCallback(async () => {
    if (!engine) return;
    if (grid.current && !(await grid.current.commitEdit())) {
      setError("入力中のセルの値が型に合わないため、ファイルに保存していません。値を直すか、Esc で入力を取り消してから保存してください");
      return;
    }
    const label = "ファイルを作っています（圧縮しています）…";
    setBusy({ label, loaded: 0, total: 0 });
    try {
      const r = await engine.request({ type: "saveFile" }, (loaded, total) => setBusy({ label, loaded, total }));
      if (!r.ok) {
        setError(r.message);
        return;
      }
      download(r.file, r.fileName);
      setNotice(`「${r.fileName}」に保存しました（ダウンロード）`);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }, [engine, fail]);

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

  // ---- CSV の読み込み ----

  const loadFile = useCallback(
    async (file: File, asNewBook = false) => {
      if (!engine || busy || importState) return;
      setError(null);
      if (!isCsvFile(file)) {
        setError(`「${file.name}」は読み込めません。CSVファイル（.csv）を選んでください`);
        return;
      }
      setBusy({ label: `「${file.name}」を確かめています…`, loaded: 0, total: 0 });
      try {
        const preview = await engine.request({ type: "previewCsv", file, fileName: file.name, asNewBook });
        setImportState({ phase: "types", preview, types: preview.columns.map((c) => c.type) });
      } catch (e) {
        setError(`「${file.name}」を読み込めませんでした。${message(e)}`);
      } finally {
        setBusy(null);
      }
    },
    [engine, busy, importState],
  );

  const runImport = async (state: ImportState) => {
    if (!engine) return;
    const { preview, types } = state;
    setImportState(null);
    const startedAt = performance.now();
    const label = `「${preview.tableName}」を読み込んでいます…`;
    setBusy({ label, loaded: 0, total: 0 });
    try {
      const result = await engine.request(
        { type: "importCsv", importId: preview.importId, columns: specsFor(preview, types) },
        (loaded, total) => setBusy({ label, loaded, total }),
      );
      if (result.status === "failures") {
        setImportState({ phase: "failures", preview, types, pendingId: result.pendingId, rowCount: result.rowCount, failures: result.failures });
        return;
      }
      timing.current = { tableId: result.tableId, startedAt };
      setLoadSeconds(null);
      if (result.book) showBook({ workbook: result.workbook, activeTableId: result.tableId, book: result.book });
      else apply(result.workbook, result.tableId);
      grid.current?.focus();
    } catch (e) {
      setError(`「${preview.tableName}」を読み込めませんでした。${message(e)}`);
      void engine.request({ type: "discardImport", importId: preview.importId }).catch(() => {});
    } finally {
      setBusy(null);
    }
  };

  const commitImport = async (state: Extract<ImportState, { phase: "failures" }>) => {
    if (!engine) return;
    setImportState(null);
    try {
      const r = await engine.request({ type: "commitImport", pendingId: state.pendingId });
      if (r.book) showBook({ workbook: r.workbook, activeTableId: r.tableId, book: r.book });
      else apply(r.workbook, r.tableId);
      grid.current?.focus();
    } catch (e) {
      fail(e);
    }
  };

  const retryImport = async (state: Extract<ImportState, { phase: "failures" }>) => {
    if (!engine) return;
    await engine.request({ type: "discardImport", importId: state.pendingId }).catch(() => {});
    setImportState({ phase: "types", preview: state.preview, types: state.types });
  };

  /**
   * ファイルからブックを開く（「開く」の「ファイルから開く…」と、専用ファイルのドロップ）。
   * 専用ファイルはそのまま、CSV は型を確かめてから、新しいブックとして開く
   */
  const openFromFile = async (file: File) => {
    if (!engine || busy || importState) return;
    setBookList(null);
    if (!isSheetlessFile(file) && !isCsvFile(file)) {
      setError(`「${file.name}」は開けません。Sheetless のファイル（.sheetless）か CSV ファイル（.csv）を選んでください`);
      return;
    }
    if (grid.current && !(await grid.current.commitEdit())) {
      setError("入力中のセルの値が型に合いません。値を直すか、Esc で入力を取り消してから開いてください");
      return;
    }
    if (!(await confirmDiscard())) return;
    if (isCsvFile(file)) {
      await loadFile(file, true);
      return;
    }
    const label = `「${file.name}」を開いています…`;
    setBusy({ label, loaded: 0, total: 0 });
    try {
      const r = await engine.request({ type: "openFile", file, fileName: file.name }, (loaded, total) => setBusy({ label, loaded, total }));
      if (!r.ok) {
        setError(r.message);
        return;
      }
      showBook(r);
      setRestoreSeconds(null);
      setNotice(`「${file.name}」を開きました`);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const cancelImport = (state: ImportState) => {
    setImportState(null);
    void engine?.request({ type: "discardImport", importId: state.preview.importId }).catch(() => {});
  };

  // ---- グリッドからの操作 ----

  const gridActions = useMemo<GridActions>(() => {
    const need = () => {
      if (!engine) throw new Error("計算エンジンがまだ起動していません");
      return engine;
    };
    return {
      fetchRows: async (tableId, start, count) => (await need().request({ type: "getRows", tableId, start, count })).columns,
      getEditText: async (tableId, row, columnId) =>
        (await need().request({ type: "getEditText", tableId, row, columnId })).text,
      setCell: async (tableId, row, columnId, input, addChoice) => {
        const r = await need().request({ type: "setCell", tableId, row, columnId, input, addChoice });
        if (!r.ok) return r;
        apply(r.workbook);
        if (r.typeNotice) setNotice(r.typeNotice);
        return { ok: true, display: r.display, table: r.workbook.tables.find((t) => t.id === tableId) ?? null };
      },
      clearCells: (tableId, range) => {
        need()
          .request({ type: "clearCells", tableId, range })
          .then((r) => apply(r.workbook), fail);
      },
      copyCells: (tableId, range, cut) => {
        const cells = (range.rowEnd - range.rowStart) * (range.colEnd - range.colStart);
        const text = need()
          .request({ type: "copyCells", tableId, range })
          .then((r) => r.text);
        writeClipboard(text)
          .then(async () => {
            if (cut) apply((await need().request({ type: "clearCells", tableId, range })).workbook);
            setNotice(`${nf.format(cells)}セルを${cut ? "切り取りました" : "コピーしました"}`);
          })
          .catch((e: unknown) => setError(`クリップボードに書き込めませんでした。${message(e)}`));
      },
      pasteCells: (tableId, row, col, values) => {
        need()
          .request({ type: "pasteCells", tableId, row, col, values })
          .then((r) => {
            apply(r.workbook);
            const notes: string[] = [];
            if (r.rowsAdded > 0) notes.push(`${nf.format(r.rowsAdded)}行を追加しました`);
            if (r.columnsAdded > 0) notes.push(`${nf.format(r.columnsAdded)}列を追加しました`);
            if (r.typeNotice) notes.push(r.typeNotice);
            if (r.rejected > 0) {
              setError(`${nf.format(r.rejected)}セルは型に合わないため貼り付けませんでした（${r.firstError ?? ""}）`);
            }
            setNotice(`${nf.format(r.applied)}セルを貼り付けました${notes.length ? `。${notes.join("。")}` : ""}`);
          }, fail);
      },
      resizeColumn: (tableId, columnId, width) => {
        need()
          .request({ type: "updateColumn", tableId, columnId, changes: { width } })
          .then((r) => (r.ok ? apply(r.workbook) : setError(r.message)), fail);
      },
      undo: () => void undo(),
      redo: () => void redo(),
      selectionChanged: (s) => setSelection(s),
      headerClicked: () => setPanelOpen(true),
      contextMenu: (kind, x, y) => setMenu({ kind, x, y }),
      zoomChanged: (z) => setZoom(z),
    };
  }, [engine, apply, fail, undo, redo]);

  // ---- 表の操作（ツールバー・列の設定） ----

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

  /** 選んだ行の数だけ、上（above）か下に行を足し、足した行を選ぶ */
  const insertRows = async (above: boolean) => {
    if (!engine || !activeTable || !range || !dataRange) return;
    const count = Math.max(1, selectedRows);
    const at = above ? dataRange.rowStart : Math.min(range.rowEnd, activeTable.rowCount);
    const r = await tableOp(engine.request({ type: "addRows", tableId: activeTable.id, at, count }));
    // 新しい表の情報がグリッドに届いてから選ぶ
    const col = selection.anchor.col;
    if (r) setTimeout(() => grid.current?.select({ anchor: { row: at, col }, focus: { row: at + count - 1, col } }));
  };

  const deleteRows = () => {
    if (!engine || !activeTable || !dataRange || selectedRows === 0) return;
    void tableOp(engine.request({ type: "deleteRows", tableId: activeTable.id, start: dataRange.rowStart, end: dataRange.rowEnd }));
  };

  /** 選んだ列の数だけ、左（left）か右に列を足し、足した列を選ぶ。型は最初に入力した値で決まる */
  const insertColumns = async (left: boolean, openPanel = false) => {
    if (!engine || !activeTable || !range || !dataRange) return;
    const count = Math.max(1, selectedCols);
    const at = left ? dataRange.colStart : Math.min(range.colEnd, activeTable.columns.length);
    const r = await tableOp(engine.request({ type: "addColumns", tableId: activeTable.id, at, count }));
    if (!r) return;
    if (openPanel) setPanelOpen(true);
    const row = selection.anchor.row;
    setTimeout(() => grid.current?.select({ anchor: { row, col: at }, focus: { row, col: at + count - 1 } }));
  };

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

  const pasteFromClipboard = () => {
    navigator.clipboard
      .readText()
      .then((text) => grid.current?.pasteText(text))
      .catch(() => setError(`クリップボードを読めませんでした。${MOD}V で貼り付けてください`))
      .finally(() => grid.current?.focus());
  };

  const menuItems = (kind: ContextMenuKind): MenuItem[] => {
    const rows = Math.max(1, selectedRows);
    const cols = Math.max(1, selectedCols);
    const clipboard: MenuItem[] = [
      { kind: "item", label: "切り取り", shortcut: `${MOD}X`, onSelect: () => grid.current?.copySelection(true) },
      { kind: "item", label: "コピー", shortcut: `${MOD}C`, onSelect: () => grid.current?.copySelection(false) },
      { kind: "item", label: "貼り付け", shortcut: `${MOD}V`, onSelect: pasteFromClipboard },
      { kind: "separator" },
    ];
    const rowItems: MenuItem[] = [
      { kind: "item", label: `上に${counted(rows, "行")}を挿入`, onSelect: () => void insertRows(true) },
      { kind: "item", label: `下に${counted(rows, "行")}を挿入`, onSelect: () => void insertRows(false) },
    ];
    const columnItems: MenuItem[] = [
      { kind: "item", label: `左に${counted(cols, "列")}を挿入`, onSelect: () => void insertColumns(true) },
      { kind: "item", label: `右に${counted(cols, "列")}を挿入`, onSelect: () => void insertColumns(false) },
    ];
    const deleteRowItem: MenuItem = {
      kind: "item",
      label: `${counted(selectedRows, "行")}を削除`,
      danger: true,
      disabled: selectedRows === 0,
      onSelect: deleteRows,
    };
    const deleteColumnItem: MenuItem = {
      kind: "item",
      label: `${counted(selectedCols, "列")}を削除`,
      danger: true,
      disabled: selectedCols === 0,
      onSelect: () => deleteColumns(selectedColumnIds()),
    };
    switch (kind) {
      case "row":
        return [...clipboard, ...rowItems, { kind: "separator" }, deleteRowItem];
      case "column":
        return [
          ...clipboard,
          ...columnItems,
          { kind: "item", label: "列の設定", disabled: selectedCols === 0, onSelect: () => setPanelOpen(true) },
          { kind: "separator" },
          deleteColumnItem,
        ];
      case "cell":
        return [...clipboard, ...rowItems, ...columnItems, { kind: "separator" }, deleteRowItem, deleteColumnItem];
    }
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
          setFrozen: (count) => void tableOp(engine.request({ type: "setFrozen", tableId: activeTable.id, count })),
          deleteColumn: (columnId) => deleteColumns([columnId]),
          confirm: setConfirm,
        }
      : null;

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
  const deleteTable = (table: TableInfo | null = activeTable) => {
    if (!engine || !table) return;
    setConfirm({
      title: "テーブルの削除",
      message: <p>テーブル「{table.name}」を削除しますか？「元に戻す」で取り消せます。</p>,
      confirmLabel: "削除する",
      danger: true,
      onConfirm: () => void tableOp(engine.request({ type: "deleteTable", tableId: table.id })),
    });
  };

  // ---- 計測 ----

  const onFrame = useCallback((info: FrameInfo, table: TableInfo | null) => {
    if (debug && window.__sheetless) {
      window.__sheetless.lastFrame = info;
      window.__sheetless.frames = (window.__sheetless.frames ?? 0) + 1;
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
    if (debug) window.__sheetless = { grid: g };
  }, []);

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    // 専用ファイルはブックとして開き、CSV は今のブックに表として足す
    if (file) void (isSheetlessFile(file) ? openFromFile(file) : loadFile(file));
  };

  const progress = busy && busy.total > 0 ? Math.floor((busy.loaded / busy.total) * 100) : null;
  const ready = engine !== null && status.kind === "ready";
  const selectedCells = range ? (range.rowEnd - range.rowStart) * (range.colEnd - range.colStart) : 0;

  return (
    <div className="app">
      <header className="topbar">
        <h1 className="app-title">Sheetless</h1>
        {book.name && (
          <span className="book-title" data-testid="book-name" title={book.id === null ? "まだ保存していないブック" : undefined}>
            {book.name}
          </span>
        )}
        <span className="spacer" />
        {status.kind === "ready" && (
          <span
            className={`save-status ${save.status}`}
            data-testid="save-status"
            data-status={save.status}
            title={save.message ?? (save.status === "unavailable" ? "閉じると内容は消えます" : undefined)}
          >
            {save.status === "saved" && book.id === null ? "まだ保存していません" : SAVE_LABELS[save.status]}
          </span>
        )}
        {status.kind === "ready" && (
          <button
            type="button"
            className="btn"
            disabled={busy !== null}
            title="今のブックを Sheetless のファイル（.sheetless）としてダウンロードします"
            onClick={() => void saveToFile()}
          >
            ファイルに保存
          </button>
        )}
        {status.kind === "ready" && (
          <button
            type="button"
            className="btn primary save-button"
            disabled={save.status === "saving" || save.status === "unavailable"}
            title={save.status === "unavailable" ? (save.message ?? "このブラウザでは保存できません") : `保存（${MOD}S）`}
            onClick={() => void saveNow()}
          >
            保存
          </button>
        )}
      </header>
      <div className="workspace">
        <aside className="sidebar" aria-label="テーブルの一覧">
          <div className="sidebar-book" role="group" aria-label="ブック">
            <button type="button" className="btn" disabled={!ready || busy !== null} onClick={() => void showBookList()}>
              開く
            </button>
            <button type="button" className="btn" disabled={!ready || busy !== null} onClick={() => void newBook()}>
              新しいブック
            </button>
          </div>
          <div className="sidebar-actions">
            <button type="button" className="btn primary" disabled={!ready || busy !== null} onClick={() => void createTable()}>
              新しいテーブル
            </button>
            <button type="button" className="btn" disabled={!ready || busy !== null} onClick={() => fileInput.current?.click()}>
              CSVを読み込む
            </button>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept=".csv,.txt,text/csv"
            hidden
            data-testid="csv-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void loadFile(file);
            }}
          />
          <input
            ref={openFileInput}
            type="file"
            accept=".sheetless,.csv,.txt,text/csv"
            hidden
            data-testid="open-file-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void openFromFile(file);
            }}
          />
          <nav className="table-list" aria-label="テーブル">
            <div className="section-label">テーブル</div>
            {tables.length === 0 ? (
              <p className="sidebar-empty">まだありません</p>
            ) : (
              tables.map((t) =>
                t.id === renamingId ? (
                  <TableNameEditor
                    key={t.id}
                    name={t.name}
                    onDone={(name) => {
                      setRenamingId(null);
                      if (name !== null) void renameTable(t.id, name);
                    }}
                  />
                ) : (
                  <button
                    key={t.id}
                    type="button"
                    className={`table-item${t.id === activeId ? " active" : ""}`}
                    aria-current={t.id === activeId ? "page" : undefined}
                    onClick={() => {
                      setActiveId(t.id);
                      setSelection(single(0, 0));
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setTableMenu({ tableId: t.id, x: e.clientX, y: e.clientY });
                    }}
                    onKeyDown={(e) => {
                      // キーボードでも開ける（メニューキー、Shift+F10）
                      if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
                      e.preventDefault();
                      const box = e.currentTarget.getBoundingClientRect();
                      setTableMenu({ tableId: t.id, x: box.left + 16, y: box.bottom });
                    }}
                  >
                    <span className="table-name">{t.name}</span>
                    <span className="table-rows">{nf.format(t.rowCount)}行</span>
                  </button>
                ),
              )
            )}
          </nav>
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
          <div className="table-toolbar" role="toolbar" aria-label="表の操作">
            {activeTable ? (
              <TableTitle key={activeTable.id} name={activeTable.name} onRename={(name) => renameTable(activeTable.id, name)} />
            ) : (
              <h2 className="table-title">表</h2>
            )}
            <span className="toolbar-sep" />
            <button
              type="button"
              className="btn"
              disabled={!workbook.undoLabel}
              title={workbook.undoLabel ? `元に戻す：${workbook.undoLabel}（⌘Z / Ctrl+Z）` : "元に戻す操作はありません"}
              onClick={() => void undo()}
            >
              元に戻す
            </button>
            <button
              type="button"
              className="btn"
              disabled={!workbook.redoLabel}
              title={workbook.redoLabel ? `やり直す：${workbook.redoLabel}（⇧⌘Z / Ctrl+Y）` : "やり直す操作はありません"}
              onClick={() => void redo()}
            >
              やり直す
            </button>
            {activeTable && (
              <>
                <span className="toolbar-sep" />
                <button type="button" className="btn" onClick={() => void insertRows(false)}>
                  行を追加
                </button>
                <button type="button" className="btn" disabled={selectedRows === 0} onClick={deleteRows}>
                  {counted(selectedRows, "行")}を削除
                </button>
                <button type="button" className="btn" onClick={() => void insertColumns(false, true)}>
                  列を追加
                </button>
                <button type="button" className={`btn${panelOpen ? " pressed" : ""}`} aria-pressed={panelOpen} onClick={() => setPanelOpen((o) => !o)}>
                  列の設定
                </button>
                <span className="spacer" />
                <button type="button" className="btn danger-outline" onClick={() => deleteTable()}>
                  テーブルを削除
                </button>
              </>
            )}
          </div>
          {error && (
            <div className="error-banner" role="alert">
              <span>{error}</span>
              <button type="button" className="btn" onClick={() => setError(null)}>
                閉じる
              </button>
            </div>
          )}
          <div className="table-body">
            <div className="grid-area">
              <GridHost table={activeTable} actions={gridActions} onFrame={onFrame} onReady={onReady} />
              {!activeTable && !busy && status.kind !== "connecting" && (
                <p className="empty-message">「新しいテーブル」を押すか、CSVファイルをここにドロップしてください</p>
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
            {panelOpen && activeTable && panelOps && (
              <ColumnPanel table={activeTable} colIndex={activeCol} ops={panelOps} onClose={() => setPanelOpen(false)} />
            )}
          </div>
        </main>
      </div>
      <footer className="statusbar">
        {activeTable && (
          <span data-testid="table-size">
            {nf.format(activeTable.rowCount)}行 × {nf.format(activeTable.columns.length)}列
          </span>
        )}
        {activeTable && selectedCells > 1 && range && (
          <span data-testid="selection-size">
            選択：{nf.format(range.rowEnd - range.rowStart)}行 × {nf.format(range.colEnd - range.colStart)}列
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
        {restoreSeconds !== null && (
          <span data-testid="restore-time" data-seconds={restoreSeconds.toFixed(3)}>
            前回の内容を復元：{restoreSeconds.toFixed(1)}秒
          </span>
        )}
        <span className="spacer" />
        <span role="status" data-engine-status={status.kind}>
          {status.kind === "connecting"
            ? "計算エンジン：起動中…"
            : status.kind === "ready"
              ? "計算エンジン：準備完了"
              : `計算エンジン：エラー（${status.message}）`}
        </span>
        {/* Excel と同じく右下に置く */}
        <ZoomControl zoom={zoom} onChange={(z) => grid.current?.setZoom(z)} />
      </footer>

      {importState?.phase === "types" && (
        <ImportTypesDialog
          preview={importState.preview}
          types={importState.types}
          onChangeType={(i, type) =>
            setImportState({ ...importState, types: importState.types.map((t, j) => (j === i ? type : t)) })
          }
          onImport={() => void runImport(importState)}
          onCancel={() => cancelImport(importState)}
        />
      )}
      {importState?.phase === "failures" && (
        <ImportFailuresDialog
          rowCount={importState.rowCount}
          failures={importState.failures}
          onAccept={() => void commitImport(importState)}
          onRetry={() => void retryImport(importState)}
        />
      )}
      {confirm && <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />}
      {bookList && (
        <OpenBookDialog books={bookList.books} currentId={book.id} ops={bookOps} onClose={() => setBookList(null)} />
      )}
      {unsavedAsk && (
        <UnsavedDialog
          bookName={book.name}
          onSave={() => answerUnsaved("save")}
          onDiscard={() => answerUnsaved("discard")}
          onCancel={() => answerUnsaved("cancel")}
        />
      )}
      {saveAs && <SaveAsDialog initialName={book.name} onSave={saveWithName} onCancel={cancelSaveAs} />}
      {menu && activeTable && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={menu.kind === "row" ? "行のメニュー" : menu.kind === "column" ? "列のメニュー" : "セルのメニュー"}
          items={menuItems(menu.kind)}
          onClose={closeMenu}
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

/** 右下の表示倍率。「−」「＋」で10%ずつ、つまみで自由に変える。倍率を押すと100%に戻す */
function ZoomControl({ zoom, onChange }: { zoom: number; onChange: (zoom: number) => void }) {
  const percent = Math.round(zoom * 100);
  // 10% の区切りに合わせて動かす（112% から「＋」なら 120%）
  const step = (dir: 1 | -1) => {
    const tens = dir > 0 ? Math.floor(percent / 10) + 1 : Math.ceil(percent / 10) - 1;
    onChange(clampZoom(tens / 10));
  };
  return (
    <div className="zoom-control" role="group" aria-label="表示倍率">
      <button type="button" className="btn" aria-label="縮小" title="縮小" disabled={zoom <= ZOOM_MIN} onClick={() => step(-1)}>
        −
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
      <button type="button" className="btn" aria-label="拡大" title="拡大" disabled={zoom >= ZOOM_MAX} onClick={() => step(1)}>
        ＋
      </button>
      <button type="button" className="btn zoom-value" title="100%に戻す" data-testid="zoom-value" onClick={() => onChange(1)}>
        {percent}%
      </button>
    </div>
  );
}

/** 左の一覧でテーブル名を変える入力欄。Enter か外を押すと確定（onDone に名前）、Esc でやめる（null） */
function TableNameEditor({ name, onDone }: { name: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(name);
  const done = useRef(false);
  const finish = (result: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(result === null || result.trim() === "" || result === name ? null : result);
  };
  return (
    <input
      className="table-item-input"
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

/** 入力欄の幅（size）に使う文字数。全角の文字は2文字分に数える */
function displayWidth(text: string): number {
  let n = 0;
  for (const ch of text) n += ch.codePointAt(0)! > 0xff ? 2 : 1;
  return n;
}

function TableTitle({ name, onRename }: { name: string; onRename: (name: string) => Promise<boolean> }) {
  const [value, setValue] = useState(name);
  useEffect(() => setValue(name), [name]);
  return (
    <input
      className="table-title-input"
      aria-label="テーブル名"
      value={value}
      size={Math.max(4, displayWidth(value) + 1)}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => {
        if (value.trim() === "") setValue(name);
        else if (value !== name) void onRename(value).then((ok) => ok || setValue(name));
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setValue(name);
          e.currentTarget.blur();
        }
      }}
    />
  );
}
