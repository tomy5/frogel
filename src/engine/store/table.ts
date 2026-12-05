import { isNull, textValue, type Column } from "./column";

export type TableColumn = {
  readonly id: string;
  readonly name: string;
  readonly data: Column;
};

export type Table = {
  readonly id: string;
  readonly name: string;
  readonly rowCount: number;
  readonly columns: readonly TableColumn[];
};

export type { ColumnInfo } from "../../shared/protocol";
import type { ColumnInfo } from "../../shared/protocol";

export function columnInfos(table: Table): ColumnInfo[] {
  return table.columns.map((c) => ({ id: c.id, name: c.name, type: c.data.type }));
}

const numberFormat = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 10 });

/** 表示用の文字列。空値は空文字にする */
export function formatCell(column: Column, row: number): string {
  if (isNull(column, row)) return "";
  if (column.type === "number") return numberFormat.format(column.values[row]!);
  return textValue(column, row);
}

/** start 行目から count 行分を、列ごとの表示用文字列の配列で返す */
export function readRows(table: Table, start: number, count: number): string[][] {
  const from = Math.max(0, Math.min(start, table.rowCount));
  const to = Math.min(table.rowCount, from + Math.max(0, count));
  return table.columns.map(({ data }) => {
    const out = new Array<string>(to - from);
    for (let r = from; r < to; r++) out[r - from] = formatCell(data, r);
    return out;
  });
}
