import { writeCsv } from "./io/csvWriter";
import { MAX_TEXT_LENGTH } from "../shared/textLimit";
import { MAX_FRACTION_DIGITS, MAX_SIGNIFICANT_DIGITS } from "./io/parseNumber";
import type { Delimiter } from "./io/csvTokenizer";
import { TYPE_LABELS } from "../shared/schema";
import {
  ENGINE_PROTOCOL_VERSION,
  MAX_ROWS_PER_REQUEST,
  NOTHING_TO_SAVE,
  type EditResult,
  type EngineEvent,
  type EngineMessage,
  type EngineRequest,
  type EngineResult,
  type FileFormat,
  type FindQuery,
  type FindResult,
  type ImportColumnSpec,
  type ReplaceResult,
  type SavedBook,
} from "../shared/protocol";
import { readXlsx, SpreadsheetError, type ReadSheets } from "./file/xlsxReader";
import { isCompoundFile, readXls } from "./file/xlsReader";
import { errorsIn, mergesIn, regionToTable } from "./file/sheetGrid";
import { XmlError } from "./file/xml";
import { importNotices, type ImportNoticePart } from "./io/importNotices";
import { CsvLoadError, delimiterFromFileName, importCsv, previewCsv, tableNameFromFile, type DelimiterChoice } from "./io/csvLoader";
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
import { XlsxError, writeXlsx } from "./file/xlsx";
import { FILE_EXTENSION, FileFormatError, readIshkInto, writeIshk } from "./file/ishk";
import { ZipError } from "./file/zip";
import { tableFromClipboardHtml, tableToClipboard } from "./file/tableClipboard";
import type { Table } from "./store/table";
import { saveWorkbook } from "./persist/save";
import { markAllUnsaved, RestoreError, restoreInto, type KeyValueStore } from "./persist/snapshot";
import { defaultContext } from "./types/values";
import { cellEditText, findInTable, replacementsInTable, SearchTimeoutError, tableStamp, type MatchRunner } from "./search/find";
import { compileSearch } from "./search/matcher";
import { LocalRunner } from "./search/runner";
import { EditError, Workbook } from "./workbook";
import { conditionFromCell, filterValues, FilterError, matchRows, predicateForAll } from "./query/filter";
import type { ColumnFilter, FilterCondition } from "../shared/protocol";

export type Emit = (message: EngineMessage) => void;

export type EngineOptions = {
  /** 保存先を開く。ないとき（または開けないとき）は保存しない */
  openStore?: () => Promise<KeyValueStore>;
  /** リクエストと関係なく画面へ知らせる */
  onEvent?: (event: EngineEvent) => void;
  /**
   * 正規表現の照らし合わせの受け持ちを作る。Worker では検索用の Worker に任せ、時間がかかりすぎたら止める。
   * ないとき（単体テスト）は同じスレッドで照らし合わせる
   */
  createRegexRunner?: () => MatchRunner;
};

/** ほかのメッセージに順番を譲る（setTimeout より待ちが短い） */
function yieldToEvents(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}


/**
 * 計算エンジン本体。Worker に届いたリクエストを処理する。
 * postMessage から切り離しておき、単体テストで直接呼べるようにする。
 */
/** ファイル名に使えない文字（\ / : * ? " < > | と制御文字）を _ にする */
function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_");
}

