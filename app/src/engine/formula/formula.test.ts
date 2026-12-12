import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta, type ColumnType } from "../../shared/schema";
import { createColumn, type Column } from "../store/column";
import { randomInt, seededRandom } from "../testing";
import { MS_PER_DAY, daysFromYmd, type CellRaw } from "../types/values";
import { RowError, compileFormula, roundResult, typeName, type FormulaColumn } from "./compile";
import { FormulaError, closeParens, parse, referencedNames, renameColumnInFormula } from "./parse";

const day = (y: number, m: number, d: number) => daysFromYmd(y, m, d)!;
const TODAY = day(2026, 12, 9);

/** 1行だけのテーブルを作る。値が null なら空 */
function env(columns: Record<string, { type: ColumnType; value: CellRaw | null; currency?: "JPY" | "USD"; errors?: string }>) {
  const map = new Map<string, FormulaColumn>();
  let id = 0;
  for (const [name, c] of Object.entries(columns)) {
    const data: Column = createColumn(c.type);
    data.ensureLength(1);
    if (c.value !== null) data.set(0, c.value);
    const meta: ColumnMeta = {
      id: `c${id++}`,
      name,
      type: c.type,
      format: { ...DEFAULT_FORMAT, currency: c.currency ?? "JPY" },
      options: c.type === "choice" ? [{ id: 1, label: "完了", color: "green" }] : [],
      width: 120,
    };
    map.set(name, { meta, data, ...(c.errors && { errorAt: () => c.errors! }) });
  }
  return { column: (name: string) => map.get(name) ?? null, today: TODAY };
}

const COLS = env({
  単価: { type: "currency", value: 1200 },
  数量: { type: "number", value: 3 },
  空: { type: "number", value: null },
  名前: { type: "text", value: "山田" },
  日付: { type: "date", value: day(2026, 1, 31) },
  日時: { type: "datetime", value: day(2026, 1, 31) * MS_PER_DAY + (9 * 3600 + 30 * 60) * 1000 },
  済: { type: "boolean", value: 1 },
  状態: { type: "choice", value: 1 },
  ドル: { type: "currency", value: 10, currency: "USD" },
  壊れ: { type: "number", value: null, errors: "0 で割ることはできません" },
});

/** 1行目を計算する */
function run(source: string, e = COLS) {
  const c = compileFormula(source, e);
  return { value: c.evaluate(0), type: typeName(c.type), refs: [...c.refs] };
}

/** 1行目の結果。数は、列に入れるときと同じく有効数字15桁に丸める（recalc.ts） */
const value = (source: string) => {
  const v = run(source).value;
  return typeof v === "number" ? roundResult(v) : v;
};
const errorOf = (source: string) => {
  const v = run(source).value;
  return v instanceof RowError ? v.message : null;
};
const compileError = (source: string) => {
  try {
    compileFormula(source, COLS);
    return null;
  } catch (e) {
    if (e instanceof FormulaError) return e.message;
    throw e;
  }
};

