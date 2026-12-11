// frogel-macro-api: 1
// Frogel のマクロの API の型です。npm run macro -- types で作り直すので、書き換えないでください。

declare module "frogel" {
  /** 日付。"2026-12-06" の形の文字。 */
  type DateText = string;
  /** 日時。"2026-12-06 09:30:15" の形の文字（ミリ秒があれば "2026-12-06 09:30:15.250"）。 */
  type DatetimeText = string;
  type Value = number | string | boolean | null;
  /** 計算列の値の型（読むだけで、書き換えられない）。 */
  interface Computed<T> {
    readonly __computed: T;
  }
  /** ブックの表と、列ごとの値の型（book.d.ts で書き足す）。 */
  interface Tables {}
  type TableName = keyof Tables & string;
  type ColumnFor<V> = [V] extends [Computed<infer T>] ? ComputedColumn<T> : Column<V>;

  /** 列。値を行の順にまとめて読み書きする。 */
  interface Column<T> {
    readonly name: string;
    readonly computed: false;
    /** すべての行の値（行の順。空のセルは null）。絞り込みによらず、すべての行。 */
    values(): (T | null)[];
    /** すべての行の値をまとめて入れる（行数と同じ長さの配列。null で空にする）。型に合わない値があればマクロを止める。 */
    setValues(values: readonly (T | null)[]): void;
  }

  /** 計算列。値は数式で決まるので、読むだけ。 */
  interface ComputedColumn<T> {
    readonly name: string;
    readonly computed: true;
    /** すべての行の値（行の順。空のセルは null）。絞り込みによらず、すべての行。 */
    values(): (T | null)[];
  }

  interface SortKey<K extends string> {
    column: K;
    /** "asc" は小さい順（既定）、"desc" は大きい順。 */
    direction?: "asc" | "desc";
  }

  /** テーブル。行の番号は 0 から。 */
  interface Table<C = Record<string, Value>> {
    readonly name: string;
    /** 行の数（絞り込みによらず、すべての行）。 */
    readonly rowCount: number;
    readonly columnNames: (keyof C & string)[];
    /** 名前で列を取り出す。 */
    column<K extends keyof C & string>(name: K): ColumnFor<C[K]>;
    /** 条件に合う行の番号を、行の順に返す。 */
    rowsWhere(test: (row: number) => boolean): number[];
    /** 表の最後に空の行を足す。 */
    addRows(count: number): void;
    /** 番号の行を消す。 */
    deleteRows(rows: readonly number[]): void;
    /** 列の値で行を並べ替える（1つ目の列で並べ、同じ値の行は2つ目の列で）。 */
    sort(keys: readonly SortKey<keyof C & string>[]): void;
    /** 表の行を、元の表の rows の行の columns の列の値で置き換える。ほかの列は空になる。 */
    replaceRows<S>(source: Table<S>, rows: readonly number[], columns: readonly (keyof C & keyof S & string)[]): void;
  }

  type ColumnType = "text" | "number" | "currency" | "date" | "datetime" | "boolean" | "choice";

  interface NewColumn {
    name: string;
    type: ColumnType;
    /** 通貨の列の通貨（既定は JPY）。 */
    currency?: "JPY" | "USD" | "EUR";
    /** 選択肢の列の選択肢の名前。 */
    choices?: readonly string[];
  }

  /** ブック。 */
  interface Book {
    readonly tableNames: TableName[];
    /** 名前でテーブルを取り出す。 */
    table<N extends TableName>(name: N): Table<Tables[N]>;
    /** 行のないテーブルを最後に足す。名前が重なると止める。 */
    addTable(name: string, columns: readonly NewColumn[]): Table;
  }

  /** マクロの形：export default function (book: Book): void { … } */
  type Macro = (book: Book) => void;
}

/** console.log で、ターミナルに文字を出す。 */
declare var console: {
  log(...values: unknown[]): void;
  error(...values: unknown[]): void;
};
