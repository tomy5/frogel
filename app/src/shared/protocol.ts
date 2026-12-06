// 画面側と Worker のあいだでやり取りするメッセージの型。
// 両側から import されるので、DOM にも Worker 固有の API にも依存しない。

import type { ChoiceOption, ColumnFormat, ColumnMeta, ColumnType } from "./schema";

export type { ColumnType } from "./schema";

export const ENGINE_PROTOCOL_VERSION = 16;

export type TableInfo = {
  id: string;
  name: string;
  rowCount: number;
  /** 左から何列を固定するか */
  frozenColumns: number;
  columns: ColumnMeta[];
  /** 型がまだ決まっていない列（autoType で、値が1つもない列）の id */
  undecided: string[];
  /** 最後に並べ替えた列と向き。そのあと値・行・列が変わって、並んでいると言えなくなったらない */
  sorted?: { columnId: string; direction: "asc" | "desc" };
  /**
   * この情報を作った順の番号（あとで作ったものほど大きい）。画面には、編集の返事と React の再描画の
   * 2つの道で届くので、古い情報があとから届いても新しい情報を上書きしないよう見分けるのに使う
   */
  revision: number;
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

export type ImportColumnSpec = { type: ColumnType; format?: ColumnFormat; options?: ChoiceOption[] };

export type ImportFailure = {
  columnName: string;
  type: ColumnType;
  count: number;
  /** 例（row は表の行番号、1 から） */
  examples: { row: number; value: string }[];
};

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
  hideRepeats?: boolean;
};

export type TypeChangePreview = {
  /** 変換できず空値になる行の数 */
  failures: number;
  examples: { row: number; value: string }[];
  /** 日時を日付にするとき、時刻が 0:00 でなく、時刻が消える行の数 */
  timesDropped: number;
};

export type CellRange = { rowStart: number; rowEnd: number; colStart: number; colEnd: number }; // 終わりは含まない

/** saved：保存したときのまま、unsaved：保存していない変更がある、unavailable：このブラウザでは保存できない */
// ---- ブック ----

/** 開いているブック。id が null なら、まだ一度も保存していない新しいブック */
export type BookInfo = { id: string | null; name: string };

/** ブラウザの中に保存してあるブック */
export type SavedBook = { id: string; name: string; savedAt: number };

export type BookListResult = { ok: true; books: SavedBook[]; book: BookInfo } | { ok: false; message: string };

/** Excel 形式に書き出すとき、Excel の決まりに合わせて変えた名前 */
export type RenamedName = { kind: "sheet" | "table"; from: string; to: string };

export type SaveStatus = "saved" | "unsaved" | "saving" | "error" | "unavailable";

// ---- 検索と置換 ----

/** 探す文字と探し方。照らし合わせるのは編集用の文字（数値は 1200、日付は 2026-12-06）。大文字・小文字、全角・半角は区別しない */
export type FindQuery = { query: string; regex: boolean };

/** 見つけたセルの数の上限（超えたら「10万件以上」と出す） */
export const MAX_FIND_RESULTS = 100_000;

export type FindResult =
  /** rows・cols：見つけたセルの行（表示順）と列（左から何列目か）。行の順、同じ行では列の順 */
  | { status: "done"; rows: Uint32Array; cols: Uint32Array; total: number; capped: boolean }
  /** 探す文字の誤り（正規表現の書き間違い・危ない形）や、時間がかかりすぎて止めたとき */
  | { status: "error"; message: string }
  /** 新しい検索が来た、または探している途中で表が変わったので、やめた */
  | { status: "stopped" };

export type ReplaceResult =
  | { ok: true; workbook: WorkbookInfo; applied: number; rejected: number; firstError: string | null }
  | { ok: false; message: string };