describe("読み方", () => {
  it("演算子の強さ：かけ算が先、^ は符号より先、比較は & より後", () => {
    expect(value("1 + 2 * 3")).toBe(7);
    expect(value("(1 + 2) * 3")).toBe(9);
    expect(value("-2 ^ 2")).toBe(-4);
    expect(value("2 ^ 3 ^ 2")).toBe(512);
    expect(value('"a" & "b" = "ab"')).toBe(true);
    expect(value("1 < 2 AND 2 < 3 OR FALSE")).toBe(true);
    expect(value("NOT 1 > 2")).toBe(true);
  });

  it("先頭の = は読み飛ばす。全角の記号・数字も読む。文字の \"\" は \" になる", () => {
    expect(value("=[数量] * 2")).toBe(6);
    expect(value("＝［数量］＊２")).toBe(6);
    expect(value('"a""b"')).toBe('a"b');
    expect(value("TRUE")).toBe(true);
    expect(value("if(true, 1, 2)")).toBe(1);
  });

  it("書き方の誤りは、理由を日本語で出す", () => {
    expect(compileError("")).toBe("数式を書いてください");
    expect(compileError("[数量")).toBe("列名の終わりの ] がありません");
    expect(compileError('"abc')).toBe('文字の終わりの " がありません');
    expect(compileError("(1 + 2")).toContain("閉じかっこ ) がありません");
    expect(compileError("1 + 2)")).toBe("閉じかっこ ) が多すぎます");
    expect(compileError("1 2")).toContain("の前に演算子");
    expect(compileError("1 +")).toBe("数式が途中で終わっています");
    expect(compileError("数量 * 2")).toContain("「数量」が何か分かりません。列は [数量]");
    expect(compileError("price * 2")).toContain("[PRICE] のように [ ] で囲み");
    expect(compileError("1 != 2")).toContain("<> と書いて");
    expect(compileError("{税率}")).toContain("定数");
  });

  it("位置を持つ", () => {
    try {
      parse("1 + [数量");
    } catch (e) {
      expect((e as FormulaError).at).toBe(4);
    }
  });

  it("列名を書き換える。参照している列名の一覧", () => {
    expect(renameColumnInFormula("[単価] * [数量] + [単価]", "単価", "価格")).toBe("[価格] * [数量] + [価格]");
    expect(renameColumnInFormula('"[単価]" & [名前]', "単価", "価格")).toBe('"[単価]" & [名前]');
    expect(renameColumnInFormula("[a]", "a", "x]y")).toBe("[x]]y]");
    expect(referencedNames("[a] + [b] * [a]")).toEqual(["a", "b"]);
  });
});

describe("閉じかっこを足す", () => {
  it("終わりの「)」が足りなければ、足りない数だけ後ろに足す", () => {
    expect(closeParens("ROUND([a] * 1.1")).toBe("ROUND([a] * 1.1)");
    expect(closeParens('IF([a] > 1, "x", LEFT([b], 2  ')).toBe('IF([a] > 1, "x", LEFT([b], 2))');
    expect(closeParens("=SUM（[a]")).toBe("=SUM（[a])");
    expect(closeParens("[a] + 1")).toBe("[a] + 1");
  });
  it("文字や列名の中のかっこは数えない。閉じていない \" や ]、「)」が多すぎるときはそのまま", () => {
    expect(closeParens('LEN("(((") + LEN([(列)]')).toBe('LEN("(((") + LEN([(列)])');
    expect(closeParens('LEN("abc')).toBe('LEN("abc');
    expect(closeParens("LEN([a")).toBe("LEN([a");
    expect(closeParens("ROUND([a]))")).toBe("ROUND([a]))");
    expect(closeParens("([a]) + ROUND(1")).toBe("([a]) + ROUND(1)");
  });
});

describe("文字の中のエスケープ", () => {
  it("\\n・\\t・\\uXXXX・\\\\ を読む。¥ も \\ と同じ", () => {
    expect(value('"a\\nb"')).toBe("a\nb");
    expect(value('"a\\tb"')).toBe("a\tb");
    expect(value('"a\\u00A0b"')).toBe("a\u00A0b");
    expect(value('"a\\\\nb"')).toBe("a\\nb");
    expect(value('"a¥nb"')).toBe("a\nb");
    expect(value('"a¥¥nb"')).toBe("a¥nb");
  });

  it("決めた文字が続かない \\・¥ はそのまま", () => {
    expect(value('"C:\\data"')).toBe("C:\\data");
    expect(value('"¥1,000"')).toBe("¥1,000");
    expect(value('"末尾\\"')).toBe("末尾\\");
  });

  it("\\u の後ろが4桁の16進数でなければ理由を出す", () => {
    expect(compileError('"\\u12"')).toContain("16進数の4桁");
    expect(compileError('"¥uxyz1"')).toContain("¥u00A0");
  });

  it("REPLACE で改行を探すと、Windows の改行や CR だけの改行にも当たる", () => {
    expect(value('REPLACE("1\\n2", "\\n", "")')).toBe("12");
    expect(value('REPLACE("1" & "\\u000D\\u000A" & "2" & "\\u000D" & "3", "\\n", "/")')).toBe("1/2/3");
    expect(value('REPLACE("a.b\\nc", ".b\\n", "-")')).toBe("a-c");
    expect(value('REPLACE("a\\tb", "\\t", " ")')).toBe("a b");
  });
});

