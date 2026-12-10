import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta, type ColumnType } from "../../shared/schema";
import {
  daysFromYmd,
  editText,
  formatValue,
  fractionDigits,
  isoDatetime,
  parseDate,
  parseDatetime,
  parseDatetimeAscii,
  parseInput,
  parseYmdAscii,
  ymdFromDays,
  type CellRaw,
} from "./values";

const ctx = { currentYear: 2026 };

function meta(type: ColumnType, extra: Partial<ColumnMeta> = {}): ColumnMeta {
  return { id: "c1", name: "列", type, format: { ...DEFAULT_FORMAT }, options: [], width: 120, ...extra };
}

function parse(type: ColumnType, input: string, extra: Partial<ColumnMeta> = {}) {
  return parseInput(meta(type, extra), input, ctx);
}

const day = (y: number, m: number, d: number) => daysFromYmd(y, m, d)!;

// 設計書「データモデル」の型一覧にある入力例を、そのままテストケースにする
describe("設計書の入力例", () => {
  it("テキスト：東京支店 はそのまま保存する", () => {
    expect(parse("text", "東京支店")).toEqual({ ok: true, value: "東京支店" });
  });

  it("数値：1,234.5 は桁区切りを除いて数値化する", () => {
    expect(parse("number", "1,234.5")).toEqual({ ok: true, value: 1234.5 });
  });

  it("数値：数値にならなければ入力を拒否する", () => {
    expect(parse("number", "abc")).toEqual({ ok: false, message: "数値として読めません：「abc」" });
  });

  it("通貨：¥1,200 は記号と桁区切りを除いて数値化し、表示時に記号を付ける", () => {
    expect(parse("currency", "¥1,200")).toEqual({ ok: true, value: 1200 });
    expect(formatValue(meta("currency"), 1200)).toBe("¥1,200");
  });

  it("日付：2026/12/5 と、年なしの 12/5（今年として解釈）", () => {
    expect(parse("date", "2026/12/5")).toEqual({ ok: true, value: day(2026, 12, 5) });
    expect(parse("date", "12/5")).toEqual({ ok: true, value: day(2026, 12, 5) });
    // ファイルを開くとき（年を補わない）は、年のない日付を読まない
    expect(parseDate("12/5", { currentYear: null })).toBeNull();
    expect(parseDate("12月5日", { currentYear: null })).toBeNull();
    expect(parseDate("2026/12/5", { currentYear: null })).toBe(day(2026, 12, 5));
    expect(parseDatetime("12/5 8:00", { currentYear: null })).toBeNull();
  });

  it("真偽値：✓、TRUE、はい", () => {
    for (const input of ["✓", "TRUE", "はい"]) expect(parse("boolean", input)).toEqual({ ok: true, value: 1 });
  });

  it("選択肢：選択肢にない値は拒否する", () => {
    const options = [{ id: 1, label: "対応中", color: "blue" as const }];
    expect(parse("choice", "対応中", { options })).toEqual({ ok: true, value: 1 });
    expect(parse("choice", "完了", { options })).toEqual({
      ok: false,
      message: "選択肢にない値です：「完了」",
      notInChoices: true,
    });
  });
});

