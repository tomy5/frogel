// 列の型を変える。値は「表示の文字列にして、新しい型で読み直す」ことで変換する。
// ただし数値・通貨・真偽値の間は、文字列を通さずに数のまま移す（「¥1,200」を数値として読めない、などを避ける）。
// 日付と日時の間も値のまま移す（日付は 0:00 の日時に、日時は時刻を除いた日付にする）。

import {
  CHOICE_COLOR_ORDER,
  DEFAULT_FORMAT,
  MAX_CHOICES,
  defaultWidth,
  type ChoiceOption,
  type ColumnMeta,
  type ColumnType,
} from "../../shared/schema";
import { createColumn, type Column } from "../store/column";
import type { Table } from "../store/table";
import { MS_PER_DAY, formatValue, parseCurrency, parseInput, parseNumberInput, type CellRaw, type ParseContext } from "./values";
import { msg } from "../../shared/i18n";

const MAX_EXAMPLES = 5;

export type Conversion = {
  meta: ColumnMeta;
  data: Column;
  failures: number;
  examples: { row: number; value: string }[];
  /** 日時を日付にしたとき、時刻が 0:00 でなかった（時刻が消えた）行の数 */
  timesDropped: number;
  /** テキストを数値・通貨にしたとき、桁が多いため丸めた行の数 */
  rounded: number;
};

function isNumeric(type: ColumnType): boolean {
  return type === "number" || type === "currency";
}

/** 新しい型の列の定義。書式と幅は、型が変わっても意味のあるものだけ引き継ぐ */
export function retypedMeta(meta: ColumnMeta, type: ColumnType, options: ChoiceOption[] = []): ColumnMeta {
  return {
    ...meta,
    type,
    format: isNumeric(meta.type) && isNumeric(type) ? meta.format : { ...DEFAULT_FORMAT },
    options,
    width: meta.type === type ? meta.width : defaultWidth(type),
  };
}

/** table の index 番目の列を type に変換した、新しい列を作る（table は変えない） */
export function convertColumn(table: Table, index: number, type: ColumnType, ctx: ParseContext): Conversion {
  const { meta: from, data: old } = table.columns[index]!;
  const slotCount = table.slotCount;

  // 選択肢にするときは、値の一覧から選択肢を作る（行の順に、出てきた順）
  let options: ChoiceOption[] = [];
  if (type === "choice") {
    const labels = new Map<string, number>();
    for (let r = 0; r < table.rowCount && labels.size <= MAX_CHOICES; r++) {
      const slot = table.slot(r);
      if (old.isNull(slot)) continue;
      const label = formatValue(from, old.get(slot)).trim();
      if (label !== "" && !labels.has(label)) labels.set(label, labels.size + 1);
    }
    if (labels.size > MAX_CHOICES) {
      return tooManyChoices(from, type, table);
    }
    options = [...labels].map(([label, id], i) => ({
      id,
      label,
      color: CHOICE_COLOR_ORDER[i % CHOICE_COLOR_ORDER.length]!,
    }));
  }

  const meta = retypedMeta(from, type, options);
  const data = createColumn(type);
  data.ensureLength(slotCount);
  let failures = 0;
  const examples: Conversion["examples"] = [];

  const direct = (isNumeric(from.type) || from.type === "boolean") && isNumeric(type);
  const dateToDatetime = from.type === "date" && type === "datetime";
  const datetimeToDate = from.type === "datetime" && type === "date";
  let timesDropped = 0;
  let rounded = 0;
  for (let r = 0; r < table.rowCount; r++) {
    const slot = table.slot(r);
    if (old.isNull(slot)) continue;
    const raw = old.get(slot);
    let value: CellRaw | null;
    if (direct) value = raw;
    else if (dateToDatetime) value = (raw as number) * MS_PER_DAY;
    else if (datetimeToDate) {
      const days = Math.floor((raw as number) / MS_PER_DAY);
      if ((raw as number) !== days * MS_PER_DAY) timesDropped++;
      value = days;
    } else {
      const text = formatValue(from, raw);
      const parsed = parseInput(meta, text, ctx);
      // 小数の桁が多い数は、空にせず丸める（ファイルを開くときと同じ）。丸める数は先に見せて確かめる
      const roundedValue = parsed.ok || !isNumeric(type) ? null : type === "number" ? parseNumberInput(text, { round: true, exponent: true }) : (parseCurrency(text, true)?.value ?? null);
      if (parsed.ok) value = parsed.value;
      else if (roundedValue !== null) {
        value = roundedValue;
        rounded++;
      } else {
        value = null;
        failures++;
        if (examples.length < MAX_EXAMPLES) examples.push({ row: r + 1, value: text });
      }
    }
    if (value !== null) data.set(slot, value);
  }
  return { meta, data, failures, examples, timesDropped, rounded };
}

function tooManyChoices(from: ColumnMeta, type: ColumnType, table: Table): Conversion {
  const data = createColumn(type);
  data.ensureLength(table.slotCount);
  return {
    meta: retypedMeta(from, type),
    data,
    failures: table.rowCount,
    examples: [{ row: 1, value: msg.check.tooManyChoices(MAX_CHOICES.toLocaleString("ja-JP")) }],
    timesDropped: 0,
    rounded: 0,
  };
}
