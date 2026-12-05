// 画面側と Worker のあいだでやり取りするメッセージの型。
// 両側から import されるので、DOM にも Worker 固有の API にも依存しない。

import type { ChoiceOption, ColumnFormat, ColumnMeta, ColumnType } from "./schema";

export type { ColumnType } from "./schema";

export const ENGINE_PROTOCOL_VERSION = 6;

export type TableInfo = {
  id: string;
  name: string;
  rowCount: number;
  /** 左から何列を固定するか */
  frozenColumns: number;
  columns: ColumnMeta[];
  /** 型がまだ決まっていない列（autoType で、値が1つもない列）の id */
  undecided: string[];
};

/** 操作のたびに返す、ワークブック全体の状態 */
export type WorkbookInfo = {
  tables: TableInfo[];
  undoLabel: string | null;
  redoLabel: string | null;
};

/** 一度に取得できる行数の上限 */
export const MAX_ROWS_PER_REQUEST = 10_000;
/** 一度にコピー・貼り付けできるセルの数の上限 */
export const MAX_CELLS_PER_CLIPBOARD = 1_000_000;

// ---- CSV の読み込み ----

export type PreviewColumn = {
  name: string;
  type: ColumnType;
  format: ColumnFormat;
  options: ChoiceOption[];
  /** 見本の値（先頭のいくつか） */
  samples: string[];
};

export type CsvPreview = {
  importId: string;
  tableName: string;
  encoding: string;
  /** 型の推定に使った行数 */
  rowsScanned: number;
  columns: PreviewColumn[];
};

export type ImportColumnSpec = { type: ColumnType; format?: ColumnFormat; options?: ChoiceOption[] };

export type ImportFailure = {
  columnName: string;
  type: ColumnType;
  count: number;
  /** 例（row は表の行番号、1 から） */
  examples: { row: number; value: string }[];
};

/** 読み込んだ表を足した結果。CSV を新しいブックとして開いたときは book も返す */
export type ImportDone = { tableId: string; workbook: WorkbookInfo; book?: BookInfo };

export type ImportResult =
  | ({ status: "done" } & ImportDone)
  | { status: "failures"; pendingId: string; rowCount: number; failures: ImportFailure[] };

// ---- 編集 ----

export type EditResult =
  | { ok: true; workbook: WorkbookInfo }
  | { ok: false; message: string; notInChoices?: boolean };

/** セルの入力の結果。成功したら、そのセルの表示用の文字列も返す（取り直しを待たずに描けるように） */
export type SetCellResult =
  | { ok: true; workbook: WorkbookInfo; display: string; typeNotice: string | null }
  | { ok: false; message: string; notInChoices?: boolean };

export type PasteResult = {
  workbook: WorkbookInfo;
  applied: number;
  /** 型に合わず入力しなかったセルの数 */
  rejected: number;
  firstError: string | null;
  rowsAdded: number;
  columnsAdded: number;
  /** 型を値から決めた列の知らせ（なければ null） */
  typeNotice: string | null;
};

export type ColumnChanges = {
  name?: string;
  format?: ColumnFormat;
  width?: number;
  options?: ChoiceOption[];
};

export type TypeChangePreview = {
  /** 変換できず空値になる行の数 */
  failures: number;
  examples: { row: number; value: string }[];
};

export type CellRange = { rowStart: number; rowEnd: number; colStart: number; colEnd: number }; // 終わりは含まない

/** saved：保存したときのまま、unsaved：保存していない変更がある、unavailable：このブラウザでは保存できない */
// ---- ブック ----

/** 開いているブック。id が null なら、まだ一度も保存していない新しいブック */
export type BookInfo = { id: string | null; name: string };

/** ブラウザの中に保存してあるブック */
export type SavedBook = { id: string; name: string; savedAt: number };

export type BookListResult = { ok: true; books: SavedBook[]; book: BookInfo } | { ok: false; message: string };

export type SaveStatus = "saved" | "unsaved" | "saving" | "error" | "unavailable";

