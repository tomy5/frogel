// 画面側と Worker のあいだでやり取りするメッセージの型。
// 両側から import されるので、DOM にも Worker 固有の API にも依存しない。

import type { ChoiceOption, ColumnFormat, ColumnMeta, ColumnType, CurrencyCode, SummaryKind } from "./schema";
import type { SortKey } from "./sort";
import type { Locale } from "./i18n";
import { msg } from "./i18n";

export type { ColumnType } from "./schema";

export const ENGINE_PROTOCOL_VERSION = 48;

// ---- 絞り込み ----

/**
 * 1つの列の絞り込みの条件。文字は編集用の文字（数値は 1200、日付は 2026-12-06、選択肢は名前、真偽値は TRUE / FALSE）
 * - contains・notContains・equals：テキストの列。大文字・小文字、全角・半角は区別しない（検索と同じ）。含まないは空のセルも見せる
 * - range：数値・通貨・日付・日時の列。min 以上 max 以下（"" なら端なし）。空のセルは見せない
 * - values：テキスト・選択肢・真偽値の列。values のどれかと同じ値の行（empty なら空のセルも）
 * - empty・notEmpty：すべての型
 */
export type FilterCondition =
  | { kind: "contains" | "notContains" | "equals"; text: string }
  | { kind: "range"; min: string; max: string }
  | { kind: "values"; values: string[]; empty: boolean }
  | { kind: "empty" }
  | { kind: "notEmpty" }
  /** 計算列の、計算できない行（赤い印のある行） */
  | { kind: "formulaErrors" };

export type ColumnFilter = { columnId: string; condition: FilterCondition };

/** 値の一覧で絞り込むときに出す、違う値の数の上限（超えたら一覧を出さず、文字の条件だけにする） */
export const MAX_FILTER_VALUES = 1000;

/** 列の違う値と、それぞれの行数（絞り込む前の全部の行で数える）。多い順 */
export type FilterValuesResult =
  | { ok: true; values: { value: string; count: number }[]; empty: number }
  /** 違う値が多すぎる（MAX_FILTER_VALUES を超える）か、値の一覧で絞り込めない型 */
  | { ok: false };

export type FilterInfo = {
  /** 列ごとの条件（すべて満たす行を見せる） */
  conditions: ColumnFilter[];
  /** 絞り込む前の行数 */
  totalRows: number;
  /** 絞り込んだあとに値を直した・足した行のうち、条件に合わないのに見せている行の数 */
  stale: number;
  /** 列を消した・型を変えたなどで条件が外れ、まだ絞り込み直していない */
  outdated: boolean;
  /** 絞り込み直すたびに増える番号（画面は、変わったら取り置いた行を捨てて取り直す） */
  version: number;
};

export type ColumnWidth = { columnId: string; width: number };

/** 集計行の1列分の結果 */
export type SummaryResult = {
  /** 表示用の文字（集計する値がなければ空） */
  text: string;
  /** 計算列の計算できない行を除いた数（0 ならない） */
  excluded?: number;
  /** 集計の式が計算できない理由（あれば text は空） */
  error?: string;
};

export type TableInfo = {
  id: string;
  name: string;
  /** 見えている行の数（絞り込み中は条件に合う行だけ。絞り込む前の行数は filter.totalRows） */
  rowCount: number;
  /** 左から何列を固定するか */
  frozenColumns: number;
  /** 読み取り専用か（値・行・列を変える操作を止める） */
  readOnly: boolean;
  /** 1行おき（見えている並びで）・1列おきに薄い色を付けるか */
  rowStripes: boolean;
  columnStripes: boolean;
  /** 表の下の集計行（いつも出す）の、集計を選んだ列の結果（列の id → 結果） */
  summary: Record<string, SummaryResult>;
  columns: ColumnMeta[];
  /** 型がまだ決まっていない列（autoType で、値が1つもない列）の id */
  undecided: string[];
  /**
   * 見えている行のうち、値の入っている最後の行まで（その下は空の行だけ）。これより下の行は、
   * 表の下の空の行と同じに見えるので消せない
   */
  dataRows: number;
  /** 空の列（値がなく名前も型も作ったときのまま）でない最後の列まで。これより右の列は消せない */
  dataColumns: number;
  /** 最後に並べ替えた列と向き（複数の列で並べ替えたなら、その順）。そのあと値・行・列が変わって、並んでいると言えなくなったらない */
  sorted?: SortKey[];
  /** 絞り込み中なら、その条件と行数。絞り込んでいなければない */
  filter?: FilterInfo;
  /** 計算列のうち、計算できない行がある列の id と、その行の数（絞り込みで隠れた行も数える） */
  formulaErrors?: Record<string, number>;
  /**
   * この情報を作った順の番号（あとで作ったものほど大きい）。画面には、編集の返事と React の再描画の
   * 2つの道で届くので、古い情報があとから届いても新しい情報を上書きしないよう見分けるのに使う
   */
  revision: number;
};