describe("型", () => {
  it("通貨×数値は通貨、通貨÷通貨は数値、日付−日付は数値", () => {
    expect(run("[単価] * [数量]")).toMatchObject({ value: 3600, type: "通貨（¥）" });
    expect(run("[単価] / [単価]").type).toBe("数値");
    expect(run("[日付] - [日付]").type).toBe("数値");
    expect(run("[日付] + 1")).toMatchObject({ value: day(2026, 2, 1), type: "日付" });
    expect(run('[名前] & "様"')).toMatchObject({ value: "山田様", type: "テキスト" });
    expect(run("[数量] > 2").type).toBe("真偽値");
  });

  it("参照している列", () => {
    expect(run("[単価] * [数量] + [単価]").refs).toEqual(["c0", "c1"]);
  });

  it("型の合わない式は、計算の前にエラー", () => {
    expect(compileError("[日付] + [名前]")).toContain("できません");
    expect(compileError("[名前] + 1")).toContain("& を使ってください");
    expect(compileError("[単価] * [単価]")).toBe("通貨どうしはかけ算できません");
    expect(compileError("[単価] + [ドル]")).toContain("足し算できません");
    expect(compileError("[名前] > 1")).toContain("比べられません");
    expect(compileError("IF([数量], 1, 2)")).toContain("IF の条件には真偽値が要ります");
    expect(compileError('IF([済], 1, "a")')).toContain("型がそろっていません");
    expect(compileError("[ない列] * 2")).toBe("「ない列」という列はありません");
    expect(compileError("[済] AND 1")).toContain("真偽値が要ります");
  });

  it("選択肢はテキストとして扱う。真偽値は TRUE・FALSE", () => {
    expect(value('[状態] = "完了"')).toBe(true);
    expect(value("[済]")).toBe(true);
    expect(value('[済] & ""')).toBe("TRUE");
  });

  it("日付・日時と \"2026-12-01\" の形の文字を比べられる", () => {
    expect(value('[日付] < "2026-02-01"')).toBe(true);
    expect(value('[日時] > "2026-01-31 09:00"')).toBe(true);
    expect(value('[日付] = "2026-01-31"')).toBe(true);
    expect(compileError('[日付] < "来月"')).toContain("日付として読めません");
  });
});

