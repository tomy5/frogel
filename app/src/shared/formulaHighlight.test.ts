import { describe, expect, it } from "vitest";
import { highlightFormula, splitWhitespace } from "./formulaHighlight";

const kinds = (text: string) => highlightFormula(text).map((p) => `${p.kind}:${p.text}`);

describe("数式の色分け", () => {
  it("列名・関数名・文字・数を分け、つなげると元の文字に戻る", () => {
    const text = '=IF([金額] >= 100000, "大口", ROUND([単価] * 1.5E3, 0))';
    expect(kinds(text)).toEqual([
      "plain:=",
      "function:IF",
      "plain:(",
      "column:[金額]",
      "plain: >= ",
      "number:100000",
      "plain:, ",
      'string:"大口"',
      "plain:, ",
      "function:ROUND",
      "plain:(",
      "column:[単価]",
      "plain: * ",
      "number:1.5E3",
      "plain:, ",
      "number:0",
      "plain:))",
    ]);
    expect(highlightFormula(text).map((p) => p.text).join("")).toBe(text);
  });

  it("] や \" の書き方（]]・\"\"）は1つの列名・文字のまま", () => {
    expect(kinds('[a]]b] & "say ""hi"""')).toEqual(["column:[a]]b]", "plain: & ", 'string:"say ""hi"""']);
  });

  it("書きかけ（閉じていない [ や \"）は最後まで同じ種類", () => {
    expect(kinds("[単価] * [数")).toEqual(["column:[単価]", "plain: * ", "column:[数"]);
    expect(kinds('IF([a] = "大')).toEqual(["function:IF", "plain:(", "column:[a]", "plain: = ", 'string:"大']);
  });

  it("( が続かない英字は関数にしない。TRUE・FALSE は値。全角でも分ける", () => {
    expect(kinds("[a] > 0 AND NOT [b]")).toEqual(["column:[a]", "plain: > ", "number:0", "plain: AND NOT ", "column:[b]"]);
    expect(kinds("ROUND ([a])")[0]).toBe("function:ROUND");
    expect(kinds("[済] = TRUE")).toEqual(["column:[済]", "plain: = ", "number:TRUE"]);
    expect(kinds("ＲＯＵＮＤ（［単価］，　１）")).toEqual(["function:ＲＯＵＮＤ", "plain:（", "column:［単価］", "plain:，　", "number:１", "plain:）"]);
  });

  it("空なら何もない", () => {
    expect(highlightFormula("")).toEqual([]);
  });
});

describe("空白を見えるようにする", () => {
  it("半角の空白・タブ・全角の空白を1文字ずつ分け、つなげると元に戻る", () => {
    const text = "IF( [a]  >\t1,　\"大 口\")";
    const parts = splitWhitespace(text);
    expect(parts.map((p) => `${p.ws ?? "-"}:${p.text}`)).toEqual([
      "-:IF(",
      "space: ",
      "-:[a]",
      "space: ",
      "space: ",
      "-:>",
      "tab:\t",
      "-:1,",
      "wide:　",
      '-:"大',
      "space: ",
      '-:口")',
    ]);
    expect(parts.map((p) => p.text).join("")).toBe(text);
    expect(splitWhitespace("")).toEqual([]);
  });
});

describe("定数の色分け", () => {
  it("{ } で囲んだ定数名（}} は名前の中の }、全角の ｛ ｝ も）を分ける。閉じていなければ最後まで", () => {
    expect(kinds("[単価] * {税率}")).toEqual(["column:[単価]", "plain: * ", "constant:{税率}"]);
    expect(kinds("{a}}b} + ｛送料｝")).toEqual(["constant:{a}}b}", "plain: + ", "constant:｛送料｝"]);
    expect(kinds("1 + {税")).toEqual(["number:1", "plain: + ", "constant:{税"]);
  });
});

describe("テーブル名を付けた列の色分け", () => {
  it("商品[単価] や '売上 2026'[金額] は、テーブル名も一緒に列名にする", () => {
    expect(highlightFormula("LOOKUP([コード], 商品[コード], '売上 2026'[金額])")).toEqual([
      { kind: "function", text: "LOOKUP" },
      { kind: "plain", text: "(" },
      { kind: "column", text: "[コード]" },
      { kind: "plain", text: ", " },
      { kind: "column", text: "商品[コード]" },
      { kind: "plain", text: ", " },
      { kind: "column", text: "'売上 2026'[金額]" },
      { kind: "plain", text: ")" },
    ]);
  });
});