/** 操作のたびに返す、ワークブック全体の状態 */
/** 定数に使える型（選択肢は使わない） */
export type ConstantType = Exclude<ColumnType, "choice">;

export const CONSTANT_TYPES: readonly ConstantType[] = ["number", "currency", "date", "datetime", "text", "boolean"];

/** ブックの定数（税率など、ブックに1つだけある値。数式では {名前} で使う） */
export type ConstantInfo = {
  id: string;
  name: string;
  type: ConstantType;
  currency: CurrencyCode;
  /** 数値の定数を % で見せる */
  percent: boolean;
  /** 入力欄に出す形の値（空なら ""） */
  value: string;
  /** 一覧に出す形の値（空なら ""） */
  display: string;
  memo: string;
  /** この定数を使っている計算列（「テーブル名」の「列名」の形） */
  usedBy: string[];
};

/** 定数の変更（渡したものだけ変える）。value は入力した文字（"" で空にする） */
export type ConstantChanges = { name?: string; type?: ConstantType; currency?: CurrencyCode; percent?: boolean; value?: string; memo?: string };

export type WorkbookInfo = {
  tables: TableInfo[];
  constants: ConstantInfo[];
  undoLabel: string | null;
  redoLabel: string | null;
  /** ブックのすべてが空（値がなく、テーブル名・列名・型も作ったときのまま）。保存するものがない */
  blank: boolean;
};

/** これより行の多いテーブルは、テーブルごとコピーする前に、重くなることを知らせる */
export const TABLE_COPY_WARN_ROWS = 100_000;

/** ブックのすべてが空のとき、保存・ダウンロードしない理由 */
export const nothingToSave = (): string => msg.engineCommon.nothingToSave;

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
  /** 年のない日付（12/5）があるため、日付にせずテキストにした */
  yearless?: true;
  /** 通貨が1つに決まらない記号（¥・$）から、円・米ドルとして読んだ */
  assumedCurrency?: true;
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

/** 数式を確かめた結果。replaced は数式の結果で置き換わる値のある行の数。at は正しくないところ（何文字目か、0から） */
export type FormulaPreview = { ok: true; typeLabel: string; replaced: number } | { ok: false; message: string; at: number | null };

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
  /** テキストが10万字を超えるため入力しなかったセルの数と、最初のセルの場所と文字数（「3行目の「メモ」：123,456字」） */
  tooLong: number;
  firstTooLong: string | null;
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
  /** 集計行に出す集計。null で出さない */
  summary?: SummaryKind | null;
};

export type TypeChangePreview = {
  /** 変換できず空値になる行の数 */
  failures: number;
  examples: { row: number; value: string }[];
  /** 日時を日付にするとき、時刻が 0:00 でなく、時刻が消える行の数 */
  timesDropped: number;
  /** テキストを数値・通貨にするとき、桁が多いため丸める行の数（小数10桁、合わせて15桁まで） */
  rounded: number;
};

/** 今日の日付・今の日時の文字。datetimeMs はミリ秒まで（表示の形がミリ秒まで見せる日時の列に入れる） */
export type NowText = { date: string; datetime: string; datetimeMs: string };

/** 日時の列に入れる今の日時の文字：表示の形がミリ秒まで見せる列ならミリ秒まで、ほかは秒まで（見えない桁を足さないように） */
export function nowFor(format: ColumnFormat, now: NowText): string {
  return format.datetimePattern?.endsWith(".SSS") ? now.datetimeMs : now.datetime;
}

export type CellRange = { rowStart: number; rowEnd: number; colStart: number; colEnd: number }; // 終わりは含まない

