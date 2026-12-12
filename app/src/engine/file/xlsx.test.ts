import { describe, expect, it } from "vitest";
import { defaultContext } from "../types/values";
import { Workbook } from "../workbook";
import { INTERNATIONAL_FONT, RECOMMENDED_FONT, XlsxError, columnLetters, excelSerial, numberFormatCode, sheetNameFor, tableNameFor, themeXml, writeXlsx, xmlAttr, xmlText } from "./xlsx";
import { XmlScanner } from "./xml";
import { ZipReader } from "./zip";
import type { TextColumn } from "../store/column";
import { DEFAULT_FORMAT, type ColumnMeta } from "../../shared/schema";

/** 入力と同じ道で値を入れた表を作る。1行目は列名 */
function addTable(wb: Workbook, name: string, rows: string[][]): string {
  const tableId = wb.createTable();
  wb.renameTable(tableId, name);
  wb.pasteCells(tableId, 0, 0, rows.slice(1));
  rows[0]!.forEach((col, c) => wb.updateColumn(tableId, wb.table(tableId).columns[c]!.meta.id, { name: col }));
  return tableId;
}

async function unzip(blob: Blob): Promise<(name: string) => Promise<string>> {
  const reader = await ZipReader.open(blob);
  return async (name) => new TextDecoder().decode(await reader.read(name));
}

const meta = (m: Partial<ColumnMeta> & Pick<ColumnMeta, "type">): ColumnMeta => ({
  id: "c1",
  name: "列",
  format: { ...DEFAULT_FORMAT },
  options: [],
  width: 120,
  ...m,
});

describe("Excel の名前", () => {
  it("テーブル名：使えない文字は _ に、先頭が文字でなければ _ を付ける。セル番地に見える名前も _ を付ける", () => {
    const used = new Set<string>();
    expect(tableNameFor("売上", used)).toBe("売上");
    expect(tableNameFor("sales-small", used)).toBe("sales_small");
    expect(tableNameFor("12月の売上", used)).toBe("_12月の売上");
    expect(tableNameFor("顧客 一覧（2026）", used)).toBe("顧客_一覧_2026_");
    expect(tableNameFor("A1", used)).toBe("_A1");
    expect(tableNameFor("R1C1", used)).toBe("_R1C1");
    expect(tableNameFor("c", used)).toBe("_c");
    expect(tableNameFor("Table.v2", used)).toBe("Table.v2");
    // 大文字・小文字を区別せずに重なりを避ける
    expect(tableNameFor("SALES_SMALL", used)).toBe("SALES_SMALL_2");
  });

  it("シート名：31文字まで、: \\ / ? * [ ] は使えない、重なれば番号を付ける", () => {
    const used = new Set<string>();
    expect(sheetNameFor("sales-small", used)).toBe("sales-small");
    expect(sheetNameFor("12月の売上", used)).toBe("12月の売上");
    expect(sheetNameFor("a/b:c[1]", used)).toBe("a_b_c_1_");
    expect(sheetNameFor("'引用'", used)).toBe("_引用_");
    expect(sheetNameFor("history", used)).toBe("history_");
    expect(sheetNameFor("あ".repeat(40), used)).toBe("あ".repeat(31));
    expect(sheetNameFor("あ".repeat(35), used)).toBe(`${"あ".repeat(29)}_2`);
    expect(sheetNameFor("SALES-SMALL", used)).toBe("SALES-SMALL_2");
    // XML に書けない文字は _ に。ふつうの絵文字はそのまま
    expect(sheetNameFor("表\ufffe\uffff\ud83d😀", used)).toBe("表___😀");
  });

  it("列の記号", () => {
    expect([0, 25, 26, 27, 701, 702, 16383].map(columnLetters)).toEqual(["A", "Z", "AA", "AB", "ZZ", "AAA", "XFD"]);
  });
});

describe("XML の文字", () => {
  it("& < > と制御文字を書ける形にし、元からある _xHHHH_ はそのまま読まれるようにする", () => {
    expect(xmlText("a&b<c>d")).toBe("a&amp;b&lt;c&gt;d");
    expect(xmlText("1行目\n2行目")).toBe("1行目\n2行目");
    expect(xmlText("ベル\u0007")).toBe("ベル_x0007_");
    expect(xmlText("_x0041_")).toBe("_x005F_x0041_");
    expect(xmlAttr('"引用"\n')).toBe("&quot;引用&quot;_x000A_");
  });

  it("U+FFFE・U+FFFF と、対になっていないサロゲートも _xHHHH_ にし、ふつうの絵文字はそのまま書く", () => {
    for (const write of [xmlText, xmlAttr]) {
      expect(write("a\ufffeb\uffff")).toBe("a_xFFFE_b_xFFFF_");
      expect(write("a\ud83d")).toBe("a_xD83D_");
      expect(write("\ude00b")).toBe("_xDE00_b");
      expect(write("\ud83d😀\ude00")).toBe("_xD83D_😀_xDE00_");
      expect(write("_x0041\ufffe")).toBe("_x005F_x0041_xFFFE_");
      expect(write("😀𠮷")).toBe("😀𠮷");
    }
  });
});