describe("行ごとのエラー", () => {
  it("空の列を計算に使うと、その列名を出す", () => {
    expect(errorOf("[空] * 2")).toBe("[空] が空のため計算できません");
    expect(errorOf("1 / 0")).toBe("0 で割ることはできません");
    expect(errorOf("[空] > 1")).toBe("[空] が空のため計算できません");
  });

  it("= と <> は空も比べられる。& では空は \"\"", () => {
    expect(value("[空] = 1")).toBe(false);
    expect(value("[空] <> 1")).toBe(true);
    expect(value('[空] & "x"')).toBe("x");
  });

  it("計算できない計算列を使うと、その理由も出す", () => {
    expect(errorOf("[壊れ] + 1")).toBe("[壊れ] が計算できないため計算できません（0 で割ることはできません）");
  });

  it("結果は有効数字15桁に丸める。足し算・引き算の、元の数より15桁以上小さい誤差は 0 にする", () => {
    expect(value("0.1 + 0.2")).toBe(0.3);
    expect(value("1 / 3")).toBe(0.333333333333333);
    expect(value("0.3 - 0.1 * 3")).toBe(0);
    expect(value("(0.1 + 0.2) - 0.3")).toBe(0);
    // 小さな数どうしの計算は、小さな数のまま
    expect(value("0.00000000006674 * 3")).toBe(2.0022e-10);
    expect(value("0.00000000006674 - 0.0000000000667")).toBe(4e-14);
  });

  it("計算の途中では丸めない（20 / 60 * 3000 は 999.9999999 ではなく 1000）", () => {
    expect(value("20 / 60 * 3000")).toBe(1000);
    expect(value("[数量] / 60 * 3000")).toBe(150);
    expect(value("5 / 60 * 3000")).toBe(250);
    expect(value("1 / 3 * 3")).toBe(1);
    expect(value("(1 / 7) * 7 * 100")).toBe(100);
  });

  it("数どうしの比べ算は有効数字15桁に丸めてから比べる", () => {
    expect(value("0.1 + 0.2 = 0.3")).toBe(true);
    expect(value("1 / 3 * 3 = 1")).toBe(true);
    expect(value("0.1 + 0.2 > 0.3")).toBe(false);
    expect(value('(0.1 + 0.2) & ""')).toBe("0.3");
  });

  it("FLOOR・CEILING・MOD・ROUND は、割り算の誤差で切り捨てがずれない", () => {
    expect(value("FLOOR(0.3 / 0.1)")).toBe(3);
    expect(value("FLOOR(0.7, 0.1)")).toBe(0.7);
    expect(value("CEILING(0.1 * 3, 0.1)")).toBe(0.3);
    expect(value("MOD(0.3, 0.1)")).toBe(0);
    expect(value("ROUND(1.005 * 1000 / 1000, 2)")).toBe(1.01);
  });

  it("ROUND は、境目のすぐ下なら切り捨て、境目とそのすぐ上なら切り上げる（負の数は絶対値で）", () => {
    const cases: [string, number, number][] = [
      // 数, 桁数, 結果
      ["0.4999999999", 0, 0],
      ["0.5", 0, 1],
      ["0.5000000001", 0, 1],
      ["1.4999999999", 0, 1],
      ["36.4999999999999", 0, 36],
      ["262144.0349999", 2, 262144.03],
      ["262144.035", 2, 262144.04],
      ["262144.0350001", 2, 262144.04],
      ["9204.79345", 4, 9204.7935],
      ["74270630.135135", 5, 74270630.13514],
      ["149.999999999", -2, 100],
      ["150", -2, 200],
      ["999.995", 2, 1000],
    ];
    for (const [n, digits, expected] of cases) {
      expect(value(`ROUND(${n}, ${digits})`), `ROUND(${n}, ${digits})`).toBe(expected);
      // 0 は -0 にしない
      expect(value(`ROUND(-${n}, ${digits})`), `ROUND(-${n}, ${digits})`).toBe(expected === 0 ? 0 : -expected);
    }
  });

  it("ROUND は、有効数字15桁までのどの数でも、10進数で四捨五入した結果と同じ", () => {
    const random = seededRandom(3);
    const digitsOf = (length: number) => Array.from({ length }, () => randomInt(random, 10)).join("");
    /** 10進数の文字のまま、整数の計算だけで四捨五入する */
    const exact = (int: string, frac: string, digits: number): number => {
      const units = BigInt(int + frac);
      const shift = frac.length - digits;
      const unit = 10n ** BigInt(Math.max(shift, 0));
      const rounded = shift > 0 ? (units * 2n + unit) / (unit * 2n) : units * 10n ** BigInt(-shift);
      return Number(`${rounded}e${-digits}`);
    };
    for (let i = 0; i < 3000; i++) {
      const int = `${1 + randomInt(random, 9)}${digitsOf(randomInt(random, 8))}`;
      const digits = randomInt(random, 9) - 3;
      const kept = digitsOf(Math.max(digits, 0));
      // 境目ちょうど（5）・すぐ下（4999…）・でたらめ
      const room = 15 - int.length - kept.length;
      const tail = [room >= 1 ? "5" : "", room >= 2 ? `4${"9".repeat(room - 1)}` : "", digitsOf(Math.max(room, 0))][i % 3]!;
      const frac = kept + tail;
      const source = `ROUND(${int}${frac && `.${frac}`}, ${digits})`;
      expect(value(source), source).toBe(exact(int, frac, digits));
    }
  });
});

