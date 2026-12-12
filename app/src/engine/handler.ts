import { writeCsv } from "./io/csvWriter";
import { setLocale } from "../shared/i18n";
import { MAX_TEXT_LENGTH } from "../shared/textLimit";
import { MAX_FRACTION_DIGITS, MAX_SIGNIFICANT_DIGITS } from "./io/parseNumber";
import type { Delimiter } from "./io/csvTokenizer";
import { TYPE_LABELS } from "../shared/schema";
import {
  ENGINE_PROTOCOL_VERSION,
  MAX_ROWS_PER_REQUEST,
  nothingToSave,
  type EditResult,
  type EngineEvent,
  type EngineMessage,
  type EngineRequest,
  type EngineResult,
  type FileFormat,
  type FindFirst,
  type FindFrom,
  type FindQuery,
  type FindResult,
  type ImportColumnSpec,
  type ReplaceResult,
} from "../shared/protocol";
import { readXlsx, SpreadsheetError, type ReadSheets } from "./file/xlsxReader";
import { isCompoundFile, readXls } from "./file/xlsReader";
import { errorsIn, mergesIn, regionToTable } from "./file/sheetGrid";
import { XmlError } from "./file/xml";
import { importNotices, type ImportNoticePart } from "./io/importNotices";
import { CsvLoadError, delimiterFromFileName, importCsv, previewCsv, tableNameFromFile, type DelimiterChoice } from "./io/csvLoader";
import { XlsxError, writeXlsx } from "./file/xlsx";
import { FILE_EXTENSION, FileFormatError, readFrogelInto, writeFrogel } from "./file/frogel";
import { ZipError } from "./file/zip";
import type { BookConstant } from "./store/constant";
import { tableFromClipboardHtml, tableToClipboard } from "./file/tableClipboard";
import type { Table } from "./store/table";
import { defaultContext, fileContext } from "./types/values";
import { cellEditText, columnQueryAt, findInTable, ReplaceLimitError, replacementsInTable, SearchTimeoutError, tableStamp, type MatchRunner } from "./search/find";
import { compileSearch } from "./search/matcher";
import { LocalRunner } from "./search/runner";
import { EditError, Workbook } from "./workbook";
import { conditionFromCell, filterValues, FilterError, matchRows, predicateForAll } from "./query/filter";
import type { ColumnFilter, FilterCondition } from "../shared/protocol";
import { msg } from "../shared/i18n";

export type Emit = (message: EngineMessage) => void;

