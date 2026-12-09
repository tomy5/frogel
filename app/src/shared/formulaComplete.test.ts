import { describe, expect, it } from "vitest";
import { applySuggestion, FORMULA_FUNCTIONS, formulaSuggestions } from "./formulaComplete";

const COLUMNS = ["商品", "単価", "数量", "売上単価", "Status"];
const at = (text: string, columns = COLUMNS) => formulaSuggestions(text, text.length, columns);
const labels = (text: string, columns = COLUMNS) => at(text, columns)?.items.map((i) => i.label) ?? null;

describe("数式の入力の候補", () => {
  it("関数の一覧は、数式の書き方のヘルプと同じ（名前の順）", () => {
    const names = FORMULA_FUNCTIONS.map((f) => f.name);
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
    expect(s.items.filter((i) => i.kind === "function").map((i) => i.label)).toEqual(FORMULA_FUNCTIONS.map((f) => f.name).filter((n) => n.startsWith("I")).slice(0, 8));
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