describe("関数", () => {
  it("論理", () => {
    expect(value('IF([数量] > 2, "多い", "少ない")')).toBe("多い");
    expect(value("IF([数量] > 5, 1)")).toBeNull();
    expect(value('IFS([数量] > 5, "A", [数量] > 2, "B", TRUE, "C")')).toBe("B");
    expect(errorOf('IFS([数量] > 5, "A")')).toContain("どの条件にも当てはまりません");
    expect(value("AND(TRUE, [数量] = 3)")).toBe(true);
    expect(value("OR(FALSE, FALSE)")).toBe(false);
    expect(value("NOT(TRUE)")).toBe(false);
    expect(value("ISBLANK([空])")).toBe(true);
    expect(value("ISBLANK([数量])")).toBe(false);
    expect(value("IFBLANK([空], 0) + 1")).toBe(1);
    expect(run("IFBLANK([単価], 0)").type).toBe("通貨（¥）");
  });

  it("数", () => {
    expect(value("ROUND(2.345, 2)")).toBe(2.35);
    expect(value("ROUND(-2.5, 0)")).toBe(-3);
    expect(value("ROUND(1234, -2)")).toBe(1200);
    expect(value("FLOOR(7.8)")).toBe(7);
    expect(value("FLOOR(17, 5)")).toBe(15);
    expect(value("CEILING(17, 5)")).toBe(20);
    expect(value("CEILING(0.1 * 3, 0.1)")).toBe(0.3);
    expect(value("ABS(-3)")).toBe(3);
    expect(value("MIN(3, 1, 2)")).toBe(1);
    expect(value("MAX([数量], 10)")).toBe(10);
    expect(run("MAX([単価], 0)").type).toBe("通貨（¥）");
  });

  it("文字（絵文字も1文字と数える）", () => {
    expect(value('LEN("あい👍")')).toBe(3);
    expect(value('LEFT("あいう", 2)')).toBe("あい");
    expect(value('LEFT("あいう")')).toBe("あ");
    expect(value('RIGHT("あいう", 2)')).toBe("いう");
    expect(value('MID("あいうえお", 2, 3)')).toBe("いうえ");
    expect(value('UPPER("abc")')).toBe("ABC");
    expect(value('LOWER("ABC")')).toBe("abc");
    expect(value('TRIM("  a   b  ")')).toBe("a b");
    expect(value('FULLWIDTH("ｶﾞｽ AB-1")')).toBe("ガス　ＡＢ－１");
    expect(value('HALFWIDTH("ガス　ＡＢ－１")')).toBe("ガス AB-1");
    expect(value('CONTAINS([名前], "山")')).toBe(true);
    expect(value('REPLACE("a-b-c", "-", "/")')).toBe("a/b/c");
    expect(value('REPLACE("a-b-c", "-", "")')).toBe("abc");
    expect(value('REPLACE("a-b", "", "x")')).toBe("a-b");
    // 置き換える文字の $ はそのまま（正規表現の $1 などにはならない）
    expect(value('REPLACE("a.b", ".", "$&")')).toBe("a$&b");
    expect(compileError('REPLACE("abcdef", 2, 3, "X")')).toContain("LEFT・MID・RIGHT");
    expect(compileError('SUBSTITUTE("a-b-c", "-", "/")')).toContain("REPLACE(テキスト, 探す文字, 置き換える文字)");
    expect(errorOf('LEFT("abc", -1)')).toContain("0以上の整数");
    expect(compileError("LEN([数量])")).toContain("テキストが要ります");
  });

  it("日付", () => {
    expect(value("TODAY()")).toBe(TODAY);
    expect(value("YEAR([日付])")).toBe(2026);
    expect(value("MONTH([日時])")).toBe(1);
    expect(value("DAY([日付])")).toBe(31);
    expect(value('DATEADD([日付], 1, "month")')).toBe(day(2026, 2, 28));
    expect(value('DATEADD([日付], -1, "year")')).toBe(day(2025, 1, 31));
    expect(value('DATEADD([日付], 10, "day")')).toBe(day(2026, 2, 10));
    expect(value('DATEADD([日時], 90, "minute")')).toBe(day(2026, 1, 31) * MS_PER_DAY + 11 * 3_600_000);
    // 日時の値はミリ秒
    const nineThirty = day(2026, 1, 31) * MS_PER_DAY + 9.5 * 3_600_000;
    expect(value('DATEADD([日時], 15, "second")')).toBe(nineThirty + 15_000);
    expect(value("[日時] + 0.5")).toBe(nineThirty + 12 * 3_600_000);
    expect(value('DATEDIFF([日時], DATEADD([日時], 119, "minute"), "hour")')).toBe(1);
    expect(value('DATEDIFF([日時], DATEADD([日時], 3, "second"), "second")')).toBe(3);
    expect(value('[日時] < "2026-01-31 09:30:00.001"')).toBe(true);
    expect(value('[日時] = "2026-01-31 09:30:00.000"')).toBe(true);
    expect(value('DATEADD([日時], 1, "day") - [日時]')).toBe(1);
    expect(value('DATEADD([日時], 6, "hour") - [日時]')).toBe(0.25);
    expect(value('DATEDIFF([日付], TODAY(), "day")')).toBe(TODAY - day(2026, 1, 31));
    expect(value('DATEDIFF([日付], TODAY(), "month")')).toBe(10);
    expect(value('DATEDIFF(DATEADD([日付], -3, "year"), [日付], "year")')).toBe(3);
    expect(compileError('DATEADD([日付], 1, "hour")')).toContain("時刻がない");
    expect(compileError("DATEADD([日付], 1, [名前])")).toContain('" で囲んで');
    expect(compileError('DATEDIFF([日付], TODAY(), "week")')).toContain("使えません");
    // 1000〜9999 年の外になる計算は、単位や書き方によらず行のエラー
    expect(errorOf('DATEADD([日時], 3000000, "day")')).toContain("1000〜9999");
    expect(errorOf('DATEADD([日時], 24 * 3000000, "hour")')).toContain("1000〜9999");
    expect(value('DATEADD([日時], 24 * 365, "hour")')).toBe(day(2027, 1, 31) * MS_PER_DAY + 9.5 * 3_600_000);
    expect(errorOf('DATEADD([日時], -1100 * 365 * 24 * 60, "minute")')).toContain("1000〜9999");
    expect(errorOf("[日付] + 10000000")).toContain("1000〜9999");
    expect(errorOf("[日時] - 2000 * 365")).toContain("1000〜9999");
    // 時刻の数字が範囲の外の日時の文字は読めない（25:00 を翌日の 1:00 にしない）
    expect(compileError('[日時] = "2026-01-31 25:00"')).toContain("読めません");
    expect(compileError('[日時] = "2026-01-31 09:60"')).toContain("読めません");
    expect(value('[日時] < "2026-01-31 23:59:59"')).toBe(true);
  });

  it("引数の数・ない関数・別の名前・集計の関数", () => {
    expect(compileError("ROUND(1)")).toContain("ROUND の引数は2つです（1つあります）");
    expect(compileError("FOO(1)")).toBe("「FOO」という関数はありません");
    expect(compileError("AVG([数量])")).toContain("AVERAGE と書いてください");
    expect(compileError("COALESCE([空], 0)")).toContain("IFBLANK");
    // 集める行のない所（ここのテストの環境）では、集計の関数は使えない
    expect(compileError("SUM([数量])")).toContain("ここでは使えません");
    // 前の行の参照・累計（PREV・CUMSUM）は作らないことにした（2026-12-09）
    expect(compileError("PREV([数量], [日付])")).toBe("「PREV」という関数はありません");
    expect(compileError("CUMSUM([数量], [日付])")).toBe("「CUMSUM」という関数はありません");
  });
});