export type EngineRequestBody =
  | { type: "ping" }
  | { type: "open" }
  /** asNewBook：読み込んだ表を、今のブックに足さず新しいブックとして開く */
  | { type: "previewCsv"; file: Blob; fileName: string; asNewBook?: boolean }
  | { type: "importCsv"; importId: string; columns: ImportColumnSpec[] }
  | { type: "commitImport"; pendingId: string }
  | { type: "discardImport"; importId: string }
  | { type: "getRows"; tableId: string; start: number; count: number }
  | { type: "getEditText"; tableId: string; row: number; columnId: string }
  | { type: "createTable" }
  /** row が行数と同じなら新しい行に、columnId が null なら右端の新しい列に入力する */
  | { type: "setCell"; tableId: string; row: number; columnId: string | null; input: string; addChoice?: boolean }
  | { type: "pasteCells"; tableId: string; row: number; col: number; values: string[][] }
  | { type: "clearCells"; tableId: string; range: CellRange }
  | { type: "copyCells"; tableId: string; range: CellRange }
  | { type: "addRows"; tableId: string; at: number; count: number }
  | { type: "deleteRows"; tableId: string; start: number; end: number }
  | { type: "addColumns"; tableId: string; at: number; count: number }
  | { type: "deleteColumns"; tableId: string; columnIds: string[] }
  | { type: "updateColumn"; tableId: string; columnId: string; changes: ColumnChanges }
  | { type: "countChoiceUse"; tableId: string; columnId: string; optionId: number }
  | { type: "previewTypeChange"; tableId: string; columnId: string; columnType: ColumnType }
  | { type: "changeType"; tableId: string; columnId: string; columnType: ColumnType }
  | { type: "setFrozen"; tableId: string; count: number }
  | { type: "renameTable"; tableId: string; name: string }
  | { type: "deleteTable"; tableId: string }
  | { type: "duplicateTable"; tableId: string }
  /** name は新しいブックを初めて保存するときの名前 */
  | { type: "save"; name?: string }
  | { type: "newBook" }
  | { type: "listBooks" }
  | { type: "openBook"; bookId: string }
  | { type: "renameBook"; bookId: string; name: string }
  | { type: "deleteBook"; bookId: string }
  /** 今のブックを専用ファイル（.sheetless）の中身にする */
  | { type: "saveFile" }
  /** 専用ファイルを、新しいブックとして開く */
  | { type: "openFile"; file: Blob; fileName: string }
  | { type: "undo" }
  | { type: "redo" };

export type EngineRequest = EngineRequestBody & { id: number };

export type EngineResultMap = {
  ping: { protocolVersion: number };
  /** 起動したときは、いつも新しいブック。activeTableId はその空の表 */
  open: { workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo; warning: string | null };
  previewCsv: CsvPreview;
  importCsv: ImportResult;
  commitImport: ImportDone;
  discardImport: { workbook: WorkbookInfo };
  /** columns[列][行]。表示用の文字列で、空値は空文字 */
  getRows: { start: number; columns: string[][] };
  getEditText: { text: string };
  createTable: { tableId: string; workbook: WorkbookInfo };
  setCell: SetCellResult;
  pasteCells: PasteResult;
  clearCells: { workbook: WorkbookInfo };
  copyCells: { text: string };
  addRows: { workbook: WorkbookInfo };
  deleteRows: { workbook: WorkbookInfo };
  addColumns: { columnIds: string[]; workbook: WorkbookInfo };
  deleteColumns: EditResult;
  updateColumn: EditResult;
  countChoiceUse: { count: number };
  previewTypeChange: TypeChangePreview;
  changeType: { workbook: WorkbookInfo };
  setFrozen: { workbook: WorkbookInfo };
  renameTable: EditResult;
  deleteTable: { workbook: WorkbookInfo };
  duplicateTable: { tableId: string; workbook: WorkbookInfo };
  /** needName：新しいブックなので名前が要る（名前が使えないときも） */
  save: { ok: true; book: BookInfo } | { ok: false; message: string; needName?: boolean };
  newBook: { workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo };
  listBooks: { books: SavedBook[] };
  openBook:
    | { ok: true; workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo; restoredMs: number }
    | { ok: false; message: string };
  renameBook: BookListResult;
  deleteBook: BookListResult;
  saveFile: { ok: true; file: Blob; fileName: string } | { ok: false; message: string };
  openFile: { ok: true; workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo } | { ok: false; message: string };
  undo: { workbook: WorkbookInfo; label: string | null };
  redo: { workbook: WorkbookInfo; label: string | null };
};

export type EngineResult = EngineResultMap[keyof EngineResultMap];

/** Worker から画面へ、リクエストと関係なく知らせること */
export type EngineEvent = { type: "saveStatus"; status: SaveStatus; message?: string };

export type EngineMessage =
  | { id: number; kind: "result"; result: EngineResult }
  | { id: number; kind: "error"; error: string }
  | { id: number; kind: "progress"; loaded: number; total: number }
  | { id: 0; kind: "event"; event: EngineEvent };