// ---- ブック ----

/** 開いているブック。名前は開いたファイル・保存したファイルの名前（拡張子を除く）。新しいブックは「Book」 */
/** named：名前が付いているか（ファイルを開いた・保存した・ダウンロードの前に名前を付けた）。新しいブックは false で、上の帯に名前を出さない */
export type BookInfo = { name: string; named: boolean };

/** 手元のファイルに保存できる形式 */
export type FileFormat = "frogel" | "xlsx" | "csv" | "tsv";

/** Excel 形式に書き出すとき、Excel の決まりに合わせて変えた名前 */
export type RenamedName = { kind: "sheet" | "table"; from: string; to: string };

/** saved：保存したときのまま、unsaved：保存していない変更がある */
export type SaveStatus = "saved" | "unsaved";

// ---- 検索と置換 ----

/** 探す文字と探し方。照らし合わせるのは編集用の文字（数値は 1200、日付は 2026-12-06）。大文字・小文字、全角・半角は区別しない */
export type FindQuery = { query: string; regex: boolean };

/** 見つけたセルの数の上限（超えたら「10万件以上」と出す） */
export const MAX_FIND_RESULTS = 100_000;

/**
 * 検索で、最初の1件を先に知らせるときの起点（表示順の行と、左から何列目か）。after なら起点のセルは含めない。
 * エンジンは起点から下へ（端まで行ったら上から）探し、最初に見つけたセルを kind: "partial" で先に送る（表全体を探し終えるのを待たずに選べるように）
 */
export type FindFrom = { row: number; col: number; after?: boolean };

/** 探している途中で先に送る、起点から最初に見つけたセル */
export type FindFirst = { row: number; col: number };

export type FindResult =
  /** rows・cols：見つけたセルの行（表示順）と列（左から何列目か）。行の順、同じ行では列の順 */
  | { status: "done"; rows: Uint32Array; cols: Uint32Array; total: number; capped: boolean }
  /** 探す文字の誤り（正規表現の書き間違い・危ない形）や、時間がかかりすぎて止めたとき */
  | { status: "error"; message: string }
  /** 新しい検索が来た、または探している途中で表が変わったので、やめた */
  | { status: "stopped" };

export type ReplaceResult =
  | { ok: true; workbook: WorkbookInfo; applied: number; rejected: number; firstError: string | null; tooLong: number; firstTooLong: string | null }
  | { ok: false; message: string };