describe("2026-12-10 に足した関数", () => {
  it("PI・SQRT・EXP・LN：円周率・平方根・e の累乗・自然対数。結果は数値", () => {
    expect(value("PI()")).toBe(3.14159265358979);
    expect(value("ROUND(PI() * 3 ^ 2, 10)")).toBe(28.2743338823);
    expect(value("SQRT(16)")).toBe(4);
    expect(value("SQRT(2)")).toBe(1.4142135623731);
    expect(value("EXP(1)")).toBe(2.71828182845905);
    expect(value("EXP(0)")).toBe(1);
    expect(value("LN(EXP(2))")).toBe(2);
    expect(value("LN(1)")).toBe(0);
    // 通貨を渡しても結果は数値（√¥ や e^¥ は通貨として意味がないため）
    expect(run("SQRT([単価])")).toMatchObject({ type: "数値" });
    expect(errorOf("SQRT(-1)")).toBe("マイナスの数の平方根は求められません");
    expect(errorOf("LN(0)")).toBe("0 以下の数の自然対数は求められません");
    expect(errorOf("EXP(1000)")).toContain("数として表せません");
    expect(compileError("PI(1)")).toContain("PI");
    expect(compileError('SQRT("a")')).toContain("SQRT");
  });

  it("MOD：余りの符号は割る数に合わせる。0 では割れない", () => {
    expect(value("MOD(7, 3)")).toBe(1);
    expect(value("MOD(-1, 3)")).toBe(2);
    expect(value("MOD(1, -3)")).toBe(-2);
    expect(value("MOD(0.3, 0.1)")).toBe(0);
    expect(run("MOD([単価], 500)")).toMatchObject({ value: 200, type: "通貨（¥）" });
    expect(errorOf("MOD(1, 0)")).toBe("0 で割ることはできません");
    expect(compileError("MOD(1, [単価])")).toContain("割る数には通貨ではなく数");
  });

  it("DATE：年・月・日から日付を作る。ない日付は計算できない行", () => {
    expect(run("DATE(2026, 2, 28)")).toMatchObject({ value: day(2026, 2, 28), type: "日付" });
    expect(value("DATE(YEAR([日付]), MONTH([日付]), 1)")).toBe(day(2026, 1, 1));
    expect(errorOf("DATE(2026, 2, 30)")).toContain("2026年2月30日は日付になりません");
    expect(errorOf("DATE(2026, 13, 1)")).toContain("日付になりません");
    expect(errorOf("DATE(2026, 1.5, 1)")).toContain("日付になりません");
  });

  it("WEEKDAY：月曜が 1、日曜が 7", () => {
    expect(value("WEEKDAY(DATE(2026, 12, 7))")).toBe(1);
    expect(value("WEEKDAY(DATE(2026, 12, 13))")).toBe(7);
    expect(value("WEEKDAY(DATE(1969, 12, 31))")).toBe(3);
    // 2026-01-31 は土曜
    expect(value("WEEKDAY([日時])")).toBe(6);
  });

  it("HOUR・MINUTE・SECOND：日時だけ", () => {
    expect(value("HOUR([日時])")).toBe(9);
    expect(value("MINUTE([日時])")).toBe(30);
    expect(value("SECOND([日時])")).toBe(0);
    expect(compileError("HOUR([日付])")).toContain("HOUR の引数には日時が要ります");
  });

  it("TEXT：列の書式と同じ形で文字にする", () => {
    expect(run('TEXT([日付], "yyyy-MM")')).toMatchObject({ value: "2026-01", type: "テキスト" });
    expect(value('TEXT([日時], "yyyy-MM-dd")')).toBe("2026-01-31");
    expect(value('TEXT([日時], "HH:mm")')).toBe("09:30");
    expect(value('TEXT(1234.5, "#,##0.00")')).toBe("1,234.50");
    expect(value('TEXT(0.125, "0.0%")')).toBe("12.5%");
    expect(value('TEXT([単価], "0")')).toBe("1200");
    expect(errorOf('TEXT([空], "0")')).toBe("[空] が空のため計算できません");
    expect(compileError('TEXT([日付], "HH:mm")')).toContain('"yyyy-MM-dd"');
    expect(compileError('TEXT(1, "0.##")')).toContain("数の形は");
    expect(compileError('TEXT([名前], "0")')).toContain("数か日付が要ります");
    expect(compileError("TEXT(1, [名前])")).toContain('" で囲んで書いてください');
  });
});
