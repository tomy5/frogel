import { describe, expect, it } from "vitest";
import { applyColumnPick, applySuggestion, columnPickRange, formulaFunctions, formulaSuggestions, type ColumnPick, argumentHint } from "./formulaComplete";

const COLUMNS = ["商品", "単価", "数量", "売上単価", "Status"];
const at = (text: string, columns = COLUMNS) => formulaSuggestions(text, text.length, columns);
const labels = (text: string, columns = COLUMNS) => at(text, columns)?.items.map((i) => i.label) ?? null;

describe("数式の入力の候補", () => {
  it("関数の一覧は、数式の書き方のヘルプと同じ（名前の順）", () => {
    const names = formulaFunctions().map((f) => f.name);
    expect(names).toContain("ROUND");
    expect(names).toContain("IF");
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it("[ のあとは列名を出し、打った文字で絞る。前から一致するものが先", () => {
    expect(labels("=[")).toEqual(["[商品]", "[単価]", "[数量]", "[売上単価]", "[Status]"]);
    expect(labels("=[単")).toEqual(["[単価]", "[売上単価]"]);
    expect(labels("=[st")).toEqual(["[Status]"]);
    expect(labels("=[ない")).toBeNull();
  });

  it("列名を選ぶと [ ] で囲んで入れ、カーソルは ] のあと。すぐ後ろの ] は二重にしない", () => {
    const text = "=[単]";
    const s = formulaSuggestions(text, 3, COLUMNS)!;
    expect(applySuggestion(text, s, s.items[0]!)).toEqual({ text: "=[単価]", caret: 5 });
    const s2 = at("=[数")!;
    expect(applySuggestion("=[数", s2, s2.items[0]!)).toEqual({ text: "=[数量]", caret: 5 });
  });

  it("英字を打つと関数名（前から一致）と、その文字を含む列名を出す。関数は ( まで入れる", () => {
    const s = at("=i")!;
    expect(s.items.filter((i) => i.kind === "function").map((i) => i.label)).toEqual(formulaFunctions().map((f) => f.name).filter((n) => n.startsWith("I")).slice(0, 8));
    const round = at("=ROU")!;
    const item = round.items.find((i) => i.label === "ROUND")!;
    expect(item.detail).toContain("ROUND(数, 小数の桁数)");
    expect(applySuggestion("=ROU", round, item)).toEqual({ text: "=ROUND(", caret: 7 });
    expect(labels("=sta")).toEqual(["[Status]"]);
  });

  it("日本語入力のままの全角の英字でも関数を探せる", () => {
    expect(labels("=ＲＯＵ")).toContain("ROUND");
  });

  it("[ ] なしで列名を打っても、その列を [ ] で囲んで入れる候補を出す", () => {
    const s = at("=[単価] * 数")!;
    expect(s.items.map((i) => i.label)).toEqual(["[数量]"]);
    expect(applySuggestion("=[単価] * 数", s, s.items[0]!).text).toBe("=[単価] * [数量]");
  });

  it("文字（\" \"）の中、記号や数のすぐあと、閉じた列名のあとでは出さない", () => {
    expect(at('=IF([数量] > 1, "単')).toBeNull();
    expect(at("=[単価] *")).toBeNull();
    expect(at("=[単価] * 1")).toBeNull();
    expect(at("=1.5E")).toBeNull();
    expect(at("=[単価]")).toBeNull();
  });

  it("候補は8つまで", () => {
    const many = Array.from({ length: 20 }, (_, i) => `列${i + 1}`);
    expect(at("=[", many)!.items).toHaveLength(8);
  });
});

describe("表を押して列名を入れる", () => {
  const pick = (text: string, start = text.length, end = start, last: ColumnPick | null = null) => {
    const at = columnPickRange(text, start, end, last);
    return at ? applyColumnPick(text, at, "単価") : null;
  };

  it("値を置ける位置なら、カーソルの位置に [列名] を入れる", () => {
    expect(pick("")?.text).toBe("[単価]");
    expect(pick("=")?.text).toBe("=[単価]");
    expect(pick("[数量] * ")?.text).toBe("[数量] * [単価]");
    expect(pick("ROUND(")?.text).toBe("ROUND([単価]");
    expect(pick("IF([a] > 0, ")?.text).toBe("IF([a] > 0, [単価]");
    expect(pick("[a] > 0 AND ")?.text).toBe("[a] > 0 AND [単価]");
    expect(pick("[a] ＊ ")?.text).toBe("[a] ＊ [単価]");
    const r = pick("[数量] *  + 1", 7);
    expect(r?.text).toBe("[数量] * [単価] + 1");
    expect(r?.caret).toBe(11);
  });

  it("値を置けない位置や、文字の中では入れない", () => {
    expect(pick("[数量]")).toBeNull();
    expect(pick("[数量] * 2")).toBeNull();
    expect(pick('"abc')).toBeNull();
    expect(pick("ROUND")).toBeNull();
    expect(pick("[a] > 0 ANDY")).toBeNull();
  });

  it("閉じていない [ の中なら、[ から閉じる ] までを置き換える", () => {
    expect(pick("[数量] * [単")?.text).toBe("[数量] * [単価]");
    expect(pick("1 + [単]", 5)?.text).toBe("1 + [単価]");
    expect(pick("[単 + 1", 2)?.text).toBe("[単価] + 1");
  });

  it("選んでいる範囲は置き換える", () => {
    expect(pick("[数量] * 2", 7, 8)?.text).toBe("[数量] * [単価]");
  });

  it("入れた直後に続けて押すと、いま入れた列名と置き換える", () => {
    const first = pick("[数量] * ")!;
    const at = columnPickRange(first.text, first.caret, first.caret, first.pick)!;
    expect(applyColumnPick(first.text, at, "a]b").text).toBe("[数量] * [a]]b]");
    // 何か打ったあとは置き換えない
    const typed = first.text + " ";
    expect(columnPickRange(typed, typed.length, typed.length, first.pick)).toBeNull();
  });
});

describe("定数の候補", () => {
  const CONSTANTS = [
    { name: "税率", display: "0.1" },
    { name: "送料", display: "¥500" },
    { name: "a}b", display: "" },
  ];
  const sug = (text: string, caret = text.length) => formulaSuggestions(text, caret, COLUMNS, CONSTANTS);

  it("{ の後ろで定数名を出し、打った文字で絞る", () => {
    expect(sug("[単価] * {")?.items.map((i) => i.label)).toEqual(["{税率}", "{送料}", "{a}}b}"]);
    const r = sug("[単価] * {税")!;
    expect(r.items.map((i) => `${i.label} ${i.detail}`)).toEqual(["{税率} 定数　0.1"]);
    expect(applySuggestion("[単価] * {税", r, r.items[0]!).text).toBe("[単価] * {税率}");
  });

  it("閉じる } がすぐ後ろにあれば一緒に置き換える。空の値は「（空）」と出す", () => {
    const r = sug("{税}", 2)!;
    expect(applySuggestion("{税}", r, r.items[0]!)).toEqual({ text: "{税率}", caret: 4 });
    expect(sug("{a")?.items[0]?.detail).toBe("定数（空）");
  });

  it("{ } なしで打っている途中でも、その文字を含む定数を列名の後ろに出す", () => {
    expect(sug("1 + 送")?.items.map((i) => i.label)).toEqual(["{送料}"]);
  });

  it("閉じた { } の後ろや、文字の中では { の候補を出さない。{ の中では表の列名を入れない", () => {
    expect(sug("{税率} * [")?.items.map((i) => i.kind)).toEqual(["column", "column", "column", "column", "column"]);
    expect(sug('"{')).toBeNull();
    expect(columnPickRange("{税", 2, 2, null)).toBeNull();
  });
});

describe("引数の説明", () => {
  const hint = (textWithCaret: string) => {
    const caret = textWithCaret.indexOf("|");
    const h = argumentHint(textWithCaret.replace("|", ""), caret);
    return h && h.parts.map((p) => (p.active ? `<${p.text}>` : p.text)).join("");
  };

  it("括弧の中なら、今打っている引数に印を付ける", () => {
    expect(hint("ROUND(|")).toBe("ROUND(<数>, 小数の桁数)");
    expect(hint("ROUND([単価] * 1.1, |")).toBe("ROUND(数, <小数の桁数>)");
    expect(hint("round([単価], 2|")).toBe("ROUND(数, <小数の桁数>)");
    expect(hint('SUM([金額], |')).toBe("SUM(値, <[条件]>)");
    expect(hint("TODAY(|")).toBe("TODAY()");
  });

  it("入れ子ならいちばん内側。閉じたら外側に戻る", () => {
    expect(hint("IF([数量] > 0, ROUND(|")).toBe("ROUND(<数>, 小数の桁数)");
    expect(hint("IF([数量] > 0, ROUND([単価], 0), |")).toBe("IF(条件, 当てはまるとき, <当てはまらないとき>)");
  });

  it("文字・列名・定数名の中の記号は数えない", () => {
    expect(hint('REPLACE([a,b], "x,(y", |')).toBe("REPLACE(テキスト, 探す文字, <置き換える文字>)");
    expect(hint("ROUND({税,率}, |")).toBe("ROUND(数, <小数の桁数>)");
  });

  it("数の決まっていない引数は、最後の … に印を付ける", () => {
    expect(hint("MIN(1, 2, 3, |")).toBe("MIN(値1, 値2, <…>)");
  });

  it("関数の外・知らない関数・ただの括弧では出さない", () => {
    expect(hint("[単価] * |")).toBeNull();
    expect(hint("FOO(|")).toBeNull();
    expect(hint("([単価] + |")).toBeNull();
    expect(hint("ROUND(1, 2)|")).toBeNull();
  });
});

describe("テーブルの候補（LOOKUP・EXISTS）", () => {
  const tables = [
    { name: "商品", columns: ["コード", "単価"] },
    { name: "売上 2026", columns: ["金額"] },
  ];

  it("言葉を打つと、その文字を含むテーブルを出し、選ぶと テーブル名[ まで入れる（空白があれば ' で囲む）", () => {
    const at = formulaSuggestions("LOOKUP([コード], 商", 15, ["コード"], [], tables)!;
    const item = at.items.find((i) => i.kind === "table")!;
    expect(item).toMatchObject({ label: "商品[", text: "商品[" });
    expect(applySuggestion("LOOKUP([コード], 商", at, item)).toEqual({ text: "LOOKUP([コード], 商品[", caret: 17 });
    const sales = formulaSuggestions("売上", 2, [], [], tables)!.items.find((i) => i.kind === "table")!;
    expect(sales.text).toBe("'売上 2026'[");
  });

  it("テーブル名のすぐあとの [ では、そのテーブルの列名を出す", () => {
    expect(formulaSuggestions("商品[", 3, ["数量"], [], tables)!.items.map((i) => i.label)).toEqual(["[コード]", "[単価]"]);
    expect(formulaSuggestions("'売上 2026'[", 10, ["数量"], [], tables)!.items.map((i) => i.label)).toEqual(["[金額]"]);
    // テーブル名がなければ、このテーブルの列名
    expect(formulaSuggestions("1 + [", 5, ["数量"], [], tables)!.items.map((i) => i.label)).toEqual(["[数量]"]);
  });
});
