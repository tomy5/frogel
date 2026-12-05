import {
  ENGINE_PROTOCOL_VERSION,
  MAX_ROWS_PER_REQUEST,
  type EditResult,
  type EngineEvent,
  type EngineMessage,
  type EngineRequest,
  type EngineResult,
  type SavedBook,
} from "../shared/protocol";
import { CsvLoadError, importCsv, previewCsv, tableNameFromFile } from "./io/csvLoader";
import {
  BOOKS_KEY,
  MAX_BOOK_NAME,
  PrefixedStore,
  bookDeletePrefixes,
  checkBookName,
  newBookEntry,
  readBookIndex,
  type BookEntry,
  type BookIndex,
} from "./persist/books";
import { FILE_EXTENSION, FileFormatError, readSheetlessInto, writeSheetless } from "./file/sheetless";
import { ZipError } from "./file/zip";
import { saveWorkbook } from "./persist/save";
import { RestoreError, restoreInto, type KeyValueStore } from "./persist/snapshot";
import type { Table } from "./store/table";
import { defaultContext } from "./types/values";
import { EditError, Workbook } from "./workbook";

export type Emit = (message: EngineMessage) => void;

export type EngineOptions = {
  /** 保存先を開く。ないとき（または開けないとき）は保存しない */
  openStore?: () => Promise<KeyValueStore>;
  /** リクエストと関係なく画面へ知らせる */
  onEvent?: (event: EngineEvent) => void;
};

/** asNewBook：読み込んだ表を新しいブックとして開く（そのときのブックの名前） */
type PendingImport = { file: Blob; name: string; table: Table | null; asNewBook: string | null };

/**
 * 計算エンジン本体。Worker に届いたリクエストを処理する。
 * postMessage から切り離しておき、単体テストで直接呼べるようにする。
 */