export type EngineRequestBody =
  | { type: "ping" }
  | { type: "open" }
  /** CSV を新しいブックとして開く（型は値から推測する） */
  | { type: "openCsv"; file: Blob; fileName: string }
  | { type: "getRows"; tableId: string; start: number; count: number }
  | { type: "getEditText"; tableId: string; row: number; columnId: string }
  | { type: "createTable" }
  /** row が行数と同じなら新しい行に、columnId が null なら右端の新しい列に入力する */
  | { type: "setCell"; tableId: string; row: number; columnId: string | null; input: string; addChoice?: boolean }
  | { type: "pasteCells"; tableId: string; row: number; col: number; values: string[][] }
  /** 範囲に今日の日付か今の日時を入れる。値は画面側の時計で作る（date：2026-12-06、datetime：2026-12-06 14:30:05） */
  | { type: "insertNow"; tableId: string; range: CellRange; kind: "date" | "datetime"; now: { date: string; datetime: string } }
  | { type: "clearCells"; tableId: string; range: CellRange }
  | { type: "copyCells"; tableId: string; range: CellRange }
  | { type: "addRows"; tableId: string; at: number; count: number }
  | { type: "deleteRows"; tableId: string; start: number; end: number }
  /** 1列の値でテーブル全体の行を並べ替える（その時の1回だけ） */
  | { type: "sortRows"; tableId: string; columnId: string; direction: "asc" | "desc" }
  | { type: "addColumns"; tableId: string; at: number; count: number }
  | { type: "deleteColumns"; tableId: string; columnIds: string[] }
  /** 左から start 番目から count 列を、ほかの列のあいだの to 番目へ移す（移す列を除いて数えた位置） */
  | { type: "moveColumns"; tableId: string; start: number; count: number; to: number }
  | { type: "updateColumn"; tableId: string; columnId: string; changes: ColumnChanges }
  | { type: "countChoiceUse"; tableId: string; columnId: string; optionId: number }
  | { type: "previewTypeChange"; tableId: string; columnId: string; columnType: ColumnType }
  | { type: "changeType"; tableId: string; columnId: string; columnType: ColumnType }
  | { type: "setFrozen"; tableId: string; count: number }
  | { type: "renameTable"; tableId: string; name: string }
  | { type: "deleteTable"; tableId: string }
  | { type: "duplicateTable"; tableId: string }
  /** name は新しいブックを初めて保存するときの名前 */
  /** asNew：名前を付けて保存（保存してあるブックでも、name の名前で新しいブックとして保存し、以後はそちらを開いている） */
  | { type: "save"; name?: string; asNew?: boolean }
  | { type: "newBook" }
  | { type: "listBooks" }
  | { type: "openBook"; bookId: string }
  /** bookId が null なら、開いている保存前のブック（名前は保存するときに使う） */
  | { type: "renameBook"; bookId: string | null; name: string }
  | { type: "deleteBook"; bookId: string }
  /** 今のブックを専用ファイル（.ishk）の中身にする */
  | { type: "saveFile" }
  /** テーブル1つを CSV（UTF-8・BOM 付き）にする。値は書式を付けない元の値 */
  /** delimiter が "\t" なら TSV（.tsv）にする */
  | { type: "exportCsv"; tableId: string; delimiter?: "," | "\t" }
  /** ブック全体を Excel 形式（.xlsx）にする。テーブル1つを1シートの Excel のテーブルにする */
  | { type: "exportXlsx" }
  /** 専用ファイルを、新しいブックとして開く */
  | { type: "openFile"; file: Blob; fileName: string }
  /**
   * テーブルを探す。エンジンの順番待ちの外で少しずつ進めるので、探しているあいだも入力や保存はできる。
   * 新しい find が来たら前の検索はやめる（"stopped"）
   */
  | { type: "find"; tableId: string; query: FindQuery }
  /** 探している途中の検索をやめる（検索欄を閉じたとき） */
  | { type: "cancelFind" }
  /** 1つのセルの当たる所を置き換える（row は表示順、col は左から何列目か） */
  | { type: "replaceCell"; tableId: string; row: number; col: number; query: FindQuery; replacement: string }
  /** テーブル全体の当たる所を置き換える。1回の「元に戻す」で全部戻る */
  | { type: "replaceAll"; tableId: string; query: FindQuery; replacement: string }
  | { type: "undo" }
  | { type: "redo" };

export type EngineRequest = EngineRequestBody & { id: number };

export type EngineResultMap = {
  ping: { protocolVersion: number };
  /** 起動したときは、いつも新しいブック。activeTableId はその空の表 */
  open: { workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo; warning: string | null };
  openCsv:
    | { ok: true; workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo; notice: string | null }
    | { ok: false; message: string };
  /**
   * columns[列][行]。表示用の文字列で、空値は空文字。
   * repeats[行]は、「上と同じ値を隠す」列を左から数えて、何列目まで上の行と同じ値か（そういう列がなければ付けない）
   */
  getRows: { start: number; columns: string[][]; repeats?: number[] };
  getEditText: { text: string };
  createTable: { tableId: string; workbook: WorkbookInfo };
  setCell: SetCellResult;
  pasteCells: PasteResult;
  insertNow: PasteResult;
  clearCells: { workbook: WorkbookInfo };
  copyCells: { text: string };
  addRows: { workbook: WorkbookInfo };
  deleteRows: { workbook: WorkbookInfo };
  sortRows: { workbook: WorkbookInfo };
  addColumns: { columnIds: string[]; workbook: WorkbookInfo };
  deleteColumns: EditResult;
  moveColumns: { workbook: WorkbookInfo };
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
  exportCsv: { ok: true; file: Blob; fileName: string } | { ok: false; message: string };
  /** renamed：Excel の決まりに合わせて変えたシート名・テーブル名 */
  exportXlsx: { ok: true; file: Blob; fileName: string; renamed: RenamedName[] } | { ok: false; message: string };
  openFile: { ok: true; workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo } | { ok: false; message: string };
  find: FindResult;
  cancelFind: Record<string, never>;
  replaceCell: ReplaceResult;
  replaceAll: ReplaceResult;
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
