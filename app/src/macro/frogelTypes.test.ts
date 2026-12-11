import { describe, expect, it } from "vitest";
import { Workbook } from "../engine/workbook";
import { API_MARK, apiVersionOf, bookDts, frogelDts, MACRO_API_VERSION } from "./frogelTypes";

const ctx = () => ({ currentYear: 2026 });

describe("型定義", () => {
  it("ブックの表と列を、値の型にする（選択肢は名前の和、計算列は Computed）", () => {
    const wb = new Workbook(ctx);
    const id = wb.addTableWithColumns("売上", [
      { name: "顧客", type: "text" },
      { name: "金額", type: "currency" },
      { name: "状態", type: "choice", choices: ["未入金", "入金\"済み"] },
      { name: "区分", type: "choice" },
      { name: "期日", type: "date" },
      { name: "登録", type: "datetime" },
      { name: "確認", type: "boolean" },
      { name: "税込", type: "number" },
    ]);
    wb.setFormula(id, wb.table(id).columns[7]!.meta.id, "[金額] * 1.1");
    expect(bookDts(wb)).toBe(
      `${API_MARK} ${MACRO_API_VERSION}\n` +
        "// ブックの表と列の型です。表や列を変えたら npm run macro -- types で作り直してください。書き換えないでください。\n\n" +
        'declare module "frogel" {\n' +
        "  interface Tables {\n" +
        '    "売上": {\n' +
        '      "顧客": string;\n' +
        '      "金額": number;\n' +
        '      "状態": "未入金" | "入金\\"済み";\n' +
        '      "区分": string;\n' +
        '      "期日": DateText;\n' +
        '      "登録": DatetimeText;\n' +
        '      "確認": boolean;\n' +
        '      "税込": Computed<number>;\n' +
        "    };\n" +
        "  }\n" +
        "}\n",
    );
  });

  it("1行目に API の番号を書き、読み取れる", () => {
    expect(apiVersionOf(frogelDts())).toBe(MACRO_API_VERSION);
    expect(apiVersionOf("// 何か\n")).toBeNull();
    expect(apiVersionOf(`${API_MARK} x\n`)).toBeNull();
  });

  it("説明の文の中の */ で、説明が途中で閉じない", () => {
    const dts = frogelDts();
    for (const line of dts.split("\n").filter((l) => l.trimStart().startsWith("/**"))) {
      expect(line.indexOf("*/")).toBe(line.length - 2);
    }
  });
});