describe("parseInput", () => {
  it("空欄はどの型でも空値にする", () => {
    for (const type of ["text", "number", "currency", "date", "boolean", "choice"] as const) {
      expect(parse(type, "  ")).toEqual({ ok: true, value: null });
    }
  });

  it.each([
    ["１２３", 123],
    ["007", 7],
    ["-12.5", -12.5],
    [" 42 ", 42],
  ])("数値：%s → %d（全角数字と先頭の0も受け付ける）", (input, expected) => {
    expect(parse("number", input)).toEqual({ ok: true, value: expected });
  });

  it("整数の部分が15桁を超える数は入れず、理由と代わりの方法を示す", () => {
    expect(parse("number", "999,999,999,999,999")).toEqual({ ok: true, value: 999999999999999 });
    for (const input of ["1234567890123456", "１２３４５６７８９０１２３４５６７", "-12,345,678,901,234,567.5"]) {
      const result = parse("number", input);
      expect(result.ok).toBe(false);
      expect(!result.ok && result.message).toMatch(
        /^整数の部分が15桁を超える数は、そのままの形では入れられません：「.+」。番号やコードならテキストの列に、大きな数なら 1.5e20 のように指数の形で入れてください$/,
      );
    }
    for (const input of ["¥1,234,567,890,123,456", "12345678901234567円"]) {
      const result = parse("currency", input);
      expect(!result.ok && result.message).toMatch(/^15桁を超える数は正確に持てないため、入れられません：「.+」。番号やコードなら、テキストの列にしてください$/);
    }
    // 数値は有効数字15桁まで（小数の桁はいくつでもよい）
    expect(parse("number", "0.12345678912")).toEqual({ ok: true, value: 0.12345678912 });
    expect(parse("number", "0.00000000006674")).toEqual({ ok: true, value: 6.674e-11 });
    expect(parse("number", "1234567890.12345")).toEqual({ ok: true, value: 1234567890.12345 });
    expect(parse("number", "1234567890.123456")).toEqual({
      ok: false,
      message: "有効数字が15桁を超える数は正確に持てないため、入れられません：「1234567890.123456」",
    });
    // 通貨は小数10桁まで
    expect(parse("currency", "$0.1234567891")).toEqual({ ok: true, value: 0.1234567891 });
    expect(parse("currency", "$0.30000000000000004")).toMatchObject({ ok: false, message: expect.stringMatching(/^小数は10桁までです/) });
    // 桁が多くても数の形でないものは、ふつうの「読めません」
    expect(parse("number", "12345678901234567a")).toMatchObject({ ok: false, message: expect.stringMatching(/^数値として読めません/) });
  });

  it.each([
    ["1,200円", 1200],
    ["￥980", 980],
    ["-¥1,200", -1200],
    ["¥-1,200", -1200],
    ["$12.50", 12.5],
    ["3000", 3000],
  ])("通貨：%s → %d", (input, expected) => {
    expect(parse("currency", input)).toEqual({ ok: true, value: expected });
  });

  it("数値の列には指数の形でも入れられる（通貨は入れられない）", () => {
    expect(parse("number", "6.674e-11")).toEqual({ ok: true, value: 6.674e-11 });
    expect(parse("number", "1.5E20")).toEqual({ ok: true, value: 1.5e20 });
    expect(parse("number", "-2e+3")).toEqual({ ok: true, value: -2000 });
    expect(parse("number", "６．６７４ｅ－１１")).toEqual({ ok: true, value: 6.674e-11 });
    expect(parse("number", "1.2345678901234567e5")).toEqual({
      ok: false,
      message: "有効数字が15桁を超える数は正確に持てないため、入れられません：「1.2345678901234567e5」",
    });
    expect(parse("number", "1e400")).toEqual({ ok: false, message: "指数は -300 から 300 までです：「1e400」" });
    expect(parse("currency", "1e5")).toEqual({ ok: false, message: "金額として読めません：「1e5」" });
  });

  it("通貨：数にならなければ拒否する", () => {
    expect(parse("currency", "¥abc")).toEqual({ ok: false, message: "金額として読めません：「¥abc」" });
  });

  it.each([
    ["2026-12-05", [2026, 12, 5]],
    ["2026年12月5日", [2026, 12, 5]],
    ["12月5日", [2026, 12, 5]],
    ["２０２６／１２／５", [2026, 12, 5]],
    ["2024/2/29", [2024, 2, 29]],
  ] as const)("日付：%s", (input, [y, m, d]) => {
    expect(parse("date", input)).toEqual({ ok: true, value: day(y, m, d) });
  });

  it.each(["2026/2/30", "2025/02/07 10:33", "13/1", "明日", "2026/13/1"])("日付として読めない：%s", (input) => {
    const r = parse("date", input);
    expect(r.ok).toBe(false);
  });

  it("真偽値：FALSE、いいえ、0 などは偽、それ以外は拒否する", () => {
    for (const input of ["FALSE", "false", "いいえ", "0", "×"]) expect(parse("boolean", input)).toEqual({ ok: true, value: 0 });
    expect(parse("boolean", "たぶん").ok).toBe(false);
  });

  it("長すぎる値はエラーの文で途中までにする", () => {
    const r = parse("number", "あ".repeat(50));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toBe(`数値として読めません：「${"あ".repeat(40)}…」`);
  });
});