export type EngineOptions = {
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

/** 新しいブックの名前（保存するときにファイル名を付けると、その名前になる） */
const NEW_BOOK_NAME = "Book";
/** ブックの名前の長さの上限（長いファイル名は切る） */
const MAX_BOOK_NAME = 100;

export function createEngine(options: EngineOptions = {}) {
  /** 開いているブックの中身 */
  let wb = new Workbook(defaultContext);
  /** 開いているブックの名前（開いたファイル・保存したファイルの名前から拡張子を除いたもの） */
  let bookName = NEW_BOOK_NAME;
  /** ブックに名前が付いているか（ファイルを開いた・保存した・ダウンロードの前に名前を付けた）。付いていなければ上の帯に名前を出さない */
  let bookNamed = false;
  /** 保存していない変更がある */
  let unsaved = false;
  /** 中身が変わるたびに増える番号（ファイルに書いているあいだに変わったかを見分ける） */
  let revision = 0;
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

  const bookInfo = () => ({ name: bookName, named: bookNamed });

  /**
   * ブックを切り替え、最初のテーブルを開く。テーブルがなければ（新しいブック）空の表を1つ用意する。開いたところを「保存済み」とする
   */
  function switchBook(next: Workbook, name: string, named: boolean): string | null {
    wb = next;
    bookName = name;
    bookNamed = named;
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
    notify({ type: "saveStatus", status: "saved" });
    return activeTableId;
  }

  let opened = false;
  /** 起動したとき。いつも新しいブックを開く（ブラウザの中には保存しないので、前の中身は持たない） */
  function open(): EngineResult {
    if (!opened) {
      opened = true;
      switchBook(new Workbook(defaultContext), NEW_BOOK_NAME, false);
    }
    return { workbook: wb.info(), activeTableId: wb.tables[0]?.id ?? null, book: bookInfo() };
  }

  /** 新しいブックにする（今のブックの変更を保存するかは、画面側で確かめてから呼ぶ） */
  function newBook(): EngineResult {
    const activeTableId = switchBook(new Workbook(defaultContext), NEW_BOOK_NAME, false);
    return { workbook: wb.info(), activeTableId, book: bookInfo() };
  }

  /** ファイル名から、新しいブックの名前を作る（拡張子を除く） */
  function bookNameFromFile(fileName: string): string {
    const base = fileName.replace(/\.[^.]*$/, "").trim().slice(0, MAX_BOOK_NAME);
    return base === "" ? NEW_BOOK_NAME : base;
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
      const activeTableId = switchBook(next, bookNameFromFile(fileName), true);
      return { ok: true, workbook: wb.info(), activeTableId, book: bookInfo(), notice };
    } catch (e) {
      if (!(e instanceof CsvLoadError)) throw e;
      return { ok: false, message: msg.handler.cantOpen(fileName, e.message) };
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
    const ctx = fileContext();
    {
      const preview = await previewCsv(file, ctx, delimiter);
      const specs: ImportColumnSpec[] = preview.columns.map((c) => ({ type: c.type, format: c.format, options: c.options }));
      const options = { id: "t1", name, ctx, delimiter, truncateLongText, ...(onProgress && { onProgress }) };
      let { table, failures, rounded, tooLong } = await importCsv(file, specs, options);
      if (failures.length > 0) {
        const failed = new Set(failures.map((f) => f.columnName));
        ({ table, rounded, tooLong } = await importCsv(file, specs.map((spec, i) => (failed.has(preview.columns[i]!.name) ? { type: "text" } : spec)), options));
      }
      const yearless = preview.columns.filter((c) => c.yearless).map((c) => c.name);
      const failedNames = new Set(failures.map((f) => f.columnName));
      const assumedCurrency = preview.columns
        .filter((c) => c.assumedCurrency && !failedNames.has(c.name))
        .map((c) => ({ name: c.name, currency: c.format.currency }));
      const notices = importNotices([{ failures, rounded, tooLong, yearless, assumedCurrency }], truncateLongText);
      if ("needTruncate" in notices) return notices;
      const notice = notices.list.length > 0 ? notices.list.join(msg.handler.sentenceSeparator) : null;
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
    const fail = (message: string): EngineResult => ({ ok: false, message: msg.handler.cantOpen(fileName, message) });
    try {
      const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
      let read: ReadSheets;
      if (head[0] === 0x50 && head[1] === 0x4b) read = await readXlsx(file, onProgress);
      else if (isCompoundFile(head)) read = await readXls(file, onProgress);
      else return fail(msg.handler.notExcel);
      const ctx = fileContext();
      const next = new Workbook(defaultContext);
      const parts: ImportNoticePart[] = [];
      const tables: Table[] = [];
      let formulas = 0;
      let uncalculated = 0;
      let errors = 0;
      let skippedErrorRows = 0;
      let merges = 0;
      const regions = read.sheets.flatMap((grid) => grid.regions().map((region) => ({ grid, region })));
      for (const grid of read.sheets) {
        if (grid.regions().length === 0) continue;
        formulas += grid.formulas;
        uncalculated += grid.uncalculated;
      }
      for (const { grid, region } of regions) {
        const { table, failures, rounded, tooLong, yearless, assumedCurrency, droppedCurrency, mixedUnits, errorRows } = regionToTable(grid, region, { id: next.newTableId(), ctx, truncateLongText });
        tables.push(table);
        errors += errorsIn(grid, region);
        skippedErrorRows += errorRows;
        merges += mergesIn(grid, region);
        parts.push({ failures, rounded, tooLong, yearless: yearless ?? [], assumedCurrency: assumedCurrency ?? [], droppedCurrency: droppedCurrency ?? [], mixedUnits: mixedUnits ?? [], ...(regions.length > 1 && { tableName: table.name }) });
      }
      if (tables.length === 0) return fail(msg.handler.noTableValues);
      const notices = importNotices(parts, truncateLongText);
      if ("needTruncate" in notices) return { ok: false, message: notices.needTruncate, needTruncate: true };
      for (const table of tables) next.addTable(table);
      // ファイルから開いただけなので、元に戻す操作の対象にも、保存していない変更にもしない
      next.history.clear();
      const list = notices.list;
      const count = (n: number) => n.toLocaleString("ja-JP");
      if (formulas > 0) {
        list.push(
          msg.handler.formulaCells(count(formulas)) + (uncalculated > 0 ? msg.handler.uncalculated(count(uncalculated)) : ""),
        );
      }
      if (errors > 0) {
        list.push(msg.handler.errorCells(count(errors)) + (skippedErrorRows > 0 ? msg.handler.errorRows(count(skippedErrorRows)) : ""));
      }
      if (merges > 0) list.push(msg.handler.mergedCells(count(merges)));
      if (read.hiddenSheets > 0) list.push(msg.handler.hiddenSheets(count(read.hiddenSheets)));
      const opened = msg.handler.opened(fileName, tables.map((t) => msg.handler.quotedTable(t.name)).join(msg.handler.tableSeparator));
      const notice = list.length > 0 ? [opened, ...list].join(msg.handler.sentenceSeparator) : null;
      const activeTableId = switchBook(next, bookNameFromFile(fileName), true);
      return { ok: true, workbook: wb.info(), activeTableId, book: bookInfo(), notice, font: read.font?.name ?? null };
    } catch (e) {
      if (e instanceof SpreadsheetError || e instanceof ZipError || e instanceof XmlError) return fail(e.message);
      throw e;
    }
  }

  /** テーブルをまるごとクリップボードの形にする */
  async function copyTable(tableId: string): Promise<EngineResult> {
    const table = wb.tables.find((t) => t.id === tableId);
    if (!table) return { ok: false, message: msg.handler.tableNotFound };
    try {
      const { text, html } = await tableToClipboard(table, wb.constants);
      return { ok: true, text, html, rows: table.rowCount };
    } catch (e) {
      if (!(e instanceof FileFormatError || e instanceof ZipError)) throw e;
      return { ok: false, message: e.message };
    }
  }

  /** クリップボードの中身をテーブルとして貼る（Frogel のテーブルならそのまま、ほかはタブ区切りの表として読む） */
  async function pasteTable(afterTableId: string | null, html: string, text: string, truncateLongText = false): Promise<EngineResult> {
    let notice: string | null = null;
    let source: Table | null;
    let constants: BookConstant[] = [];
    try {
      const copied = await tableFromClipboardHtml(html);
      source = copied?.table ?? null;
      constants = copied?.constants ?? [];
    } catch (e) {
      if (!(e instanceof FileFormatError || e instanceof ZipError)) throw e;
      return { ok: false, message: msg.handler.cantPaste(e.message) };
    }
    if (!source) {
      if (text.trim() === "") return { ok: false, message: msg.handler.nothingToPaste };
      try {
        const loaded = await loadDelimited(new Blob([text]), wb.newTableName(), "\t", undefined, truncateLongText);
        if ("needTruncate" in loaded) return { ok: false, message: loaded.needTruncate, needTruncate: true };
        ({ table: source, notice } = loaded);
      } catch (e) {
        if (!(e instanceof CsvLoadError)) throw e;
        return { ok: false, message: msg.handler.cantPaste(e.message) };
      }
    }
    const pasted = wb.pasteTable(source, afterTableId, constants);
    return { ok: true, tableId: pasted.tableId, workbook: wb.info(), notice: [notice, pasted.notice].filter((n) => n !== null).join(msg.handler.sentenceSeparator) || null };
  }

  /** 専用ファイルを新しいブックとして開く。開けなければ今のブックのまま、理由を返す */
  async function openFile(file: Blob, fileName: string, onProgress: (done: number, total: number) => void): Promise<EngineResult> {
    const next = new Workbook(defaultContext);
    try {
      await readFrogelInto(next, file, onProgress);
    } catch (e) {
      if (!(e instanceof FileFormatError)) throw e;
      return { ok: false, message: msg.handler.cantOpen(fileName, e.message) };
    }
    const activeTableId = switchBook(next, bookNameFromFile(fileName), true);
    return { ok: true, workbook: wb.info(), activeTableId, book: bookInfo() };
  }

  /** 今のブックを専用ファイルの中身にする。ファイル名はブックの名前から作る */
  async function saveFile(onProgress: (done: number, total: number) => void): Promise<EngineResult> {
    try {
      if (wb.isBlank()) return { ok: false, message: nothingToSave() };
      // 空のテーブル・行・列は、ファイルにだけ入れない（ブックの中身は変えない）
      const file = await writeFrogel({ tables: wb.tablesWithoutBlanks(), constants: wb.constants }, { onProgress });
      return { ok: true, file, fileName: `${safeFileName(bookName)}${FILE_EXTENSION}` };
    } catch (e) {
      if (!(e instanceof FileFormatError || e instanceof ZipError)) throw e;
      return { ok: false, message: e.message };
    }
  }

  /** 手元のファイルに保存する中身。空のテーブル・行・列は入れない（ダウンロードと同じ） */
  async function fileContent(format: FileFormat, onProgress: (done: number, total: number) => void): Promise<EngineResult> {
    if (wb.isBlank()) return { ok: false, message: nothingToSave() };
    const at = revision;
    const tables = wb.tablesWithoutBlanks();
    const fileName = `${safeFileName(bookName)}.${format}`;
    try {
      if (format === "csv" || format === "tsv") {
        const label = format === "csv" ? "CSV" : "TSV";
        if (tables.length > 1) {
          return {
            ok: false,
            message: msg.handler.oneTableOnly(label, tables.length),
          };
        }
        return { ok: true, file: await writeCsv(tables[0]!, onProgress, format === "tsv" ? "\t" : ","), fileName, revision: at, renamed: [] };
      }
      if (format === "xlsx") {
        const { file, renamed } = await writeXlsx(tables, { onProgress });
        return { ok: true, file, fileName, revision: at, renamed };
      }
      return { ok: true, file: await writeFrogel({ tables, constants: wb.constants }, { onProgress }), fileName, revision: at, renamed: [] };
    } catch (e) {
      if (!(e instanceof FileFormatError || e instanceof XlsxError || e instanceof ZipError)) throw e;
      return { ok: false, message: e.message };
    }
  }

  /** 手元のファイルに書けた。書いているあいだに中身が変わっていなければ「保存済み」にする */
  function fileSaved(at: number, name: string): EngineResult {
    bookName = name.trim().slice(0, MAX_BOOK_NAME) || bookName;
    bookNamed = true;
    const saved = at === revision;
    if (saved) {
      wb.markSaved();
      unsaved = false;
      notify({ type: "saveStatus", status: "saved" });
    }
    return { ok: true, book: bookInfo(), saved };
  }

  /** ダウンロードの前に、使う人が入力した名前をブックに付ける（空なら今の名前のまま） */
  function setBookName(name: string): EngineResult {
    const next = name.trim().slice(0, MAX_BOOK_NAME);
    if (next === "") return { book: bookInfo() };
    bookName = next;
    bookNamed = true;
    return { book: bookInfo() };
  }

  /** テーブル1つを CSV（delimiter が "\t" なら TSV）にする。ファイル名はテーブルの名前から作る */
  async function exportCsv(tableId: string, delimiter: Delimiter, onProgress: (done: number, total: number) => void): Promise<EngineResult> {
    const table = wb.tables.find((t) => t.id === tableId);
    if (!table) return { ok: false, message: msg.handler.tableNotFound };
    const extension = delimiter === "\t" ? "tsv" : "csv";
    const kept = wb.isBlankTable(table) ? undefined : wb.tablesWithoutBlanks().find((t) => t.id === tableId);
    if (!kept) return { ok: false, message: msg.handler.emptyTable };
    return { ok: true, file: await writeCsv(kept, onProgress, delimiter), fileName: `${safeFileName(table.name)}.${extension}` };
  }

  /** ブック全体を Excel 形式にする。ファイル名はブックの名前から作る */
  async function exportXlsx(onProgress: (done: number, total: number) => void): Promise<EngineResult> {
    try {
      if (wb.isBlank()) return { ok: false, message: nothingToSave() };
      const { file, renamed } = await writeXlsx(wb.tablesWithoutBlanks(), { onProgress });
      return { ok: true, file, fileName: `${safeFileName(bookName)}.xlsx`, renamed };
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
  async function find(
    tableId: string,
    query: FindQuery,
    from: FindFrom | undefined,
    onProgress: (done: number, total: number) => void,
    onFirst: (cell: FindFirst) => void,
  ): Promise<FindResult> {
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
      const found = await findInTable(table, query, runnerFor(query), control, undefined, from && { ...from, onFirst: (cell) => !control.shouldStop() && onFirst(cell) });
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
    const cellQuery = columnQueryAt(table, col, query);
    if (text === null || cellQuery === "skip") return { ok: false, message: msg.handler.notFoundInCell };
    try {
      const [next] = await runnerFor(query).replace(cellQuery, replacement, [text]);
      if (next === null || next === undefined) return { ok: false, message: msg.handler.notFoundInCell };
      const applied = next === text ? { applied: 0, rejected: 0, firstError: null, tooLong: 0, firstTooLong: null } : wb.applyReplacements(tableId, [{ col, row, text: next }], msg.history.replace);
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
      const applied = wb.applyReplacements(tableId, edits ?? [], msg.history.replaceAll);
      return { ok: true, workbook: wb.info(), ...applied };
    } catch (e) {
      if (e instanceof SearchTimeoutError || e instanceof ReplaceLimitError) return { ok: false, message: e.message };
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
    if (table.columnIndex(columnId) < 0) throw new EditError(msg.check.columnNotFound);
    const others = table.filters.filter((f) => f.columnId !== columnId);
    const filters = condition ? [...others, { columnId, condition }] : others;
    return applyFilter(tableId, filters, onProgress);
  }

  async function run(request: EngineRequest, emit: Emit): Promise<EngineResult> {
    const onProgress = (loaded: number, total: number) => emit({ id: request.id, kind: "progress", loaded, total });
    switch (request.type) {
      case "ping":
        return { protocolVersion: ENGINE_PROTOCOL_VERSION };
      case "setLocale":
        await setLocale(request.locale);
        return { locale: request.locale };
      case "open":
        return open();
      case "newBook":
        return newBook();
      case "saveFile":
        return saveFile(onProgress);
      case "fileContent":
        return fileContent(request.format, onProgress);
      case "fileSaved":
        return fileSaved(request.revision, request.name);
      case "setBookName":
        return setBookName(request.name);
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
      case "decodeUrls": {
        // 先に戻してから、変えたあとのブックの情報を返す
        const done = wb.decodeUrls(request.tableId, request.range);
        return { workbook: wb.info(), ...done };
      }
      case "fillDown":
        try {
          const done = wb.fillDown(request.tableId, request.range, request.overwrite ?? false);
          if (done.overwrite > 0) return { ok: false, needOverwrite: done.overwrite };
          return { ok: true, workbook: wb.info(), filled: done.filled };
        } catch (e) {
          if (!(e instanceof EditError)) throw e;
          return { ok: false, message: e.message };
        }
      case "copyCells":
        return { text: wb.copyCells(request.tableId, request.range) };
      case "addRows":
        wb.addRows(request.tableId, request.at, 1);
        return { workbook: wb.info() };
      case "deleteRows":
        wb.deleteRows(request.tableId, request.start, request.end);
        return { workbook: wb.info() };
      case "sortRows":
        wb.sortRows(request.tableId, request.keys);
        return { workbook: wb.info() };
      case "countDuplicates":
        try {
          return { ok: true, ...wb.countDuplicates(request.tableId, request.columnIds) };
        } catch (e) {
          if (!(e instanceof EditError)) throw e;
          return { ok: false, message: e.message };
        }
      case "removeDuplicates":
        try {
          const removed = wb.removeDuplicates(request.tableId, request.columnIds);
          return { ok: true, workbook: wb.info(), removed };
        } catch (e) {
          if (!(e instanceof EditError)) throw e;
          return { ok: false, message: e.message };
        }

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
      case "summaryPreview":
        return { results: wb.summaryPreview(request.tableId, request.columnId) };
      case "widestTexts":
        return { texts: wb.widestTexts(request.tableId, request.columnId) };
      case "setColumnWidths":
        wb.setColumnWidths(request.tableId, request.widths);
        return { workbook: wb.info() };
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
      case "previewSummaryFormula":
        return wb.previewSummaryFormula(request.tableId, request.columnId, request.formula);
      case "setSummaryFormula":
        return tryEdit(() => wb.setSummaryFormula(request.tableId, request.columnId, request.formula));
      case "addConstant": {
        const constantId = wb.addConstant();
        return { ok: true, workbook: wb.info(), constantId };
      }
      case "updateConstant":
        return tryEdit(() => wb.updateConstant(request.constantId, request.changes));
      case "deleteConstant":
        return tryEdit(() => wb.deleteConstant(request.constantId));
      case "setStripes":
        wb.setStripes(request.tableId, request);
        return { workbook: wb.info() };
      case "setReadOnly":
        wb.setReadOnly(request.tableId, request.on);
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
        wb.deleteTables(request.tableIds);
        return { workbook: wb.info() };
      case "find":
        return find(request.tableId, request.query, request.from, onProgress, (data) => emit({ id: request.id, kind: "partial", data }));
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
        if (index < 0 || request.row < 0 || request.row >= table.viewCount()) return { ok: false, message: msg.handler.chooseFilterCell };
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
        throw new EditError(msg.handler.unknownRequest(String(unknownType)));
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
            : msg.handler.unexpected(error instanceof Error ? error.message : String(error));
        return { id: request.id, kind: "error", error: message };
      }
    },
  };
}
