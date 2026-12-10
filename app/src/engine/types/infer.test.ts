import { describe, expect, it } from "vitest";
import { inferType } from "./infer";

const ctx = { currentYear: 2026 };
const typeOf = (values: string[]) => inferType(values, ctx).type;

describe("inferType", () => {
  it("ファイルを開くとき（年を補わない）は、年のない日付の列を日付にせず、テキストにして印を付ける", () => {
    const file = { currentYear: null };
    expect(inferType(["12/5", "1/10"], file)).toMatchObject({ type: "text", yearless: true });
    expect(inferType(["2026/12/5", "12/6 9:00"], file)).toMatchObject({ type: "text", yearless: true });
    expect(inferType(["2026/12/5", "2026/12/6"], file)).toMatchObject({ type: "date" });
    expect(inferType(["2026/12/5", "2026/12/6"], file).yearless).toBeUndefined();
    expect(inferType(["12/5", "1/10"], ctx).type).toBe("date");
  });

  it("値がなければテキスト", () => {
    expect(typeOf([])).toBe("text");
  });

  it("数値", () => {
    expect(typeOf(["1", "-2.5", "1,200"])).toBe("number");
  });

  it("0 と 1 だけなら数値、はい／✓ などがあれば真偽値", () => {
    expect(typeOf(["0", "1", "1"])).toBe("number");
    expect(typeOf(["TRUE", "FALSE", "true"])).toBe("boolean");
    expect(typeOf(["はい", "いいえ", "✓"])).toBe("boolean");
  });

  it("先頭が0のコードはテキスト", () => {
    expect(typeOf(["007", "012", "120"])).toBe("text");
  });

  it("通貨記号か「円」がある数は通貨。記号から通貨の種類を決める", () => {
    expect(inferType(["¥1,200", "980", "¥15,000"], ctx)).toMatchObject({ type: "currency", format: { currency: "JPY" } });
    expect(inferType(["1,200円", "980円"], ctx)).toMatchObject({ type: "currency", format: { currency: "JPY" } });
    expect(inferType(["$12.50", "$3"], ctx)).toMatchObject({ type: "currency", format: { currency: "USD" } });
  });

  it("「¥」「$」は通貨が1つに決まらないので、円・米ドルとして読んだ印を付ける。「円」「€」があれば付けない", () => {
    expect(inferType(["¥1,200", "980"], ctx).assumedCurrency).toBe(true);
    expect(inferType(["$12.50", "$3"], ctx).assumedCurrency).toBe(true);
    expect(inferType(["1,200円", "980円"], ctx).assumedCurrency).toBeUndefined();
    expect(inferType(["¥1,200", "980円"], ctx)).toMatchObject({ type: "currency", format: { currency: "JPY" } });
    expect(inferType(["¥1,200", "980円"], ctx).assumedCurrency).toBeUndefined();
    expect(inferType(["€5", "€3.20"], ctx).assumedCurrency).toBeUndefined();
  });

  it("通貨の種類が混ざっていたらテキスト", () => {
    expect(typeOf(["¥1,200", "$3", "€5"])).toBe("text");
  });

  it("日付。時刻付きの値があれば日時。日時として読めない値があればテキスト", () => {
    expect(typeOf(["2026/12/01", "2026/12/02"])).toBe("date");
    expect(typeOf(["2026/12/01 10:33", "2026/12/02 11:00"])).toBe("datetime");
    expect(typeOf(["2026/12/01", "2026-12-02T11:00:00"])).toBe("datetime");
    expect(typeOf(["2026/12/01 10:33", "明日"])).toBe("text");
  });

  it("同じ値がくり返し出てくる短い値は選択肢。出てきた順に選択肢を作る", () => {
    const r = inferType(["東京", "大阪", "東京", "名古屋", "大阪", "東京"], ctx);
    expect(r.type).toBe("choice");
    expect(r.options.map((o) => o.label)).toEqual(["東京", "大阪", "名古屋"]);
    expect(new Set(r.options.map((o) => o.id)).size).toBe(3);
  });

  it("値がほとんど重ならない列・長い値・改行を含む値は選択肢にしない", () => {
    expect(typeOf(["a", "b", "c", "d"])).toBe("text");
    expect(typeOf(Array(4).fill("あ".repeat(31)))).toBe("text");
    expect(typeOf(["1行目\n2行目", "1行目\n2行目", "x", "x"])).toBe("text");
  });

  it("値の種類が21を超える列は選択肢にしない", () => {
    const values = Array.from({ length: 100 }, (_, i) => `値${i % 21}`);
    expect(typeOf(values)).toBe("text");
    expect(typeOf(values.map((_, i) => `値${i % 20}`))).toBe("choice");
  });
});