describe("formatValue", () => {
  it("数値：桁区切りと小数の桁数", () => {
    // 初めは区切らない（年の 2026 が 2,026 にならないように）。桁区切りを付けた列は 3桁ごとに区切る
    expect(formatValue(meta("number"), 1234567.891)).toBe("1234567.891");
    expect(formatValue(meta("number", { format: { ...DEFAULT_FORMAT, thousands: true } }), 1234567.891)).toBe("1,234,567.891");
    const fixed = meta("number", { format: { ...DEFAULT_FORMAT, decimals: 2, thousands: false } });
    expect(formatValue(fixed, 1234.5)).toBe("1234.50");
  });

  it("数値：小数の桁数が「自動」なら、渡した桁数（列でいちばん長い桁）にそろえる。決めた桁数があればそちらを使う", () => {
    expect(formatValue(meta("number"), 1, 4)).toBe("1.0000");
    expect(formatValue(meta("number"), 1.2222, 4)).toBe("1.2222");
    expect(formatValue(meta("number"), 1234.5, 2)).toBe("1234.50");
    // 計算の誤差は有効数字15桁で丸めて出す
    expect(formatValue(meta("number"), 0.1 + 0.2, 1)).toBe("0.3");
    const fixed = meta("number", { format: { ...DEFAULT_FORMAT, decimals: 1 } });
    expect(formatValue(fixed, 1.2222, 4)).toBe("1.2");
  });

  it("通貨：通貨ごとの記号と小数の桁数、マイナス", () => {
    expect(formatValue(meta("currency"), -1200)).toBe("-¥1,200");
    const usd = meta("currency", { format: { ...DEFAULT_FORMAT, currency: "USD" } });
    expect(formatValue(usd, 12.5)).toBe("$12.50");
  });

  it("日付：表示形式", () => {
    const d = day(2026, 1, 5);
    // 初めはハイフン区切り（国によって読み方が変わらない形）
    expect(formatValue(meta("date"), d)).toBe("2026-01-05");
    const show = (datePattern: string) => formatValue(meta("date", { format: { ...DEFAULT_FORMAT, datePattern: datePattern as never } }), d);
    expect(show("yyyy-MM")).toBe("2026-01");
    expect(show("yy-MM")).toBe("26-01");
    expect(show("yyyy")).toBe("2026");
    expect(show("yy")).toBe("26");
    // 2桁の年は、2000年ちょうどや1905年でも2桁
    expect(formatValue(meta("date", { format: { ...DEFAULT_FORMAT, datePattern: "yy" } }), day(2000, 1, 1))).toBe("00");
    expect(formatValue(meta("date", { format: { ...DEFAULT_FORMAT, datePattern: "yy" } }), day(1905, 1, 1))).toBe("05");
  });

  it("真偽値と選択肢", () => {
    expect(formatValue(meta("boolean"), 1)).toBe("TRUE");
    expect(formatValue(meta("boolean"), 0)).toBe("FALSE");
    const options = [{ id: 3, label: "完了", color: "green" as const }];
    expect(formatValue(meta("choice", { options }), 3)).toBe("完了");
  });
});

describe("editText", () => {
  it("表示で丸めた数も、元の精度で編集を始める", () => {
    const m = meta("number", { format: { ...DEFAULT_FORMAT, decimals: 0 } });
    expect(formatValue(m, 1234.5678)).toBe("1235");
    expect(editText(m, 1234.5678)).toBe("1234.5678");
  });

  it("ふつうの数は指数の形にせず、整数が15桁を超える数と、小数が10桁に収まらない小さな数は指数の形（読み直せる）にする", () => {
    expect(editText(meta("number"), 1e-7)).toBe("0.0000001");
    expect(editText(meta("number"), 1 / 3)).toBe("0.3333333333333333");
    expect(editText(meta("number"), 1.5e22)).toBe("1.5e22");
    expect(editText(meta("number"), 6.674e-11)).toBe("6.674e-11");
    expect(editText(meta("number"), -1.23e-20)).toBe("-1.23e-20");
    expect(editText(meta("currency"), 1200)).toBe("1200");
  });

  it("「自動」の数値の列は、15桁を超える整数と、小数が10桁に収まらない小さな数を指数の形（Excel と同じ形）で見せる", () => {
    const m = meta("number");
    expect(formatValue(m, 6.674e-11)).toBe("6.674E-11");
    expect(formatValue(m, 1.5e20)).toBe("1.5E+20");
    expect(formatValue(m, -1e300)).toBe("-1E+300");
    expect(formatValue(m, 1 / 3)).toBe("0.3333333333");
    expect(formatValue(m, 0.00001234)).toBe("0.00001234");
    // 列でそろえるとき（Table.autoDecimals・autoExponent）
    expect(formatValue(m, 6.674e-11, 3, true)).toBe("6.674E-11");
    expect(formatValue(m, 2e-11, 3, true)).toBe("2.000E-11");
    expect(formatValue(m, 1200, 3, true)).toBe("1.200E+03");
    // 書式で選んだとき（小数の桁数は仮数の桁数）
    const fixed = meta("number", { format: { ...DEFAULT_FORMAT, exponent: true, decimals: 2 } });
    expect(formatValue(fixed, 6.674e-11)).toBe("6.67E-11");
    expect(formatValue(fixed, 1200)).toBe("1.20E+03");
    // % の列では指数にしない
    expect(formatValue(meta("number", { format: { ...DEFAULT_FORMAT, percent: true, exponent: true } }), 0.125)).toBe("12.5%");
  });

  it("編集の文字列を読み直すと、同じ値に戻る", () => {
    const cases: [ColumnType, CellRaw][] = [
      ["number", -0.125],
      ["number", 999999999999999],
      ["number", 6.674e-11],
      ["number", 1.5e22],
      ["number", -1.23456789012345e-300],
      ["currency", 1200],
      ["date", day(2026, 12, 5)],
      ["boolean", 0],
      ["text", "東京 支店"],
    ];
    for (const [type, raw] of cases) {
      const m = meta(type);
      expect(parseInput(m, editText(m, raw), ctx)).toEqual({ ok: true, value: raw });
    }
  });
});