describe("表示形式とシリアル値", () => {
  it("型と書式から Excel の表示形式を作る", () => {
    expect(numberFormatCode(meta({ type: "number" }), 2)).toBe("0.00");
    expect(numberFormatCode(meta({ type: "number", format: { ...DEFAULT_FORMAT, thousands: true } }), 2)).toBe("#,##0.00");
    expect(numberFormatCode(meta({ type: "number", format: { ...DEFAULT_FORMAT, decimals: 0, thousands: false } }), 3)).toBe("0");
    expect(numberFormatCode(meta({ type: "currency" }), undefined)).toBe('"¥"#,##0;-"¥"#,##0');
    expect(numberFormatCode(meta({ type: "currency", format: { ...DEFAULT_FORMAT, currency: "USD" } }), undefined)).toBe('"$"#,##0.00;-"$"#,##0.00');
    expect(numberFormatCode(meta({ type: "date" }), undefined)).toBe("yyyy-mm-dd");
    expect(numberFormatCode(meta({ type: "date", format: { ...DEFAULT_FORMAT, datePattern: "yy-MM" } }), undefined)).toBe("yy-mm");
    expect(numberFormatCode(meta({ type: "datetime", format: { ...DEFAULT_FORMAT, datetimePattern: "HH:mm:ss" } }), undefined)).toBe("hh:mm:ss");
    expect(numberFormatCode(meta({ type: "datetime" }), undefined)).toBe("yyyy-mm-dd hh:mm");
    // 指数の形は 0.00E+00（列で決めたときも、書式で選んだときも）
    expect(numberFormatCode(meta({ type: "number" }), 3, true)).toBe("0.000E+00");
    expect(numberFormatCode(meta({ type: "number", format: { ...DEFAULT_FORMAT, exponent: true, decimals: 2, thousands: true } }), undefined)).toBe("0.00E+00");
    expect(numberFormatCode(meta({ type: "number", format: { ...DEFAULT_FORMAT, percent: true, exponent: true } }), 1)).toBe("0.0%");
    // ミリ秒は Excel では ss.000
    expect(numberFormatCode(meta({ type: "datetime", format: { ...DEFAULT_FORMAT, datetimePattern: "yyyy-MM-dd HH:mm:ss.SSS" } }), undefined)).toBe("yyyy-mm-dd hh:mm:ss.000");
    expect(numberFormatCode(meta({ type: "datetime", format: { ...DEFAULT_FORMAT, datetimePattern: "HH:mm:ss.SSS" } }), undefined)).toBe("hh:mm:ss.000");
    expect(numberFormatCode(meta({ type: "text" }), undefined)).toBeNull();
  });

  it("1970-01-01 からの日数を Excel のシリアル値にする（1900 年の閏年の扱いも Excel に合わせる）", () => {
    expect(excelSerial(0)).toBe(25569); // 1970-01-01
    expect(excelSerial(20_427)).toBe(45996); // 2025-12-05（Excel で 45996）
    expect(excelSerial(-25_508)).toBe(61); // 1900-03-01
    expect(excelSerial(-25_509)).toBe(59); // 1900-02-28
    expect(excelSerial(-25_567)).toBe(1); // 1900-01-01
    expect(excelSerial(-25_568)).toBeNull(); // 1899-12-31
  });
});

