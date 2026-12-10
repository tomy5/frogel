// 「最後の行まで続きを入れる」（セルの右下のつまみのダブルクリック・⌘D）の、続きの値の決め方。
// 選んだセル（上から順の値）から、その下に入れる k 番目（0 から）の値を返す関数を作る。
//
// - 数値・通貨：2つ以上選んで差が同じなら、その差で続ける（1, 3 → 5, 7…）。1つだけなら同じ値をくり返す（Excel と同じ）
// - 日付・日時：1つなら1日ずつ、2つ以上で差が同じならその差で続ける
// - 数字で終わるテキスト（品1・A-009 など）：前の部分が同じなら、数字を1ずつ（2つ以上で差が同じならその差で）続ける。
//   先頭が0の数字は桁をそろえる（009 → 010）
// - それ以外（ほかのテキスト・選択肢・真偽値、空のセルを含むとき、差がそろわないとき）：選んだ値を順にくり返す

import type { ColumnMeta } from "../../shared/schema";
import { plainNumber, roundSignificant } from "../io/parseNumber";
import { MS_PER_DAY, numberDigitsProblem, numberInRange, ymdFromDays, type CellRaw } from "./values";
import { msg } from "../../shared/i18n";


/** 続きの値が型の範囲を超えたとき（何番目の値か、と理由） */
export class SeriesError extends Error {}

export type Series = {
  /** 下に入れる k 番目（0 から）の値 */
  at(k: number): CellRaw | null;
  /** 「連番」か「くり返し」か（知らせに使う） */
  kind: "series" | "repeat";
};

/** values（選んだセルの値。上から順）から、続きの値の作り方を決める */
export function makeSeries(meta: ColumnMeta, values: readonly (CellRaw | null)[]): Series {
  const repeat: Series = { kind: "repeat", at: (k) => values[k % values.length] ?? null };
  if (values.length === 0 || values.some((v) => v === null)) return repeat;
  switch (meta.type) {
    case "number":
    case "currency": {
      const step = commonStep(values as number[]);
      if (values.length < 2 || step === null) return repeat;
      const last = values.at(-1) as number;
      return {
        kind: "series",
        at: (k) => {
          const v = roundSignificant(last + step * (k + 1));
          const ok = meta.type === "currency" ? Number.isFinite(v) && numberDigitsProblem(plainNumber(v), true) === null : numberInRange(v);
          if (!ok) throw new SeriesError(msg.check.seriesNumberRange((k + 1).toLocaleString("ja-JP")));
          return v;
        },
      };
    }
    case "date":
    case "datetime": {
      const unit = meta.type === "date" ? 1 : MS_PER_DAY;
      const step = values.length === 1 ? unit : commonStep(values as number[]);
      if (step === null) return repeat;
      const last = values.at(-1) as number;
      return {
        kind: "series",
        at: (k) => {
          const v = last + step * (k + 1);
          const days = meta.type === "date" ? v : Math.floor(v / MS_PER_DAY);
          const year = ymdFromDays(days)[0];
          if (year < 1000 || year > 9999) throw new SeriesError(msg.check.seriesDateRange((k + 1).toLocaleString("ja-JP")));
          return v;
        },
      };
    }
    case "text":
      return textSeries(values as string[]) ?? repeat;
    default:
      return repeat;
  }
}

/** 隣どうしの差がすべて同じならその差（2つ未満なら 0 として扱わず null） */
function commonStep(values: readonly number[]): number | null {
  if (values.length < 2) return null;
  const step = roundSignificant(values[1]! - values[0]!);
  for (let i = 2; i < values.length; i++) {
    if (roundSignificant(values[i]! - values[i - 1]!) !== step) return null;
  }
  return step;
}

/** 数字で終わるテキストの連番。続けられなければ null */
function textSeries(values: readonly string[]): Series | null {
  const parts = values.map((v) => /^(.*?)(\d{1,15})$/s.exec(v));
  if (parts.some((p) => p === null)) return null;
  const prefix = parts[0]![1]!;
  if (parts.some((p) => p![1] !== prefix)) return null;
  const numbers = parts.map((p) => Number(p![2]));
  const step = values.length === 1 ? 1 : commonStep(numbers);
  if (step === null || step === 0 || !Number.isInteger(step)) return null;
  const lastDigits = parts.at(-1)![2]!;
  // 先頭が0の数字（009 など）は、その桁数にそろえる
  const width = lastDigits.length > 1 && lastDigits.startsWith("0") ? lastDigits.length : 0;
  const last = numbers.at(-1)!;
  return {
    kind: "series",
    at: (k) => {
      const n = last + step * (k + 1);
      if (n < 0) throw new SeriesError(msg.check.seriesNegative((k + 1).toLocaleString("ja-JP")));
      if (n > Number.MAX_SAFE_INTEGER) throw new SeriesError(msg.check.seriesTooLarge((k + 1).toLocaleString("ja-JP")));
      return prefix + String(n).padStart(width, "0");
    },
  };
}
