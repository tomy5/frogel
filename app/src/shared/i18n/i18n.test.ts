import { afterEach, describe, expect, it } from "vitest";
import { copiedTableName, defaultColumnName, defaultConstantName, defaultTableName, detectLocale, isDefaultColumnName, isDefaultTableName, locale, msg, setLocale } from ".";
import { Workbook } from "../../engine/workbook";
import { ja } from "./ja";

/** 表のキーを、入れ子もたどって並べる（関数は引数の数も） */
function shape(value: unknown, path = ""): string[] {
  if (typeof value === "string") return [path];
  if (typeof value === "function") return [`${path}(${value.length})`];
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => shape(v, path ? `${path}.${k}` : k));
}

afterEach(() => setLocale("ja"));

describe("画面の言葉", () => {
  it("どの言語の表も、日本語の表と同じキーを持つ（型でも確かめているが、関数の引数の数も見る）", async () => {
    for (const id of ["en", "zh", "fr"] as const) {
      const table = (await import(`./${id}.ts`)) as { default: unknown };
      expect(shape(table.default), id).toEqual(shape(ja));
    }
  });

  it("空の文言がない（数式の書き方の例の行で、わざと空にした値は除く）", async () => {
    for (const id of ["ja", "en", "zh", "fr"] as const) {
      await setLocale(id);
      const empty = shape(msg).filter((key) => !key.endsWith(")") && key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], msg) === "");
      expect(empty.filter((key) => !/^guide\.sample\.\d+\.value$/.test(key)), id).toEqual([]);
    }
  });

  it("言語を変えると msg と locale が入れ替わる", async () => {
    expect(msg.ribbon.tabs.home).toBe("ホーム");
    await setLocale("fr");
    expect(locale).toBe("fr");
    expect(msg.ribbon.tabs.home).toBe("Accueil");
    await setLocale("ja");
    expect(msg.ribbon.tabs.home).toBe("ホーム");
  });

  it("ブラウザの言語から、訳がそろった言語を選ぶ。合わなければ英語（英語がまだなら日本語）", () => {
    const all = ["ja", "en", "zh", "fr"] as const;
    expect(detectLocale(["fr-CA", "en-US"], all)).toBe("fr");
    expect(detectLocale(["zh-TW"], all)).toBe("zh");
    expect(detectLocale(["de-DE", "ja-JP"], all)).toBe("ja");
    expect(detectLocale(["de-DE"], all)).toBe("en");
    expect(detectLocale(["de-DE"], ["ja"])).toBe("ja");
    expect(detectLocale(["en-US"], ["ja"])).toBe("ja");
  });

});

describe("言語と Excel 形式のフォント", () => {
  it("日本語の画面では BIZ UDゴシック、ほかの言語では Noto Sans Mono で書き出す", async () => {
    const { recommendedFont } = await import("../../engine/file/xlsx");
    expect(recommendedFont().name).toBe("BIZ UDゴシック");
    await setLocale("en");
    expect(recommendedFont()).toMatchObject({ name: "Noto Sans Mono", charset: 0 });
  });
});

describe("新しく作るテーブル・列・定数の名前", () => {
  it("今の言語の名前で作り、作ったときの名前のままかは、どの言語の名前でも見分ける", async () => {
    expect([defaultTableName(3), defaultColumnName(2), defaultConstantName(1), copiedTableName("テーブル2")]).toEqual(["テーブル3", "列2", "定数1", "テーブル2のコピー"]);
    await setLocale("en");
    expect([defaultTableName(3), defaultColumnName(2), defaultConstantName(1), copiedTableName("Table2")]).toEqual(["Table3", "Column2", "Constant1", "Table2 copy"]);
    await setLocale("ja");
    for (const name of ["テーブル1", "テーブル2のコピー (2)", "Table1", "Table1 copy", "表1 副本", "Tableau1 copie (3)"]) expect(isDefaultTableName(name), name).toBe(true);
    for (const name of ["売上", "テーブル", "Table1x", "テーブル1 copy2"]) expect(isDefaultTableName(name), name).toBe(false);
    for (const name of ["列1", "Column12", "Colonne3"]) expect(isDefaultColumnName(name), name).toBe(true);
    for (const name of ["列", "金額", "Column"]) expect(isDefaultColumnName(name), name).toBe(false);
  });
});

describe("計算エンジンの言葉", () => {
  it("誤りと元に戻す操作の名前は、読むたびに今の言語の表から引く", async () => {
    const wb = new Workbook(() => ({ currentYear: 2026 }));
    const tableId = wb.createTable();
    await setLocale("en");
    expect(() => wb.renameTable(tableId, " ")).toThrow("Enter a table name");
    wb.addRows(tableId, 0, 2);
    expect(wb.history.undoLabel).toBe("Add 2 Rows");
  });
});

describe("新しく作る列の幅", () => {
  it("名前が見出しに収まる幅にする。日本語の「列1」は今までどおり 120px", async () => {
    const wb = new Workbook(() => ({ currentYear: 2026 }));
    const width = (tableId: string) => wb.table(tableId).columns.map((c) => c.meta.width);
    expect(width(wb.createTable())).toEqual([120]);
    for (const [id, name] of [["en", "Column1"], ["fr", "Colonne1"], ["zh", "列1"]] as const) {
      await setLocale(id);
      const tableId = wb.createTable();
      const column = wb.table(tableId).columns[0]!.meta;
      expect(column.name).toBe(name);
      // 見出し：左の余白と型のアイコン 34px ＋ 列名 ＋ 右の余白と線 5px（並べ替えのボタンは列番号の帯にあるので足さない）
      if (id === "zh") expect(column.width).toBe(120);
      else expect(column.width).toBeGreaterThanOrEqual(34 + name.length * 8 + 5);
    }
  });
});