describe("Excel 形式の書き出し", () => {
  it("テーブルごとにシートを作り、Excel のテーブル・表示形式・固定・入力規則を付ける", async () => {
    const wb = new Workbook(defaultContext);
    const salesId = addTable(wb, "sales-small", [
      ["店舗", "数量", "日付", "済み", "金額", "受付"],
      ["東京", "1,200", "2026/12/1", "TRUE", "¥1,500", "2026/12/5 9:05"],
      ["大阪", "", "2026/12/02", "FALSE", "-¥600", ""],
      ["東京", "3.5", "", "", "", "2026/12/6 18:30:15"],
    ]);
    const sales = wb.table(salesId);
    wb.changeType(salesId, sales.columns[0]!.meta.id, "choice");
    wb.setFrozen(salesId, 1);
    addTable(wb, "12月の売上", [["メモ"], ["a & b"]]);
    wb.tables.splice(0, wb.tables.length - 2); // 最初からある空の表は外す

    const { file, renamed } = await writeXlsx(wb.tables);
    expect(file.type).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(renamed).toEqual([
      { kind: "table", from: "sales-small", to: "sales_small" },
      { kind: "table", from: "12月の売上", to: "_12月の売上" },
    ]);
    const read = await unzip(file);

    const workbook = await read("xl/workbook.xml");
    expect(workbook).toContain('<sheet name="sales-small" sheetId="1" r:id="rId1"/><sheet name="12月の売上" sheetId="2" r:id="rId2"/>');

    const table = await read("xl/tables/table1.xml");
    expect(table).toContain('name="sales_small" displayName="sales_small" ref="A1:F4"');
    expect(table).toContain('<tableColumn id="1" name="店舗"/><tableColumn id="2" name="数量"/>');
    expect(table).toContain("TableStyleMedium2");
    // 縞模様は Frogel の設定に合わせる（どちらもオフ）
    expect(table).toContain('showRowStripes="0" showColumnStripes="0"');

    const sheet = await read("xl/worksheets/sheet1.xml");
    const strings = await read("xl/sharedStrings.xml");
    const sst = [...strings.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((m) => m[1]);
    // 見出しは文字、値は型のまま
    expect(sst.slice(0, 6)).toEqual(["店舗", "数量", "日付", "済み", "金額", "受付"]);
    const tokyo = sst.indexOf("東京");
    const osaka = sst.indexOf("大阪");
    // 2行目：数は数、日付・日時はシリアル値（2026-12-01、2026-12-05 09:05）、真偽値は TRUE / FALSE。
    // セルの番地は、すぐ右のセルなら省く
    expect(sheet).toContain(
      `<row r="2"><c t="s"><v>${tokyo}</v></c><c s="1"><v>1200</v></c><c s="2"><v>46357</v></c><c t="b"><v>1</v></c><c s="3"><v>1500</v></c><c s="4"><v>46361.37847222222</v></c></row>`,
    );
    // 空値のセルは書かず、そのあとのセルには番地を書く
    expect(sheet).toContain(`<row r="3"><c t="s"><v>${osaka}</v></c><c r="C3" s="2"><v>46358</v></c><c t="b"><v>0</v></c><c s="3"><v>-600</v></c></row>`);
    // 見出しの行と、固定した1列を固定する
    expect(sheet).toContain('<pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/>');
    // 選択肢の列には入力規則を付ける
    expect(sheet).toContain('sqref="A2:A4"><formula1>"東京,大阪"</formula1>');
    expect(sheet).toContain('<tableParts count="1"><tablePart r:id="rId1"/></tableParts>');

    const styles = await read("xl/styles.xml");
    expect(styles).toContain('formatCode="0.0"'); // 数量（小数の桁数は自動：いちばん長い 1 桁）
    expect(styles).toContain('formatCode="&quot;¥&quot;#,##0;-&quot;¥&quot;#,##0"');
    expect(styles).toContain('formatCode="yyyy-mm-dd"');

    expect(await read("xl/worksheets/sheet2.xml")).toContain('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>');
    expect(strings).toContain("<t>a &amp; b</t>");
    expect(await read("[Content_Types].xml")).toContain('PartName="/xl/tables/table2.xml"');
  });

  it("ほかの行と同じ値の少ないテキストの列は、共有の文字にせずセルに直接書く", async () => {
    const wb = new Workbook(defaultContext);
    const rows = Array.from({ length: 10_000 }, (_, i) => [`値${i}`]);
    rows[1] = [" 前後に空白 "];
    rows[2] = ["1行目\n2行目"];
    rows[3] = ["a & <b>"];
    const id = addTable(wb, "メモ", [["本文"], ...rows]);
    const t = wb.table(id);
    expect((t.columns[0]!.data as TextColumn).encoding).toBe("plain");
    wb.tables.splice(0, wb.tables.length - 1);
    const read = await unzip((await writeXlsx(wb.tables)).file);
    const sheet = await read("xl/worksheets/sheet1.xml");
    expect(sheet).toContain('<row r="2"><c t="inlineStr"><is><t>値0</t></is></c></row>');
    expect(sheet).toContain('<row r="3"><c t="inlineStr"><is><t xml:space="preserve"> 前後に空白 </t></is></c></row>');
    expect(sheet).toContain('<row r="4"><c t="inlineStr"><is><t xml:space="preserve">1行目\n2行目</t></is></c></row>');
    expect(sheet).toContain("<t>a &amp; &lt;b&gt;</t>");
    // 共有の文字は見出しだけ
    expect(await read("xl/sharedStrings.xml")).toContain('count="1" uniqueCount="1"');
  });

  it("Excel のテーブルの縞模様（行・列）を、Frogel の縞模様の設定に合わせる", async () => {
    const wb = new Workbook(defaultContext);
    const id = addTable(wb, "縞", [["名前"], ["x"]]);
    wb.setStripes(id, { rows: true, columns: true });
    wb.tables.splice(0, wb.tables.length - 1);
    const read = await unzip((await writeXlsx(wb.tables)).file);
    expect(await read("xl/tables/table1.xml")).toContain('showRowStripes="1" showColumnStripes="1"');
  });

  it("行のない表も、見出しと空の1行のテーブルにする", async () => {
    const wb = new Workbook(defaultContext);
    const id = addTable(wb, "空", [["名前"], ["x"]]);
    wb.deleteRows(id, 0, 1);
    wb.tables.splice(0, wb.tables.length - 1);
    const read = await unzip((await writeXlsx(wb.tables)).file);
    expect(await read("xl/tables/table1.xml")).toContain('ref="A1:A2"');
  });

  it("入力規則に直接書けない選択肢は、隠したシートの一覧を指す", async () => {
    const wb = new Workbook(defaultContext);
    const id = addTable(wb, "顧客", [["区分"], ["A,B"], ["C"]]);
    wb.changeType(id, wb.table(id).columns[0]!.meta.id, "choice");
    wb.tables.splice(0, wb.tables.length - 1);
    const read = await unzip((await writeXlsx(wb.tables)).file);
    expect(await read("xl/workbook.xml")).toContain('<sheet name="選択肢の一覧" sheetId="2" state="hidden" r:id="rId2"/>');
    expect(await read("xl/worksheets/sheet1.xml")).toContain("<formula1>'選択肢の一覧'!$A$1:$A$2</formula1>");
    expect(await read("xl/worksheets/sheet2.xml")).toContain('<c r="A1" t="s">');
  });

  it("列名が大文字・小文字だけ違うときは、Excel の見出しを変えて重ならないようにする", async () => {
    const wb = new Workbook(defaultContext);
    addTable(wb, "t", [["id", "ID"], ["1", "2"]]);
    wb.tables.splice(0, wb.tables.length - 1);
    const read = await unzip((await writeXlsx(wb.tables)).file);
    expect(await read("xl/tables/table1.xml")).toContain('<tableColumn id="1" name="id"/><tableColumn id="2" name="ID_2"/>');
  });

  it("Excel に入らない値は、理由と代わりの方法を示して止める", async () => {
    const wb = new Workbook(defaultContext);
    const id = addTable(wb, "長文", [["本文"], ["短い"]]);
    wb.setCell(id, 1, wb.table(id).columns[0]!.meta.id, "あ".repeat(32_768));
    wb.tables.splice(0, wb.tables.length - 1);
    const error = await writeXlsx(wb.tables).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(XlsxError);
    expect((error as Error).message).toBe(
      "テーブル「長文」の列「本文」の2行目の値が 32,767 文字を超えているため、Excel 形式にできません。値を短くするか、CSV 形式か Frogel 形式（.frogel）で保存してください",
    );
  });

  it("Excel に入らない値がいくつもあれば、件数と場所（10か所まで）を書いて止める。切り詰めては書かない", async () => {
    const wb = new Workbook(defaultContext);
    const id = addTable(wb, "長文", [["本文", "メモ"], ["短い", "短い"]]);
    const [body, memo] = wb.table(id).columns.map((c) => c.meta.id);
    const long = "あ".repeat(32_768);
    for (let r = 1; r <= 12; r++) wb.setCell(id, r, body!, long);
    wb.setCell(id, 0, memo!, long);
    wb.tables.splice(0, wb.tables.length - 1);
    const error = await writeXlsx(wb.tables).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(XlsxError);
    expect((error as Error).message).toBe(
      "32,767 文字を超える値が 13 セルあるため、Excel 形式にできません（テーブル「長文」の列「本文」の2行目・3行目・4行目・5行目・6行目・7行目・8行目・9行目・10行目・11行目、ほか 3 セル）。値を短くするか、CSV 形式か Frogel 形式（.frogel）で保存してください",
    );
    // 10か所に収まれば、同じテーブルの2つ目の列からはテーブル名を書かない
    for (let r = 3; r <= 12; r++) wb.setCell(id, r, body!, "短い");
    const fewer = await writeXlsx(wb.tables).catch((e: unknown) => e);
    expect((fewer as Error).message).toBe(
      "32,767 文字を超える値が 3 セルあるため、Excel 形式にできません（テーブル「長文」の列「本文」の2行目・3行目、列「メモ」の1行目）。値を短くするか、CSV 形式か Frogel 形式（.frogel）で保存してください",
    );
  });

  it("32,767 文字ちょうどの値は書ける", async () => {
    const wb = new Workbook(defaultContext);
    const id = addTable(wb, "長文", [["本文"], ["短い"]]);
    wb.setCell(id, 0, wb.table(id).columns[0]!.meta.id, "あ".repeat(32_767));
    wb.tables.splice(0, wb.tables.length - 1);
    await expect(writeXlsx(wb.tables)).resolves.toBeDefined();
  });

  it("書き出した行の数を、進み具合として知らせる", async () => {
    const wb = new Workbook(defaultContext);
    addTable(wb, "t", [["n"], ["1"], ["2"]]);
    wb.tables.splice(0, wb.tables.length - 1);
    const seen: [number, number][] = [];
    await writeXlsx(wb.tables, { onProgress: (d, t) => seen.push([d, t]) });
    expect(seen.at(-1)).toEqual([2, 2]);
  });
});

/** XML の要素が正しく入れ子になっているか（開いた要素を同じ名前で閉じているか。<a/> も開いて閉じたと数える）を確かめ、要素の名前の並びを返す */
function wellFormed(xml: string): string[] {
  const stack: string[] = [];
  const names: string[] = [];
  const scanner = new XmlScanner({
    open(name) {
      names.push(name);
      stack.push(name);
    },
    close(name) {
      expect(stack.pop()).toBe(name);
    },
    text() {},
  });
  scanner.push(xml.replace(/^<\?xml[^>]*\?>/, ""));
  scanner.end();
  expect(stack).toEqual([]);
  return names;
}

describe("本文のフォントはテーマから", () => {
  it("テーマの本文のフォントと見出しのフォントを BIZ UDゴシック（日本語の文字も）にし、標準スタイルはテーマの本文のフォントを使う", async () => {
    const wb = new Workbook(defaultContext);
    addTable(wb, "売上", [["支店"], ["東京"]]);
    const read = await unzip((await writeXlsx(wb.tables, { font: RECOMMENDED_FONT })).file);
    const theme = await read("xl/theme/theme1.xml");
    wellFormed(theme);
    const fonts = '<a:latin typeface="BIZ UDゴシック"/><a:ea typeface=""/><a:cs typeface=""/><a:font script="Jpan" typeface="BIZ UDゴシック"/>';
    expect(theme).toContain(`<a:majorFont>${fonts}</a:majorFont><a:minorFont>${fonts}</a:minorFont>`);
    // Excel がテーマとして受け付けるよう、色と書式の決まりも一式書く
    expect(theme).toContain("<a:clrScheme");
    expect(theme).toContain("<a:fmtScheme");
    const styles = await read("xl/styles.xml");
    expect(styles).toContain('<fonts count="1"><font><sz val="11"/><name val="BIZ UDゴシック"/><family val="3"/><charset val="128"/><scheme val="minor"/></font></fonts>');
    // 値は上下の中央にそろえる（標準スタイルにも、列ごとの書式にも）
    wellFormed(styles);
    expect(styles).toContain('<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" applyAlignment="1"><alignment vertical="center"/></xf></cellStyleXfs>');
    expect(styles.match(/<xf [^>]*xfId="0"[^>]*>/g)!.every((xf) => xf.includes('applyAlignment="1"'))).toBe(true);
    expect(styles.split('<alignment vertical="center"/>').length - 1).toBe(styles.match(/<xf /g)!.length);
    expect(await read("xl/_rels/workbook.xml.rels")).toContain('/theme" Target="theme/theme1.xml"/>');
    expect(await read("[Content_Types].xml")).toContain('<Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>');
  });

  it("日本語以外の画面のフォント（Noto Sans Mono）では、日本語の文字のフォントは指定しない", () => {
    const theme = themeXml(INTERNATIONAL_FONT);
    wellFormed(theme);
    expect(theme).toContain('<a:minorFont><a:latin typeface="Noto Sans Mono"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>');
    expect(theme).not.toContain("Jpan");
  });
});
