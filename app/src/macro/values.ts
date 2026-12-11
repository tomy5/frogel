// マクロに見せる値と、列の中の値（CellRaw）の行き来。
//
// マクロに見せる値（型定義 frogel.d.ts と同じ）：
//   数値・通貨：number / テキスト：string / 選択肢：選択肢の名前（string） / 真偽値：boolean /
//   日付："2026-12-06" / 日時："2026-12-06 09:30:15"（ミリ秒があれば "2026-12-06 09:30:15.250"） / 空：null
// 日付・日時は、どの書式の列でも ISO の形（言語や表示の形によらない）。書くときも ISO の形だけを受け付ける

import type { ColumnMeta } from "../shared/schema";
import { textOverLimit } from "../shared/textLimit";
import { msg } from "../shared/i18n";
import { daysFromYmd, isoDatetime, MS_PER_DAY, numberInRange, ymdFromDays, type CellRaw } from "../engine/types/values";

export type MacroValue = number | string | boolean | null;

/** マクロの使い方の誤り（型に合わない値など）。メッセージはそのまま使う人に見せる */
export class MacroError extends Error {}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** 日付の値（1970-01-01 からの日数）を "2026-12-06" にする */
export function isoDate(days: number): string {
  const [y, m, d] = ymdFromDays(days);
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/** 列の中の値を、マクロに見せる値にする */
export function toMacroValue(meta: ColumnMeta, raw: CellRaw | null): MacroValue {
  if (raw === null) return null;
  switch (meta.type) {
    case "number":
    case "currency":
    case "text":
      return raw;
    case "boolean":
      return raw === 1;
    case "date":
      return isoDate(raw as number);
    case "datetime":
      return isoDatetime(raw as number);
    case "choice":
      return meta.options.find((o) => o.id === raw)?.label ?? null;
  }
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

/** 値をマクロのエラーに出す形にする（"100" は引用符付き、ほかはそのまま） */
function shown(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value);
  if (value === undefined) return "undefined";
  if (typeof value === "object" && value !== null) return Array.isArray(value) ? "[…]" : "{…}";
  return String(value);
}

/**
 * マクロが入れようとした値を、列の中の値にする。型に合わなければ MacroError（どの列の何行目か、直し方も）。
 * row は表示順の位置（0 から）
 */
export function fromMacroValue(meta: ColumnMeta, value: unknown, row: number): CellRaw | null {
  if (value === null) return null;
  const fail = (message: string): never => {
    throw new MacroError(msg.macro.badValue(meta.name, row + 1, message));
  };
  switch (meta.type) {
    case "number":
    case "currency":
      if (typeof value !== "number") fail(msg.macro.needNumber(shown(value)));
      if (!numberInRange(value as number)) fail(msg.macro.numberOutOfRange(shown(value)));
      return value as number;
    case "text": {
      if (typeof value !== "string") fail(msg.macro.needText(shown(value)));
      const text = value as string;
      if (text === "") return null;
      const over = textOverLimit(text);
      if (over !== null) fail(msg.macro.textTooLong(over.toLocaleString("ja-JP")));
      return text;
    }
    case "boolean":
      if (typeof value !== "boolean") fail(msg.macro.needBoolean(shown(value)));
      return value ? 1 : 0;
    case "date": {
      const m = typeof value === "string" ? DATE.exec(value) : null;
      const days = m ? daysFromYmd(Number(m[1]), Number(m[2]), Number(m[3])) : null;
      if (days === null) fail(msg.macro.needDate(shown(value)));
      return days;
    }
    case "datetime": {
      const m = typeof value === "string" ? DATETIME.exec(value) : null;
      const days = m ? daysFromYmd(Number(m[1]), Number(m[2]), Number(m[3])) : null;
      const [h, min, s] = m ? [Number(m[4]), Number(m[5]), Number(m[6] ?? 0)] : [0, 0, 0];
      if (days === null || h > 23 || min > 59 || s > 59) fail(msg.macro.needDatetime(shown(value)));
      const ms = Number((m![7] ?? "").padEnd(3, "0"));
      return days! * MS_PER_DAY + ((h * 60 + min) * 60 + s) * 1000 + ms;
    }
    case "choice": {
      if (typeof value !== "string") fail(msg.macro.needChoice(shown(value), meta.options.map((o) => o.label)));
      const option = meta.options.find((o) => o.label === value);
      if (!option) fail(msg.macro.notInChoices(shown(value), meta.options.map((o) => o.label)));
      return option!.id;
    }
  }
}