export function createEngine(options: EngineOptions = {}) {
  /** 開いているブックの中身 */
  let wb = new Workbook(defaultContext);
  /** 開いているブック。entry が null なら、まだ一度も保存していない新しいブック */
  let book: { entry: BookEntry | null; name: string } = { entry: null, name: "ブック1" };
  const imports = new Map<string, PendingImport>();
  let nextImportId = 1;
  /** 保存先。開けなかったとき・保存を止めたときは null */
  let store: KeyValueStore | null = null;
  /** 保存してあるブックの一覧（store があるときだけ） */
  let index: BookIndex | null = null;
  /** 保存していない変更がある */
  let unsaved = false;
  /** 保存できない理由（store が null のとき） */
  let unavailableReason = "このブラウザでは保存できません";
  let opened = false;
  const notify = (event: EngineEvent) => options.onEvent?.(event);

  function pendingImport(id: string): PendingImport {
    const p = imports.get(id);
    if (!p) throw new EditError("読み込みの準備がなくなりました。もう一度ファイルを選んでください");
    return p;
  }

  /** 型に合わない入力などを、エラーではなく結果として返す操作 */
  function tryEdit(edit: () => void): EditResult {
    try {
      edit();
      return { ok: true, workbook: wb.info() };
    } catch (e) {
      if (!(e instanceof EditError)) throw e;
      return e.notInChoices ? { ok: false, message: e.message, notInChoices: true } : { ok: false, message: e.message };
    }
  }

  const bookInfo = () => ({ id: book.entry?.id ?? null, name: book.name });
  const savedBooks = (): SavedBook[] =>
    (index?.books ?? []).map((b) => ({ id: b.id, name: b.name, savedAt: b.savedAt })).sort((a, b) => b.savedAt - a.savedAt);

  /** 新しいブックの名前（保存してあるブックと重ならない「ブックN」） */
  function newBookName(): string {
    let n = 1;
    while (index?.books.some((b) => b.name === `ブック${n}`)) n++;
    return `ブック${n}`;
  }

  /**
   * ブックを切り替え、最初のテーブルを開く。テーブルがなければ（新しいブック）空の表を1つ用意する。開いたところを「保存済み」とする
   */
  function switchBook(next: Workbook, entry: BookEntry | null, name: string): string | null {
    wb = next;
    book = { entry, name };
    const activeTableId = wb.tables[0]?.id ?? wb.createTable(false);
    // 開いたときの空の表は、変更に数えない。ここから先の変更で「未保存」にする
    unsaved = false;
    wb.onChange = () => {
      if (unsaved) return;
      unsaved = true;
      if (store) notify({ type: "saveStatus", status: "unsaved" });
    };
    if (store) notify({ type: "saveStatus", status: "saved" });
    return activeTableId;
  }

  /** 起動したとき。保存先とブックの一覧を用意し、いつも新しいブックを開く */
  async function open(): Promise<EngineResult> {
    if (opened) return { workbook: wb.info(), activeTableId: wb.tables[0]?.id ?? null, book: bookInfo(), warning: null };
    opened = true;
    let warning: string | null = null;
    if (options.openStore) {
      try {
        const opening = await options.openStore();
        try {
          index = await readBookIndex(opening);
          store = opening;
        } catch (e) {
          // 壊れた一覧を上書きしないよう、保存もしない
          const reason = e instanceof RestoreError ? e.message : "保存されているブックの一覧を読めませんでした";
          unavailableReason = `${reason}。上書きして壊さないよう、保存を止めています`;
          warning = `${reason}。保存を止めています`;
        }
      } catch {
        warning = "このブラウザでは保存できません。閉じると内容は消えます";
        unavailableReason = warning;
      }
    }
    if (!store) notify(warning ? { type: "saveStatus", status: "unavailable", message: warning } : { type: "saveStatus", status: "unavailable" });
    const activeTableId = switchBook(new Workbook(defaultContext), null, newBookName());
    return { workbook: wb.info(), activeTableId, book: bookInfo(), warning };
  }

  /** 新しいブックにする（今のブックの変更を保存するかは、画面側で確かめてから呼ぶ） */
  function newBook(): EngineResult {
    const activeTableId = switchBook(new Workbook(defaultContext), null, newBookName());
    return { workbook: wb.info(), activeTableId, book: bookInfo() };
  }

  /** 保存してあるブックを開く。開けなければ今のブックのまま、理由を返す */
  async function openBook(bookId: string): Promise<EngineResult> {
    const entry = index?.books.find((b) => b.id === bookId);
    if (!store || !entry) return { ok: false, message: "ブックが見つかりません。一覧を開き直してください" };
    const started = performance.now();
    const next = new Workbook(defaultContext);
    try {
      await restoreInto(next, new PrefixedStore(store, entry.prefix));
    } catch (e) {
      const reason = e instanceof RestoreError ? e.message : "保存されているデータを読めませんでした";
      return { ok: false, message: `「${entry.name}」を開けませんでした：${reason}` };
    }
    const restoredMs = performance.now() - started;
    const activeTableId = switchBook(next, entry, entry.name);
    return { ok: true, workbook: wb.info(), activeTableId, book: bookInfo(), restoredMs };
  }

  /**
   * 「保存」。保存してあるブックなら上書きし、新しいブックなら name の名前で一覧に足す。
   * 前の保存から変わったところと、ブックの一覧を1つのトランザクションで書く
   */
  async function save(name?: string): Promise<EngineResult> {
    if (!store || !index) return { ok: false, message: unavailableReason };
    const now = Date.now();
    let entry: BookEntry;
    let nextIndex: BookIndex;
    if (book.entry) {
      entry = { ...book.entry, savedAt: now };
      nextIndex = { ...index, books: index.books.map((b) => (b.id === entry.id ? entry : b)) };
    } else {
      if (name === undefined) return { ok: false, message: "ブックの名前を入力してください", needName: true };
      const problem = checkBookName(index, name, null);
      if (problem) return { ok: false, message: problem, needName: true };
      ({ entry, index: nextIndex } = newBookEntry(index, name, now));
    }
    notify({ type: "saveStatus", status: "saving" });
    const result = await saveWorkbook(wb, store, { prefix: entry.prefix, extraPuts: [[BOOKS_KEY, nextIndex]] });
    if (!result.ok) {
      notify({ type: "saveStatus", status: "error", message: result.message });
      return result;
    }
    index = nextIndex;
    book = { entry, name: entry.name };
    unsaved = false;
    notify({ type: "saveStatus", status: "saved" });
    return { ok: true, book: bookInfo() };
  }

  /** 保存してあるブックの名前を変える（開いているブックでもよい） */
  async function renameBook(bookId: string, name: string): Promise<EngineResult> {
    const entry = index?.books.find((b) => b.id === bookId);
    if (!store || !index || !entry) return { ok: false, message: "ブックが見つかりません。一覧を開き直してください" };
    const problem = checkBookName(index, name, bookId);
    if (problem) return { ok: false, message: problem };
    const renamed = { ...entry, name: name.trim() };
    const nextIndex = { ...index, books: index.books.map((b) => (b.id === bookId ? renamed : b)) };
    await store.write([], [[BOOKS_KEY, nextIndex]]);
    index = nextIndex;
    if (book.entry?.id === bookId) book = { entry: renamed, name: renamed.name };
    return { ok: true, books: savedBooks(), book: bookInfo() };
  }

  /** ファイル名から、新しいブックの名前を作る（拡張子を除く） */
  function bookNameFromFile(fileName: string): string {
    const base = fileName.replace(/\.[^.]*$/, "").trim().slice(0, MAX_BOOK_NAME);
    return base === "" ? newBookName() : base;
  }

  /** 読み込んだ表を足す。新しいブックとして開く読み込みなら、その表だけのブックに切り替える */
  function addImported(p: PendingImport, table: Table) {
    if (p.asNewBook === null) {
      wb.addTable(table, undefined, true);
      return { tableId: table.id, workbook: wb.info() };
    }
    const next = new Workbook(defaultContext);
    next.addTable(table);
    // ファイルから開いただけなので、元に戻す操作の対象にも、保存していない変更にもしない
    next.history.clear();
    switchBook(next, null, p.asNewBook);
    return { tableId: table.id, workbook: wb.info(), book: bookInfo() };
  }

  /** 専用ファイルを新しいブックとして開く。開けなければ今のブックのまま、理由を返す */
  async function openFile(file: Blob, fileName: string, onProgress: (done: number, total: number) => void): Promise<EngineResult> {
    const next = new Workbook(defaultContext);
    try {
      await readSheetlessInto(next, file, onProgress);
    } catch (e) {
      if (!(e instanceof FileFormatError)) throw e;
      return { ok: false, message: `「${fileName}」を開けませんでした。${e.message}` };
    }
    const activeTableId = switchBook(next, null, bookNameFromFile(fileName));
    return { ok: true, workbook: wb.info(), activeTableId, book: bookInfo() };
  }

  /** 今のブックを専用ファイルの中身にする。ファイル名はブックの名前から作る */
  async function saveFile(onProgress: (done: number, total: number) => void): Promise<EngineResult> {
    try {
      const file = await writeSheetless(wb, { onProgress });
      const safe = book.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_");
      return { ok: true, file, fileName: `${safe}${FILE_EXTENSION}` };
    } catch (e) {
      if (!(e instanceof FileFormatError || e instanceof ZipError)) throw e;
      return { ok: false, message: e.message };
    }
  }

  /** 保存してあるブックを消す。開いているブックは消せない */
  async function deleteBook(bookId: string): Promise<EngineResult> {
    const entry = index?.books.find((b) => b.id === bookId);
    if (!store || !index || !entry) return { ok: false, message: "ブックが見つかりません。一覧を開き直してください" };
    if (book.entry?.id === bookId) {
      return { ok: false, message: "開いているブックは削除できません。別のブックを開くか、新しいブックにしてから削除してください" };
    }
    const nextIndex = { ...index, books: index.books.filter((b) => b.id !== bookId) };
    await store.write(await bookDeletePrefixes(store, entry), [[BOOKS_KEY, nextIndex]]);
    index = nextIndex;
    return { ok: true, books: savedBooks(), book: bookInfo() };
  }

  async function run(request: EngineRequest, emit: Emit): Promise<EngineResult> {
    const onProgress = (loaded: number, total: number) => emit({ id: request.id, kind: "progress", loaded, total });
    switch (request.type) {
      case "ping":
        return { protocolVersion: ENGINE_PROTOCOL_VERSION };
      case "open":
        return open();
      case "newBook":
        return newBook();
      case "listBooks":
        return { books: savedBooks() };
      case "openBook":
        return openBook(request.bookId);
      case "renameBook":
        return renameBook(request.bookId, request.name);
      case "deleteBook":
        return deleteBook(request.bookId);
      case "saveFile":
        return saveFile(onProgress);
      case "openFile":
        return openFile(request.file, request.fileName, onProgress);

      case "previewCsv": {
        const preview = await previewCsv(request.file, defaultContext());
        const importId = `i${nextImportId++}`;
        const tableName = tableNameFromFile(request.fileName);
        const asNewBook = request.asNewBook ? bookNameFromFile(request.fileName) : null;
        imports.set(importId, { file: request.file, name: tableName, table: null, asNewBook });
        return { importId, tableName, ...preview };
      }
      case "importCsv": {
        const p = pendingImport(request.importId);
        const { table, failures } = await importCsv(p.file, request.columns, {
          id: wb.newTableId(),
          name: p.name,
          ctx: defaultContext(),
          onProgress,
        });
        if (failures.length > 0) {
          p.table = table;
          return { status: "failures", pendingId: request.importId, rowCount: table.rowCount, failures };
        }
        imports.delete(request.importId);
        return { status: "done", ...addImported(p, table) };
      }
      case "commitImport": {
        const p = pendingImport(request.pendingId);
        if (!p.table) throw new EditError("読み込みの準備がなくなりました。もう一度ファイルを選んでください");
        imports.delete(request.pendingId);
        return addImported(p, p.table);
      }
      case "discardImport": {
        // 読み込んだ表だけを捨てる（型を選び直す）か、準備ごと捨てる
        const p = imports.get(request.importId);
        if (p?.table) p.table = null;
        else imports.delete(request.importId);
        return { workbook: wb.info() };
      }

      case "getRows": {
        const table = wb.table(request.tableId);
        const count = Math.min(request.count, MAX_ROWS_PER_REQUEST);
        return { start: request.start, columns: table.readRows(request.start, count) };
      }
      case "getEditText":
        return { text: wb.getEditText(request.tableId, request.row, request.columnId) };
      case "createTable": {
        const tableId = wb.createTable();
        return { tableId, workbook: wb.info() };
      }
      case "setCell": {
        let done = { col: -1, typeNotice: null as string | null };
        const result = tryEdit(() => {
          done = wb.setCell(request.tableId, request.row, request.columnId, request.input, request.addChoice ?? false);
        });
        if (!result.ok) return result;
        const display = done.col < 0 ? "" : (wb.table(request.tableId).readRows(request.row, 1)[done.col]?.[0] ?? "");
        return { ...result, display, typeNotice: done.typeNotice };
      }
      case "pasteCells": {
        const summary = wb.pasteCells(request.tableId, request.row, request.col, request.values);
        return { ...summary, workbook: wb.info() };
      }
      case "clearCells":
        wb.clearCells(request.tableId, request.range);
        return { workbook: wb.info() };
      case "copyCells":
        return { text: wb.copyCells(request.tableId, request.range) };
      case "addRows":
        wb.addRows(request.tableId, request.at, request.count);
        return { workbook: wb.info() };
      case "deleteRows":
        wb.deleteRows(request.tableId, request.start, request.end);
        return { workbook: wb.info() };

      case "addColumns": {
        const columnIds = wb.addColumns(request.tableId, request.at, request.count);
        return { columnIds, workbook: wb.info() };
      }
      case "deleteColumns":
        return tryEdit(() => wb.deleteColumns(request.tableId, request.columnIds));
      case "updateColumn":
        return tryEdit(() => wb.updateColumn(request.tableId, request.columnId, request.changes));
      case "countChoiceUse":
        return { count: wb.countChoiceUse(request.tableId, request.columnId, request.optionId) };
      case "previewTypeChange":
        return wb.previewTypeChange(request.tableId, request.columnId, request.columnType);
      case "changeType":
        wb.changeType(request.tableId, request.columnId, request.columnType);
        return { workbook: wb.info() };
      case "setFrozen":
        wb.setFrozen(request.tableId, request.count);
        return { workbook: wb.info() };

      case "renameTable":
        return tryEdit(() => wb.renameTable(request.tableId, request.name));
      case "duplicateTable": {
        const tableId = wb.duplicateTable(request.tableId);
        return { tableId, workbook: wb.info() };
      }
      case "deleteTable":
        wb.deleteTable(request.tableId);
        return { workbook: wb.info() };
      case "save":
        return save(request.name);
      case "undo": {
        const label = wb.undo();
        return { workbook: wb.info(), label };
      }
      case "redo": {
        const label = wb.redo();
        return { workbook: wb.info(), label };
      }
      default: {
        const unknownType: string = (request as { type: string }).type;
        throw new EditError(`不明な操作です：${unknownType}`);
      }
    }
  }

  return {
    /** 開いているブックの中身（テスト用） */
    get workbook() {
      return wb;
    },
    async handle(request: EngineRequest, emit: Emit): Promise<EngineMessage> {
      try {
        return { id: request.id, kind: "result", result: await run(request, emit) };
      } catch (error) {
        const message =
          error instanceof CsvLoadError || error instanceof EditError
            ? error.message
            : `予期しないエラーが起きました：${error instanceof Error ? error.message : String(error)}`;
        return { id: request.id, kind: "error", error: message };
      }
    },
  };
}