export function createEngine(options: EngineOptions = {}) {
  /** 開いているブックの中身 */
  let wb = new Workbook(defaultContext);
  /** 開いているブック。entry が null なら、まだ一度も保存していない新しいブック */
  let book: { entry: BookEntry | null; name: string } = { entry: null, name: "ブック1" };
  /** 保存先。開けなかったとき・保存を止めたときは null */
  let store: KeyValueStore | null = null;
  /** 保存してあるブックの一覧（store があるときだけ） */
  let index: BookIndex | null = null;
  /** 保存していない変更がある */
  let unsaved = false;
  /** 中身が変わるたびに増える番号（ファイルに書いているあいだに変わったかを見分ける） */
  let revision = 0;
  /** 保存できない理由（store が null のとき） */
  let unavailableReason = "このブラウザでは保存できません";
  let opened = false;
  const notify = (event: EngineEvent) => options.onEvent?.(event);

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
    // 計算列は式だけを保存しているので、開いたら計算する（TODAY() も今日の日付になる）
    wb.recalc();
    const activeTableId = wb.tables[0]?.id ?? wb.createTable(false);
    // 開いたときの状態を「保存したとき」とする。ここから中身が変われば「未保存」にする
    // （空の行・列・テーブルを足す・消すだけなら変わったことにしない。元に戻して保存したときの状態に戻れば「保存済み」に戻す）
    wb.markSaved();
    unsaved = false;
    wb.onChange = () => {
      revision++;
      const now = wb.contentChanged();
      if (now === unsaved) return;
      unsaved = now;
      notify({ type: "saveStatus", status: now ? "unsaved" : "saved" });
    };
    // ブラウザの中に保存できなくても、手元のファイルには保存できるので、変更の有無はいつも知らせる
    notify({ type: "saveStatus", status: "saved" });
    return activeTableId;
  }

  /** 起動したとき。保存先とブックの一覧を用意し、いつも新しいブックを開く */
  async function open(): Promise<EngineResult> {
    if (opened) return { workbook: wb.info(), activeTableId: wb.tables[0]?.id ?? null, book: bookInfo(), warning: null, storage: store !== null };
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
    const activeTableId = switchBook(new Workbook(defaultContext), null, newBookName());
    return { workbook: wb.info(), activeTableId, book: bookInfo(), warning, storage: store !== null };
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
   * 「保存」。保存してあるブックなら上書きし、新しいブックなら name の名前で一覧に足す。asNew（名前を付けて保存）なら、保存してあるブックでも name の名前で新しいブックとして足し、以後はそちらを開いている（元のブックは前の保存のまま）。
   * 前の保存から変わったところと、ブックの一覧を1つのトランザクションで書く
   */
  async function save(name?: string, asNew = false, removeBlanks = false): Promise<EngineResult> {
    if (!store || !index) return { ok: false, message: unavailableReason };
    if (wb.isBlank()) return { ok: false, message: NOTHING_TO_SAVE };
    // 空のテーブル・行・列は、利用者が確かめてから消して保存する（開いたときに空のものが出てこないように）
    let removed = false;
    if (wb.hasBlanks()) {
      if (!removeBlanks) return { ok: false, message: "空のテーブル・行・列があります", needRemoveBlanks: true };
      removed = wb.removeBlanks();
    }
    const withWorkbook = <T extends object>(result: T) => (removed ? { ...result, workbook: wb.info() } : result);
    const now = Date.now();
    let entry: BookEntry;
    let nextIndex: BookIndex;
    let restoreDeletes: (() => void) | null = null;
    if (book.entry && !asNew) {
      entry = { ...book.entry, savedAt: now };
      nextIndex = { ...index, books: index.books.map((b) => (b.id === entry.id ? entry : b)) };
    } else {
      if (name === undefined) return withWorkbook({ ok: false, message: "ブックの名前を入力してください", needName: true });
      const problem = checkBookName(index, name, null);
      if (problem) return withWorkbook({ ok: false, message: problem, needName: true });
      ({ entry, index: nextIndex } = newBookEntry(index, name, now));
      // 保存してあるブックを別の名前で保存する：新しい場所には何もないので、全部を書く
      if (book.entry) restoreDeletes = markAllUnsaved(wb);
    }
    notify({ type: "saveStatus", status: "saving" });
    const result = await saveWorkbook(wb, store, { prefix: entry.prefix, extraPuts: [[BOOKS_KEY, nextIndex]] });
    if (!result.ok) {
      restoreDeletes?.();
      notify({ type: "saveStatus", status: "error", message: result.message });
      return withWorkbook(result);
    }
    index = nextIndex;
    book = { entry, name: entry.name };
    wb.markSaved();
    unsaved = false;
    notify({ type: "saveStatus", status: "saved" });
    return withWorkbook({ ok: true, book: bookInfo() });
  }

  /** 保存してあるブックの名前を変える（開いているブックでもよい）。bookId が null なら、開いている保存前のブックの名前を変える */
  async function renameBook(bookId: string | null, name: string): Promise<EngineResult> {
    if (bookId === null) {
      if (book.entry) return { ok: false, message: "ブックが見つかりません。一覧を開き直してください" };
      const problem = index ? checkBookName(index, name, null) : name.trim() === "" ? "ブックの名前を入力してください" : null;
      if (problem) return { ok: false, message: problem };
      book = { entry: null, name: name.trim() };
      return { ok: true, books: savedBooks(), book: bookInfo() };
    }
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

  /**
   * CSV・TSV を新しいブックとして開く。型は先頭の行から推測し、確かめる画面は出さない。
   * 推測した型に合わない値が後ろの行にあれば、値を消さないよう、その列をテキストの列にして読み直し、知らせる
   */
  async function openCsv(
    file: Blob,
    fileName: string,
    onProgress: (done: number, total: number) => void,
    truncateLongText = false,
  ): Promise<EngineResult> {
    // .tsv はタブ区切り、.csv はカンマ区切り、.txt などは1行目から決める
    const delimiter = delimiterFromFileName(fileName);
    try {
      const loaded = await loadDelimited(file, tableNameFromFile(fileName), delimiter, onProgress, truncateLongText);
      if ("needTruncate" in loaded) return { ok: false, message: loaded.needTruncate, needTruncate: true };
      const { table, notice } = loaded;
      const next = new Workbook(defaultContext);
      next.addTable(table);
      // ファイルから開いただけなので、元に戻す操作の対象にも、保存していない変更にもしない
      next.history.clear();
      const activeTableId = switchBook(next, null, bookNameFromFile(fileName));
      return { ok: true, workbook: wb.info(), activeTableId, book: bookInfo(), notice };
    } catch (e) {
      if (!(e instanceof CsvLoadError)) throw e;
      return { ok: false, message: `「${fileName}」を開けませんでした。${e.message}` };
    }
  }

  /**
   * 区切り文字のテキストを、1行目を列名にしてテーブルにする。型は先頭の行から推測する。
   * 推測した型に合わない値が後ろの行にあれば、値を消さないよう、その列をテキストの列にして読み直し、知らせる（notice）
   */
  async function loadDelimited(
    file: Blob,
    name: string,
    delimiter: DelimiterChoice,
    onProgress?: (done: number, total: number) => void,
    truncateLongText = false,
  ): Promise<{ table: Table; notice: string | null } | { needTruncate: string }> {
    const ctx = defaultContext();
    {
      const preview = await previewCsv(file, ctx, delimiter);
      const specs: ImportColumnSpec[] = preview.columns.map((c) => ({ type: c.type, format: c.format, options: c.options }));
      const options = { id: "t1", name, ctx, delimiter, truncateLongText, ...(onProgress && { onProgress }) };
      let { table, failures, rounded, tooLong } = await importCsv(file, specs, options);
      if (failures.length > 0) {
        const failed = new Set(failures.map((f) => f.columnName));
        ({ table, rounded, tooLong } = await importCsv(file, specs.map((spec, i) => (failed.has(preview.columns[i]!.name) ? { type: "text" } : spec)), options));
      }
      const notices = importNotices([{ failures, rounded, tooLong }], truncateLongText);
      if ("needTruncate" in notices) return notices;
      const notice = notices.list.length > 0 ? notices.list.join("。") : null;
      return { table, notice };
    }
  }

  /** Excel 形式（.xlsx・.xlsm・.xls）を新しいブックとして開く。シート（Excel の「テーブル」があればそれぞれ）を1つずつテーブルにする */
  async function openExcel(
    file: Blob,
    fileName: string,
    onProgress: (done: number, total: number) => void,
    truncateLongText = false,
  ): Promise<EngineResult> {
    const fail = (message: string): EngineResult => ({ ok: false, message: `「${fileName}」を開けませんでした。${message}` });
    try {
      const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
      let read: ReadSheets;
      if (head[0] === 0x50 && head[1] === 0x4b) read = await readXlsx(file, onProgress);
      else if (isCompoundFile(head)) read = await readXls(file, onProgress);
      else return fail("Excel のファイルではないようです（.xlsx・.xls のどちらの形式でもありません）");
      const ctx = defaultContext();
      const next = new Workbook(defaultContext);
      const parts: ImportNoticePart[] = [];
      const tables: Table[] = [];
      let formulas = 0;
      let uncalculated = 0;
      let errors = 0;
      let merges = 0;
      const regions = read.sheets.flatMap((grid) => grid.regions().map((region) => ({ grid, region })));
      for (const grid of read.sheets) {
        if (grid.regions().length === 0) continue;
        formulas += grid.formulas;
        uncalculated += grid.uncalculated;
      }
      for (const { grid, region } of regions) {
        const { table, failures, rounded, tooLong } = regionToTable(grid, region, { id: next.newTableId(), ctx, truncateLongText });
        tables.push(table);
        errors += errorsIn(grid, region);
        merges += mergesIn(grid, region);
        parts.push({ failures, rounded, tooLong, ...(regions.length > 1 && { tableName: table.name }) });
      }
      if (tables.length === 0) return fail("表として読める値がありません（空のシートだけでした）");
      const notices = importNotices(parts, truncateLongText);
      if ("needTruncate" in notices) return { ok: false, message: notices.needTruncate, needTruncate: true };
      for (const table of tables) next.addTable(table);
      // ファイルから開いただけなので、元に戻す操作の対象にも、保存していない変更にもしない
      next.history.clear();
      const list = notices.list;
      const count = (n: number) => n.toLocaleString("ja-JP");
      if (formulas > 0) {
        list.push(
          `数式のセル${count(formulas)}件は、計算された値で読みました` +
            (uncalculated > 0 ? `（うち${count(uncalculated)}件は計算された値がファイルになかったため、空にしました）` : ""),
        );
      }
      if (errors > 0) list.push(`エラー値（#DIV/0! など）のセル${count(errors)}件は、空にしました`);
      if (merges > 0) list.push(`結合したセル${count(merges)}か所は、左上の値だけを残しました`);
      if (read.hiddenSheets > 0) list.push(`隠したシート${count(read.hiddenSheets)}枚は読みませんでした`);
      const opened = `「${fileName}」を開きました（${tables.map((t) => `「${t.name}」`).join("・")}）`;
      const notice = list.length > 0 ? `${opened}。${list.join("。")}` : null;
      const activeTableId = switchBook(next, null, bookNameFromFile(fileName));
      return { ok: true, workbook: wb.info(), activeTableId, book: bookInfo(), notice, font: read.font?.name ?? null };
    } catch (e) {
      if (e instanceof SpreadsheetError || e instanceof ZipError || e instanceof XmlError) return fail(e.message);
      throw e;
    }
  }

  /** テーブルをまるごとクリップボードの形にする */
  async function copyTable(tableId: string): Promise<EngineResult> {
    const table = wb.tables.find((t) => t.id === tableId);
    if (!table) return { ok: false, message: "テーブルが見つかりません。左の一覧からテーブルを選び直してください" };
    try {
      const { text, html } = await tableToClipboard(table);
      return { ok: true, text, html, rows: table.rowCount };
    } catch (e) {
      if (!(e instanceof FileFormatError || e instanceof ZipError)) throw e;
      return { ok: false, message: e.message };
    }
  }

  /** クリップボードの中身をテーブルとして貼る（INOSHIKA のテーブルならそのまま、ほかはタブ区切りの表として読む） */
  async function pasteTable(afterTableId: string | null, html: string, text: string, truncateLongText = false): Promise<EngineResult> {
    let notice: string | null = null;
    let source: Table | null;
    try {
      source = await tableFromClipboardHtml(html);
    } catch (e) {
      if (!(e instanceof FileFormatError || e instanceof ZipError)) throw e;
      return { ok: false, message: `貼り付けられませんでした。${e.message}` };
    }
    if (!source) {
      if (text.trim() === "") return { ok: false, message: "クリップボードに貼り付けられる表がありません" };
      try {
        const loaded = await loadDelimited(new Blob([text]), wb.newTableName(), "\t", undefined, truncateLongText);
        if ("needTruncate" in loaded) return { ok: false, message: loaded.needTruncate, needTruncate: true };
        ({ table: source, notice } = loaded);
      } catch (e) {
        if (!(e instanceof CsvLoadError)) throw e;
        return { ok: false, message: `貼り付けられませんでした。${e.message}` };
      }
    }
    const tableId = wb.pasteTable(source, afterTableId);
    return { ok: true, tableId, workbook: wb.info(), notice };
  }

  /** 専用ファイルを新しいブックとして開く。開けなければ今のブックのまま、理由を返す */
  async function openFile(file: Blob, fileName: string, onProgress: (done: number, total: number) => void): Promise<EngineResult> {
    const next = new Workbook(defaultContext);
    try {
      await readIshkInto(next, file, onProgress);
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
      if (wb.isBlank()) return { ok: false, message: NOTHING_TO_SAVE };
      // 空のテーブル・行・列は、ファイルにだけ入れない（ブックの中身は変えない）
      const file = await writeIshk({ tables: wb.tablesWithoutBlanks() }, { onProgress });
      return { ok: true, file, fileName: `${safeFileName(book.name)}${FILE_EXTENSION}` };
    } catch (e) {
      if (!(e instanceof FileFormatError || e instanceof ZipError)) throw e;
      return { ok: false, message: e.message };
    }
  }

  /** 手元のファイルに保存する中身。空のテーブル・行・列は入れない（ダウンロードと同じ） */
  async function fileContent(format: FileFormat, onProgress: (done: number, total: number) => void): Promise<EngineResult> {
    if (wb.isBlank()) return { ok: false, message: NOTHING_TO_SAVE };
    const at = revision;
    const tables = wb.tablesWithoutBlanks();
    try {
      if (format === "csv" || format === "tsv") {
        const label = format === "csv" ? "CSV" : "TSV";
        if (tables.length > 1) {
          return {
            ok: false,
            message: `${label} のファイルに入るのはテーブル1つだけです（今は${tables.length}つ）。「名前を付けて保存」で INOSHIKA 形式（.ishk）か Excel 形式（.xlsx）を選んで保存してください`,
          };
        }
        return { ok: true, file: await writeCsv(tables[0]!, onProgress, format === "tsv" ? "\t" : ","), revision: at, renamed: [] };
      }
      if (format === "xlsx") {
        const { file, renamed } = await writeXlsx(tables, { onProgress });
        return { ok: true, file, revision: at, renamed };
      }
      return { ok: true, file: await writeIshk({ tables }, { onProgress }), revision: at, renamed: [] };
    } catch (e) {
      if (!(e instanceof FileFormatError || e instanceof XlsxError || e instanceof ZipError)) throw e;
      return { ok: false, message: e.message };
    }
  }

  /** 手元のファイルに書けた。書いているあいだに中身が変わっていなければ「保存済み」にする */
  function fileSaved(at: number, name: string): EngineResult {
    book = { entry: null, name: name.trim().slice(0, MAX_BOOK_NAME) || book.name };
    const saved = at === revision;
    if (saved) {
      wb.markSaved();
      unsaved = false;
      notify({ type: "saveStatus", status: "saved" });
    }
    return { ok: true, book: bookInfo(), saved };
  }

  /** テーブル1つを CSV（delimiter が "\t" なら TSV）にする。ファイル名はテーブルの名前から作る */
  async function exportCsv(tableId: string, delimiter: Delimiter, onProgress: (done: number, total: number) => void): Promise<EngineResult> {
    const table = wb.tables.find((t) => t.id === tableId);
    if (!table) return { ok: false, message: "テーブルが見つかりません。左の一覧からテーブルを選び直してください" };
    const extension = delimiter === "\t" ? "tsv" : "csv";
    const kept = wb.isBlankTable(table) ? undefined : wb.tablesWithoutBlanks().find((t) => t.id === tableId);
    if (!kept) return { ok: false, message: "このテーブルは空なので、書き出すものがありません" };
    return { ok: true, file: await writeCsv(kept, onProgress, delimiter), fileName: `${safeFileName(table.name)}.${extension}` };
  }

  /** ブック全体を Excel 形式にする。ファイル名はブックの名前から作る */
  async function exportXlsx(onProgress: (done: number, total: number) => void): Promise<EngineResult> {
    try {
      if (wb.isBlank()) return { ok: false, message: NOTHING_TO_SAVE };
      const { file, renamed } = await writeXlsx(wb.tablesWithoutBlanks(), { onProgress });
      return { ok: true, file, fileName: `${safeFileName(book.name)}.xlsx`, renamed };
    } catch (e) {
      if (!(e instanceof XlsxError || e instanceof ZipError)) throw e;
      return { ok: false, message: e.message };
    }
  }

  // ---- 検索と置換 ----

  const localRunner = new LocalRunner();
  let regexRunner: MatchRunner | null = null;
  /** 正規表現は（あれば）検索用の Worker で、ふつうの検索は同じスレッドで照らし合わせる（爆発しないため） */
  const runnerFor = (query: FindQuery): MatchRunner =>
    query.regex ? (regexRunner ??= options.createRegexRunner?.() ?? localRunner) : localRunner;
  /** 検索の番号。新しい検索が来たら増やし、前の検索はそれを見てやめる */
  let findGeneration = 0;

  /**
   * テーブルを探す。順番待ちの外で呼ばれ、少しずつ進めてほかのメッセージに順番を譲る。
   * 新しい検索が来た・ブックが替わった・表が変わったときはやめて "stopped" を返す（画面は新しい表で探し直す）
   */
  async function find(tableId: string, query: FindQuery, onProgress: (done: number, total: number) => void): Promise<FindResult> {
    const generation = ++findGeneration;
    const compiled = compileSearch(query);
    if (!compiled.ok) return { status: "error", message: compiled.message };
    const current = wb;
    const table = current.tables.find((t) => t.id === tableId);
    if (!table) return { status: "stopped" };
    const unchanged = tableStamp(table);
    const control = {
      shouldStop: () => generation !== findGeneration || wb !== current || !current.tables.includes(table) || !unchanged(),
      pause: yieldToEvents,
      onProgress,
    };
    try {
      const found = await findInTable(table, query, runnerFor(query), control);
      if (!found || control.shouldStop()) return { status: "stopped" };
      return { status: "done", ...found };
    } catch (e) {
      if (generation !== findGeneration) return { status: "stopped" };
      if (e instanceof SearchTimeoutError) return { status: "error", message: e.message };
      throw e;
    }
  }

  /** 1つのセルの当たる所を置き換える */
  async function replaceCell(tableId: string, row: number, col: number, query: FindQuery, replacement: string): Promise<ReplaceResult> {
    const compiled = compileSearch(query);
    if (!compiled.ok) return { ok: false, message: compiled.message };
    const table = wb.table(tableId);
    const text = cellEditText(table, row, col);
    if (text === null) return { ok: false, message: "このセルには探す文字が見つかりません" };
    try {
      const [next] = await runnerFor(query).replace(query, replacement, [text]);
      if (next === null || next === undefined) return { ok: false, message: "このセルには探す文字が見つかりません" };
      const applied = next === text ? { applied: 0, rejected: 0, firstError: null, tooLong: 0, firstTooLong: null } : wb.applyReplacements(tableId, [{ col, row, text: next }], "置換");
      return { ok: true, workbook: wb.info(), ...applied };
    } catch (e) {
      if (e instanceof SearchTimeoutError) return { ok: false, message: e.message };
      throw e;
    }
  }

  /** テーブル全体の当たる所を置き換える。先に全部の新しい文字を作ってから、1回の「元に戻す」にまとめて書く */
  async function replaceAll(tableId: string, query: FindQuery, replacement: string, onProgress: (done: number, total: number) => void): Promise<ReplaceResult> {
    const compiled = compileSearch(query);
    if (!compiled.ok) return { ok: false, message: compiled.message };
    const table = wb.table(tableId);
    try {
      // 順番待ちの中で行うので、作っているあいだに表は変わらない
      const edits = await replacementsInTable(table, query, replacement, runnerFor(query), { shouldStop: () => false, pause: yieldToEvents, onProgress });
      const applied = wb.applyReplacements(tableId, edits ?? [], "すべて置換");
      return { ok: true, workbook: wb.info(), ...applied };
    } catch (e) {
      if (e instanceof SearchTimeoutError) return { ok: false, message: e.message };
      throw e;
    }
  }

  // ---- 絞り込み ----

  /**
   * 条件で絞り込み直す（見た目だけの設定なので、元に戻す記録にも保存していない変更にもしない）。
   * 順番待ちの中で、少しずつ進めてほかのメッセージに順番を譲る。条件が正しくなければ理由を返す
   */
  async function applyFilter(tableId: string, filters: ColumnFilter[], onProgress: (done: number, total: number) => void): Promise<EditResult> {
    const table = wb.table(tableId);
    if (filters.length === 0) {
      table.setFilter([], null);
      return { ok: true, workbook: wb.info() };
    }
    try {
      const predicate = predicateForAll(table, filters, defaultContext());
      const shown = await matchRows(table, predicate, { shouldStop: () => false, pause: yieldToEvents, onProgress });
      table.setFilter(filters, shown);
      return { ok: true, workbook: wb.info() };
    } catch (e) {
      if (e instanceof FilterError) return { ok: false, message: e.message };
      throw e;
    }
  }

  /** 列の条件を変えて（null なら消して）、ほかの列の条件と合わせて絞り込み直す */
  function setFilter(tableId: string, columnId: string, condition: FilterCondition | null, onProgress: (done: number, total: number) => void) {
    const table = wb.table(tableId);
    if (table.columnIndex(columnId) < 0) throw new EditError("列が見つかりません");
    const others = table.filters.filter((f) => f.columnId !== columnId);
    const filters = condition ? [...others, { columnId, condition }] : others;
    return applyFilter(tableId, filters, onProgress);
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
      case "fileContent":
        return fileContent(request.format, onProgress);
      case "fileSaved":
        return fileSaved(request.revision, request.name);
      case "exportCsv":
        return exportCsv(request.tableId, request.delimiter ?? ",", onProgress);
      case "exportXlsx":
        return exportXlsx(onProgress);
      case "openFile":
        return openFile(request.file, request.fileName, onProgress);

      case "openCsv":
        return openCsv(request.file, request.fileName, onProgress, request.truncateLongText);
      case "openExcel":
        return openExcel(request.file, request.fileName, onProgress, request.truncateLongText);

      case "getRows": {
        const table = wb.table(request.tableId);
        const count = Math.min(request.count, MAX_ROWS_PER_REQUEST);
        const repeats = table.repeatFlags(request.start, count);
        const rowNumbers = table.rowNumbers(request.start, count);
        const errors = table.errorMessages(request.start, count);
        return {
          start: request.start,
          columns: table.readRows(request.start, count),
          ...(repeats && { repeats }),
          ...(rowNumbers && { rowNumbers }),
          ...(errors && { errors }),
        };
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
      case "insertNow": {
        const summary = wb.insertNow(request.tableId, request.range, request.kind, request.now);
        return { ...summary, workbook: wb.info() };
      }
      case "clearCells":
        wb.clearCells(request.tableId, request.range);
        return { workbook: wb.info() };
      case "copyCells":
        return { text: wb.copyCells(request.tableId, request.range) };
      case "addRows":
        wb.addRows(request.tableId, request.at, 1);
        return { workbook: wb.info() };
      case "deleteRows":
        wb.deleteRows(request.tableId, request.start, request.end);
        return { workbook: wb.info() };
      case "sortRows":
        wb.sortRows(request.tableId, request.columnId, request.direction);
        return { workbook: wb.info() };

      case "addColumns": {
        const columnIds = wb.addColumns(request.tableId, request.at, 1);
        return { columnIds, workbook: wb.info() };
      }
      case "deleteColumns":
        return tryEdit(() => wb.deleteColumns(request.tableId, request.columnIds));
      case "moveColumns":
        wb.moveColumns(request.tableId, request.start, request.count, request.to);
        return { workbook: wb.info() };
      case "updateColumn":
        return tryEdit(() => wb.updateColumn(request.tableId, request.columnId, request.changes));
      case "countChoiceUse":
        return { count: wb.countChoiceUse(request.tableId, request.columnId, request.optionId) };
      case "previewTypeChange":
        return wb.previewTypeChange(request.tableId, request.columnId, request.columnType);
      case "changeType":
        wb.changeType(request.tableId, request.columnId, request.columnType);
        return { workbook: wb.info() };
      case "previewFormula":
        return wb.previewFormula(request.tableId, request.columnId, request.formula);
      case "setFormula":
        return tryEdit(() => wb.setFormula(request.tableId, request.columnId, request.formula));
      case "setStripes":
        wb.setStripes(request.tableId, request);
        return { workbook: wb.info() };
      case "setSummaryRow":
        wb.setSummaryRow(request.tableId, request.on);
        return { workbook: wb.info() };
      case "setFrozen":
        wb.setFrozen(request.tableId, request.count);
        return { workbook: wb.info() };

      case "renameTable":
        return tryEdit(() => wb.renameTable(request.tableId, request.name));
      case "copyTable":
        return copyTable(request.tableId);
      case "pasteTable":
        return pasteTable(request.afterTableId, request.html, request.text, request.truncateLongText);
      case "moveTable":
        wb.moveTable(request.tableId, request.to);
        return { workbook: wb.info() };
      case "duplicateTable": {
        const tableId = wb.duplicateTable(request.tableId);
        return { tableId, workbook: wb.info() };
      }
      case "deleteTable":
        wb.deleteTable(request.tableId);
        return { workbook: wb.info() };
      case "save":
        return save(request.name, request.asNew, request.removeBlanks);
      case "find":
        return find(request.tableId, request.query, onProgress);
      case "cancelFind":
        findGeneration++;
        return {};
      case "replaceCell":
        return replaceCell(request.tableId, request.row, request.col, request.query, request.replacement);
      case "replaceAll":
        return replaceAll(request.tableId, request.query, request.replacement, onProgress);
      case "setFilter":
        return setFilter(request.tableId, request.columnId, request.condition, onProgress);
      case "filterByCell": {
        const table = wb.table(request.tableId);
        const index = table.columnIndex(request.columnId);
        if (index < 0 || request.row < 0 || request.row >= table.viewCount()) return { ok: false, message: "絞り込むセルを選んでください" };
        const condition = conditionFromCell(table, table.columns[index]!, table.viewSlot(request.row));
        return setFilter(request.tableId, request.columnId, condition, onProgress);
      }
      case "clearFilter":
        wb.table(request.tableId).setFilter([], null);
        return { workbook: wb.info() };
      case "reapplyFilter": {
        const table = wb.table(request.tableId);
        const result = await applyFilter(request.tableId, table.filters, onProgress);
        return { workbook: result.ok ? result.workbook : wb.info() };
      }
      case "filterValues": {
        const table = wb.table(request.tableId);
        const index = table.columnIndex(request.columnId);
        if (index < 0) return { ok: false };
        return filterValues(table, table.columns[index]!);
      }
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