export type EngineRequestBody =
  | { type: "ping" }
  /** 画面の言葉を変える（エラーなどの文言。src/shared/i18n） */
  | { type: "setLocale"; locale: Locale }
  | { type: "open" }
  /** CSV を新しいブックとして開く（型は値から推測する） */
  /** truncateLongText：10万字を超えるセルを切り詰めて開く（needTruncate が返ってきて、利用者が選んだとき） */
  | { type: "openCsv"; file: Blob; fileName: string; truncateLongText?: boolean }
  /** Excel 形式（.xlsx・.xlsm・.xls）を新しいブックとして開く。シートごとにテーブルにする（truncateLongText は openCsv と同じ） */
  | { type: "openExcel"; file: Blob; fileName: string; truncateLongText?: boolean }
  | { type: "getRows"; tableId: string; start: number; count: number }
  | { type: "getEditText"; tableId: string; row: number; columnId: string }
  | { type: "createTable" }
  /** row が行数と同じなら新しい行に、columnId が null なら右端の新しい列に入力する */
  | { type: "setCell"; tableId: string; row: number; columnId: string | null; input: string; addChoice?: boolean }
  | { type: "pasteCells"; tableId: string; row: number; col: number; values: string[][] }
  /** 範囲に今日の日付か今の日時を入れる。値は画面側の時計で作る（date：2026-12-06、datetime：2026-12-06 14:30:05） */
  | { type: "insertNow"; tableId: string; range: CellRange; kind: "date" | "datetime"; now: NowText }
  | { type: "clearCells"; tableId: string; range: CellRange }
  /** 選んだ範囲の値の続きを、その下から最後の行まで入れる。値のあるセルがあれば、overwrite でなければ数だけ返す */
  | { type: "decodeUrls"; tableId: string; range: CellRange }
  | { type: "fillDown"; tableId: string; range: CellRange; overwrite?: boolean }
  | { type: "copyCells"; tableId: string; range: CellRange }
  /** 見えている at 行目の前に空の行を1行だけ足す（何行もまとめて足す道は作らない。空の行に値はないので） */
  | { type: "addRows"; tableId: string; at: number }
  | { type: "deleteRows"; tableId: string; start: number; end: number }
  /** 1列の値でテーブル全体の行を並べ替える（その時の1回だけ） */
  | { type: "sortRows"; tableId: string; keys: SortKey[] }
  /** columnIds の列の値がすべて同じ行（重複）の数と、消したあとに残る行の数。テーブル全体を見る（絞り込みによらない） */
  | { type: "countDuplicates"; tableId: string; columnIds: string[] }
  /** 重複している行を消す（今の並びで一番上の行を残す） */
  | { type: "removeDuplicates"; tableId: string; columnIds: string[] }
  /** at 列目の前に空の列を1列だけ足す */
  | { type: "addColumns"; tableId: string; at: number }
  | { type: "deleteColumns"; tableId: string; columnIds: string[] }
  /** 左から start 番目から count 列を、ほかの列のあいだの to 番目へ移す（移す列を除いて数えた位置） */
  | { type: "moveColumns"; tableId: string; start: number; count: number; to: number }
  | { type: "updateColumn"; tableId: string; columnId: string; changes: ColumnChanges }
  /** 列の中で、見た目の幅が広そうな値（幅を中身に合わせるときに、画面側で測る） */
  | { type: "widestTexts"; tableId: string; columnId: string }
  /** 列の幅をまとめて変える（なくなった列は飛ばす） */
  | { type: "setColumnWidths"; tableId: string; widths: ColumnWidth[] }
  | { type: "countChoiceUse"; tableId: string; columnId: string; optionId: number }
  /** 列の、選べる集計すべての結果（集計の一覧に、選んだら出る値を並べるため。絞り込み中は見えている行だけ） */
  | { type: "summaryPreview"; tableId: string; columnId: string }
  | { type: "previewTypeChange"; tableId: string; columnId: string; columnType: ColumnType }
  | { type: "changeType"; tableId: string; columnId: string; columnType: ColumnType }
  | { type: "previewFormula"; tableId: string; columnId: string; formula: string }
  | { type: "setFormula"; tableId: string; columnId: string; formula: string | null }
  /** 集計行の集計を式で書く（formula が null なら式をやめる） */
  | { type: "previewSummaryFormula"; tableId: string; columnId: string; formula: string }
  | { type: "setSummaryFormula"; tableId: string; columnId: string; formula: string | null }
  /** 定数を1つ足す（名前は「定数N」、型は数値、値は空） */
  | { type: "addConstant" }
  | { type: "updateConstant"; constantId: string; changes: ConstantChanges }
  /** 定数を消す（計算列で使っていれば消さずに理由を返す） */
  | { type: "deleteConstant"; constantId: string }
  | { type: "setFrozen"; tableId: string; count: number }
  /** 行・列の縞模様のオン・オフ（渡した方だけ変える。見た目だけの設定） */
  | { type: "setStripes"; tableId: string; rows?: boolean; columns?: boolean }
  | { type: "setReadOnly"; tableId: string; on: boolean }
  | { type: "renameTable"; tableId: string; name: string }
  | { type: "deleteTable"; tableIds: string[] }
  | { type: "duplicateTable"; tableId: string }
  /** テーブルの並びを変える。to はほかのテーブルのあいだの位置（移すテーブルを除いて数える） */
  | { type: "moveTable"; tableId: string; to: number }
  /** テーブルをまるごとクリップボードの形（タブ区切りのテキストと HTML）にする */
  | { type: "copyTable"; tableId: string }
  /**
   * クリップボードの中身をテーブルとして、afterTableId のすぐ下に貼る。
   * html に Frogel のテーブルが入っていればそれを、なければ text を表（1行目は列名、型は値から決める）として読む
   */
  | { type: "pasteTable"; afterTableId: string | null; html: string; text: string; truncateLongText?: boolean }
  | { type: "newBook" }
  /** 今のブックを専用ファイル（.frogel）の中身にする */
  | { type: "saveFile" }
  /**
   * 手元のファイルに保存するための中身を作る（形式は保存先のファイルの拡張子）。CSV・TSV はテーブルが1つのときだけ。
   * 画面側がファイルに書けたら、返した revision を付けて fileSaved を送る
   */
  | { type: "fileContent"; format: FileFormat }
  /** 手元のファイルに保存できた。revision のあと中身が変わっていなければ「保存済み」にし、ブックの名前を name にする（以後はファイルのブック） */
  | { type: "fileSaved"; revision: number; name: string }
  /** ダウンロードの前に、使う人が入力した名前をブックに付ける */
  | { type: "setBookName"; name: string }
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
  | { type: "find"; tableId: string; query: FindQuery; from?: FindFrom }
  /** 探している途中の検索をやめる（検索欄を閉じたとき） */
  | { type: "cancelFind" }
  /** 1つのセルの当たる所を置き換える（row は表示順、col は左から何列目か） */
  | { type: "replaceCell"; tableId: string; row: number; col: number; query: FindQuery; replacement: string }
  /** テーブル全体の当たる所を置き換える。1回の「元に戻す」で全部戻る */
  | { type: "replaceAll"; tableId: string; query: FindQuery; replacement: string }
  /**
   * 列の絞り込みの条件を変える（condition が null ならその列の条件を消す）。ほかの列の条件と合わせて絞り込み直す。
   * 行の番号（row）を使うやり取りはすべて、絞り込み中は見えている行の番号になる
   */
  | { type: "setFilter"; tableId: string; columnId: string; condition: FilterCondition | null }
  /** 選んでいるセルの値と同じ行だけを見せる（その列の条件にする） */
  | { type: "filterByCell"; tableId: string; row: number; columnId: string }
  /** 絞り込みをやめて、すべての行を見せる */
  | { type: "clearFilter"; tableId: string }
  /** 今の条件で絞り込み直す（直した行・足した行のうち、条件に合わない行を隠す） */
  | { type: "reapplyFilter"; tableId: string }
  /** 値の一覧で絞り込むための、列の違う値と行数 */
  | { type: "filterValues"; tableId: string; columnId: string }
  | { type: "undo" }
  | { type: "redo" };