describe("日付と日数", () => {
  it("1970-01-01 が 0 日で、往復しても変わらない", () => {
    expect(daysFromYmd(1970, 1, 1)).toBe(0);
    expect(ymdFromDays(day(2026, 12, 5))).toEqual([2026, 12, 5]);
    expect(ymdFromDays(day(1900, 3, 1))).toEqual([1900, 3, 1]);
  });
});

describe("parseYmdAscii（日付の速い道）", () => {
  const ctx = { currentYear: 2026 };

  it("半角の年月日は、ふつうの読み方と同じ結果になる", () => {
    for (const s of ["2026/12/05", "2026-1-5", "2026.12.5", "2024/2/29", "2026/02/29", "2026/13/01", "2026/0/10"]) {
      expect(parseYmdAscii(s, 0, s.length)).toBe(parseDate(` ${s} `, ctx));
    }
    expect(parseYmdAscii("2026/02/29", 0, 10)).toBeNull();
  });

  it("文字列の一部（CSV の値の範囲）を読む", () => {
    const line = "x,2026/12/05,y";
    expect(parseYmdAscii(line, 2, 12)).toBe(daysFromYmd(2026, 12, 5));
  });

  it("ほかの形はふつうの読み方に任せる（undefined）", () => {
    for (const s of ["２０２６/12/5", "2026年12月5日", "12/5", "2026/12-05", "2026/12/05 10:00", "2026/123/5", "26/12/05"]) {
      expect(parseYmdAscii(s, 0, s.length)).toBeUndefined();
    }
    expect(parseDate("２０２６/12/5", ctx)).toBe(daysFromYmd(2026, 12, 5));
  });
});

describe("fractionDigits（表示に要る小数の桁数）", () => {
  it("入力どおりの桁を数え、末尾の0は数えない", () => {
    expect(fractionDigits(1)).toBe(0);
    expect(fractionDigits(-1200)).toBe(0);
    expect(fractionDigits(1.2222)).toBe(4);
    expect(fractionDigits(-12.25)).toBe(2);
    expect(fractionDigits(0.07)).toBe(2);
    expect(fractionDigits(1e-7)).toBe(7);
  });

  it("Excel と同じく有効数字15桁で丸めて数える（計算の誤差で桁が伸びない）。上限は入力できる小数の桁数と同じ10桁", () => {
    expect(fractionDigits(0.1 + 0.2)).toBe(1);
    expect(fractionDigits(1.1 * 3)).toBe(1);
    expect(fractionDigits(123456789.12345679)).toBe(6);
    expect(fractionDigits(123456789012345.6)).toBe(0);
    expect(fractionDigits(1 / 3)).toBe(10);
    expect(fractionDigits(1e-16)).toBe(10);
  });

  it("速い道で数えた桁は、有効数字15桁の10進数にして数えた桁と同じ", () => {
    const reference = (n: number) => {
      const s = Math.abs(n).toPrecision(15);
      const e = s.indexOf("e");
      const mantissa = e < 0 ? s : s.slice(0, e);
      const exponent = e < 0 ? 0 : Number(s.slice(e + 1));
      const dot = mantissa.indexOf(".");
      const fraction = dot < 0 ? 0 : mantissa.slice(dot + 1).replace(/0+$/, "").length;
      return Math.min(10, Math.max(0, fraction - exponent));
    };
    // 決まった並びの乱数（テストを毎回同じにする）
    let seed = 1;
    const random = () => ((seed = (seed * 48271) % 2147483647) - 1) / 2147483646;
    for (let i = 0; i < 20_000; i++) {
      const k = i % 16;
      const n = i % 3 === 0 ? (random() - 0.5) * 10 ** (random() * 24 - 10) : Math.round((random() - 0.5) * 10 ** (k + 3)) / 10 ** k;
      if (Number.isInteger(n)) continue;
      expect(fractionDigits(n), String(n)).toBe(reference(n));
    }
  });
});