export type EngineRequest = EngineRequestBody & { id: number };

export type EngineResultMap = {
  ping: { protocolVersion: number };
  setLocale: { locale: Locale };
  /** 起動したときは、いつも新しいブック。activeTableId はその空の表 */
  open: { workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo };
  /**
   * needTruncate：10万字を超えるセルがあるので開いていない。message にどの列の何件かを書く。
   * 利用者が「切り詰めて開く」を選んだら truncateLongText を付けて頼み直す
   */
  openCsv:
    | { ok: true; workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo; notice: string | null }
    | { ok: false; message: string; needTruncate?: boolean };
  /** 結果は openCsv と同じ */
  /** font：開いたファイルの本文のフォントの名前（読めなければ null）。Excel 形式で保存するときは、いつも BIZ UDゴシックに変える（上書きの確認で知らせる） */
  openExcel:
    | { ok: true; workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo; notice: string | null; font: string | null }
    | { ok: false; message: string; needTruncate?: boolean };
  /**
   * columns[列][行]。表示用の文字列で、空値は空文字。
   * repeats[隠す列][行]は、「グループ化」列ごと（左からの順）に、上の行と同じ値なら 1（そういう列がなければ付けない）。
   * rowNumbers[行]は、絞り込み中だけ、絞り込む前の行番号（1 から）
   */
  /** errors：計算列で計算できない行の理由（その範囲にエラーのある列だけ。col は左からの列の番号、messages は行ごとの理由か null） */
  getRows: {
    start: number;
    columns: string[][];
    repeats?: Uint8Array[];
    rowNumbers?: number[];
    errors?: { col: number; messages: (string | null)[] }[];
  };
  getEditText: { text: string };
  createTable: { tableId: string; workbook: WorkbookInfo };
  setCell: SetCellResult;
  pasteCells: PasteResult;
  insertNow: PasteResult;
  clearCells: { workbook: WorkbookInfo };
  /** decoded：読める形に戻したセルの数。failed：UTF-8 として読めず変えなかったセルの数（firstFailed はその最初の場所） */
  decodeUrls: { workbook: WorkbookInfo; decoded: number; failed: number; firstFailed: string | null };
  /** filled：入れたセルの数。needOverwrite：上書きする値のあるセルの数（何も変えていない） */
  fillDown:
    | { ok: true; workbook: WorkbookInfo; filled: number }
    | { ok: false; needOverwrite: number }
    | { ok: false; message: string };
  copyCells: { text: string };
  addRows: { workbook: WorkbookInfo };
  deleteRows: { workbook: WorkbookInfo };
  sortRows: { workbook: WorkbookInfo };
  countDuplicates: { ok: true; duplicates: number; remaining: number } | { ok: false; message: string };
  removeDuplicates: { ok: true; workbook: WorkbookInfo; removed: number } | { ok: false; message: string };
  addColumns: { columnIds: string[]; workbook: WorkbookInfo };
  deleteColumns: EditResult;
  moveColumns: { workbook: WorkbookInfo };
  updateColumn: EditResult;
  widestTexts: { texts: string[] };
  setColumnWidths: { workbook: WorkbookInfo };
  countChoiceUse: { count: number };
  summaryPreview: { results: Partial<Record<SummaryKind, SummaryResult>> };
  previewTypeChange: TypeChangePreview;
  changeType: { workbook: WorkbookInfo };
  /** 数式を確かめた結果。正しければ結果の型の名前と、計算の結果で置き換わる今の値の数 */
  previewFormula: FormulaPreview;
  setFormula: EditResult;
  previewSummaryFormula: FormulaPreview;
  setSummaryFormula: EditResult;
  addConstant: { ok: true; workbook: WorkbookInfo; constantId: string };
  updateConstant: EditResult;
  deleteConstant: EditResult;
  setFrozen: { workbook: WorkbookInfo };
  setStripes: { workbook: WorkbookInfo };
  setReadOnly: { workbook: WorkbookInfo };
  renameTable: EditResult;
  deleteTable: { workbook: WorkbookInfo };
  duplicateTable: { tableId: string; workbook: WorkbookInfo };
  moveTable: { workbook: WorkbookInfo };
  copyTable: { ok: true; text: string; html: string; rows: number } | { ok: false; message: string };
  /** needTruncate は openCsv と同じ */
  pasteTable: { ok: true; tableId: string; workbook: WorkbookInfo; notice: string | null } | { ok: false; message: string; needTruncate?: boolean };
  newBook: { workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo };
  saveFile: { ok: true; file: Blob; fileName: string } | { ok: false; message: string };
  /** renamed：Excel 形式のときの、Excel の決まりに合わせて変えた名前 */
  /** fileName：ダウンロードするときのファイル名（ブックの名前から作る） */
  fileContent: { ok: true; file: Blob; fileName: string; revision: number; renamed: RenamedName[] } | { ok: false; message: string };
  fileSaved: { ok: true; book: BookInfo; saved: boolean };
  setBookName: { book: BookInfo };
  exportCsv: { ok: true; file: Blob; fileName: string } | { ok: false; message: string };
  /** renamed：Excel の決まりに合わせて変えたシート名・テーブル名 */
  exportXlsx: { ok: true; file: Blob; fileName: string; renamed: RenamedName[] } | { ok: false; message: string };
  openFile: { ok: true; workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo } | { ok: false; message: string };
  find: FindResult;
  cancelFind: Record<string, never>;
  replaceCell: ReplaceResult;
  replaceAll: ReplaceResult;
  setFilter: EditResult;
  filterByCell: EditResult;
  clearFilter: { workbook: WorkbookInfo };
  reapplyFilter: { workbook: WorkbookInfo };
  filterValues: FilterValuesResult;
  undo: { workbook: WorkbookInfo; label: string | null };
  redo: { workbook: WorkbookInfo; label: string | null };
};

export type EngineResult = EngineResultMap[keyof EngineResultMap];

/** Worker から画面へ、リクエストと関係なく知らせること */
export type EngineEvent = { type: "saveStatus"; status: SaveStatus };

export type EngineMessage =
  | { id: number; kind: "result"; result: EngineResult }
  | { id: number; kind: "error"; error: string }
  | { id: number; kind: "progress"; loaded: number; total: number }
  /** 結果より先に送る途中の結果（今は検索の最初の1件だけ） */
  | { id: number; kind: "partial"; data: FindFirst }
  | { id: 0; kind: "event"; event: EngineEvent };