describe("日時", () => {
  /** 壁の時計の時刻（タイムゾーンなし）をミリ秒にする */
  const at = (y: number, mo: number, d: number, h = 0, mi = 0, sec = 0, ms = 0) => day(y, mo, d) * 86_400_000 + ((h * 60 + mi) * 60 + sec) * 1000 + ms;

  it("いろいろな書き方を読む。日付だけなら 0:00、年がなければ今年", () => {
    const cases: [string, number][] = [
      ["2026/12/5 14:30", at(2026, 12, 5, 14, 30)],
      ["2026-12-05 09:05:07", at(2026, 12, 5, 9, 5, 7)],
      ["2026-12-05T09:05", at(2026, 12, 5, 9, 5)],
      ["2026.12.5 9:05", at(2026, 12, 5, 9, 5)],
      ["2026年12月5日 14時30分", at(2026, 12, 5, 14, 30)],
      ["2026年12月5日 14時", at(2026, 12, 5, 14)],
      ["２０２６／１２／５　１４：３０", at(2026, 12, 5, 14, 30)],
      ["12/5 8:00", at(2026, 12, 5, 8)],
      ["2026/12/5", at(2026, 12, 5)],
      ["2026-12-05 23:59:59.999", at(2026, 12, 5, 23, 59, 59, 999)],
      ["2026-12-05 09:05:07.5", at(2026, 12, 5, 9, 5, 7, 500)],
      ["2026-12-05 09:05:07.05", at(2026, 12, 5, 9, 5, 7, 50)],
      ["2026-12-05T09:05:07.123", at(2026, 12, 5, 9, 5, 7, 123)],
      ["2026年12月5日 9:05:07.250", at(2026, 12, 5, 9, 5, 7, 250)],
      ["  2026/12/5   14:30  ", at(2026, 12, 5, 14, 30)],
    ];
    for (const [input, expected] of cases) expect(parseDatetime(input, ctx), input).toBe(expected);
  });

  it("ありえない日時や時刻だけの値は読まない", () => {
    for (const input of ["2026/2/30 10:00", "2026/12/5 24:00", "2026/12/5 10:60", "2026/12/5 10:5", "14:30", "2026/12/5 午後", "あした"]) {
      expect(parseDatetime(input, ctx), input).toBeNull();
    }
    expect(parse("datetime", "あした")).toEqual({ ok: false, message: "日時として読めません：「あした」（例：2026/12/5 14:30）" });
  });

  it("ミリ秒より細かい時刻は、黙って切り捨てずに読まない（理由を分けて伝える）", () => {
    for (const input of ["2026-12-05 09:05:07.1234", "2026-12-05T09:05:07.123456Z", "2026/12/5 9:05:07.0000"]) {
      expect(parseDatetime(input, ctx), input).toBeNull();
      expect(parseDatetimeAscii(input, 0, input.length), input).not.toBe(at(2026, 12, 5, 9, 5, 7, 123));
    }
    expect(parse("datetime", "2026-12-05 09:05:07.1234")).toEqual({
      ok: false,
      message: "日時はミリ秒（秒の小数3桁）までしか持てないため、入れられません：「2026-12-05 09:05:07.1234」。それより細かい時刻が要るときは、テキストの列にしてください",
    });
    for (const input of ["2026-12-05 09:05.123", "2026-12-05 09:05:07."]) expect(parseDatetime(input, ctx), input).toBeNull();
  });

  it("タイムゾーン付き（Z、+09:00）は、このパソコンの時刻に直す", () => {
    const instant = Date.UTC(2026, 11, 5, 5, 30);
    const local = new Date(instant);
    const expected = at(local.getFullYear(), local.getMonth() + 1, local.getDate(), local.getHours(), local.getMinutes());
    expect(parseDatetime("2026-12-05T05:30:00Z", ctx)).toBe(expected);
    expect(parseDatetime("2026-12-05T14:30:00+09:00", ctx)).toBe(expected);
    expect(parseDatetime("2026-12-04T21:30-0800", ctx)).toBe(expected);
    expect(parseDatetime("2026-12-05T05:30:00.250Z", ctx)).toBe(expected + 250);
  });

  it("速い道（CSV）は、ふつうの読み方と同じ結果。ほかの形は任せる", () => {
    for (const input of ["2026-12-05 09:05:07", "2026/1/5 9:05", "2026-12-05T23:59", "2026/2/30 10:00", "2026/12/5 24:00", "2026-12-05 09:05:07.5", "2026-12-05 09:05:07.123"]) {
      const fast = parseDatetimeAscii(input, 0, input.length);
      expect(fast, input).not.toBeUndefined();
      expect(fast, input).toBe(parseDatetime(input, ctx));
    }
    for (const input of ["2026/12/5", "2026年12月5日 9:00", "2026/12/5 9:5", "2026-12-05T09:05Z", "12/5 9:00", "2026-12-05 09:05:07.1234", "2026-12-05 09:05:07."]) {
      expect(parseDatetimeAscii(input, 0, input.length), input).toBeUndefined();
    }
    expect(parseDatetimeAscii("x,2026-12-05 09:05,y", 2, 18)).toBe(at(2026, 12, 5, 9, 5));
  });

  it("表示の形を選べる。前に保存した列（形の設定がない）は初めの形", () => {
    const v = at(2026, 12, 5, 9, 5, 7, 25);
    const show = (datetimePattern?: string) =>
      formatValue(meta("datetime", { format: { ...DEFAULT_FORMAT, datetimePattern: datetimePattern as never } }), v);
    expect(show("yyyy-MM-dd HH:mm")).toBe("2026-12-05 09:05");
    expect(show("yyyy-MM-dd HH:mm:ss")).toBe("2026-12-05 09:05:07");
    expect(show("yyyy-MM")).toBe("2026-12");
    expect(show("yy-MM")).toBe("26-12");
    expect(show("yyyy")).toBe("2026");
    expect(show("yy")).toBe("26");
    expect(show("HH:mm:ss")).toBe("09:05:07");
    expect(show("yyyy-MM-dd HH:mm:ss.SSS")).toBe("2026-12-05 09:05:07.025");
    expect(show("HH:mm:ss.SSS")).toBe("09:05:07.025");
    expect(show("HH:mm")).toBe("09:05");
    const { datetimePattern: _omit, ...older } = DEFAULT_FORMAT;
    expect(formatValue(meta("datetime", { format: older }), v)).toBe("2026-12-05 09:05");
    expect(isoDatetime(v)).toBe("2026-12-05 09:05:07.025");
    expect(isoDatetime(at(2026, 12, 5, 9, 5, 7))).toBe("2026-12-05 09:05:07");
    // 1970年より前も
    expect(isoDatetime(at(1969, 12, 31, 23, 0))).toBe("1969-12-31 23:00:00");
    expect(isoDatetime(at(1969, 12, 31, 23, 59, 59, 999))).toBe("1969-12-31 23:59:59.999");
  });

  it("編集の文字列を読み直すと、同じ値に戻る（秒・ミリ秒は 0 でなければ出す）", () => {
    const m = meta("datetime");
    expect(editText(m, at(2026, 12, 5, 9, 5))).toBe("2026-12-05 09:05");
    expect(editText(m, at(2026, 12, 5, 9, 5, 7))).toBe("2026-12-05 09:05:07");
    expect(editText(m, at(2026, 12, 5, 9, 5, 0, 7))).toBe("2026-12-05 09:05:00.007");
    for (const v of [at(2026, 12, 5, 9, 5), at(2026, 12, 5, 23, 59, 59), at(1969, 1, 1, 0, 0, 1), at(2026, 12, 5, 9, 5, 7, 250), at(1969, 12, 31, 23, 59, 59, 999)]) {
      expect(parseInput(m, editText(m, v), ctx)).toEqual({ ok: true, value: v });
    }
  });
});
