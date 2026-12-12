import { describe, expect, it } from "vitest";
import { defaultContext } from "../types/values";
import { PREVIEW_ROWS, importCsv, previewCsv } from "../io/csvLoader";
import { importNotices } from "../io/importNotices";
import type { Table } from "../store/table";
import {
  CELL_DATE,
  CELL_DATETIME,
  CELL_ERROR,
  CELL_EUR,
  CELL_JPY,
  CELL_NUMBER,
  CELL_PERCENT,
  CELL_TIME,
  CELL_USD,
  SheetGrid,
  numberKindOfCode,
  numberKindOfFormat,
  numberText,
  parseRange,
  regionToTable,
  serialToDays,
} from "./sheetGrid";
import { RECOMMENDED_FONT, writeXlsx } from "./xlsx";
import { readStyles, readXlsx } from "./xlsxReader";
import { writeZip } from "./zip";
import { XmlScanner, decodeExcelEscapes } from "./xml";

const ctx = defaultContext();

/** テーブルの型と、表示の値（列ごと） */
function shape(table: Table) {
  return {
    name: table.name,
    columns: table.columns.map((c) => `${c.meta.name}:${c.meta.type}`),
    rows: table.readRows(0, table.viewCount()),
  };
}

function tablesOf(sheets: SheetGrid[]): Table[] {
  return sheets.flatMap((grid) => grid.regions().map((region, i) => regionToTable(grid, region, { id: `t${i + 1}`, ctx }).table));
}

describe("表示形式から数の種類を決める", () => {
  it("日付・日時・時刻", () => {
    expect(numberKindOfCode("yyyy-mm-dd")).toBe(CELL_DATE);
    expect(numberKindOfCode('yyyy"年"m"月"d"日"')).toBe(CELL_DATE);
    expect(numberKindOfCode("[$-411]ggge\"年\"m\"月\"d\"日\"")).toBe(CELL_DATE);
    expect(numberKindOfCode("m/d/yy h:mm")).toBe(CELL_DATETIME);
    expect(numberKindOfCode("yyyy-mm-dd hh:mm:ss")).toBe(CELL_DATETIME);
    expect(numberKindOfCode("h:mm AM/PM")).toBe(CELL_TIME);
    expect(numberKindOfCode("[h]:mm:ss")).toBe(CELL_TIME);
    expect(numberKindOfCode("mm:ss")).toBe(CELL_TIME);
    expect(numberKindOfCode("mmm")).toBe(CELL_DATE);
  });

  it("通貨と、ふつうの数", () => {
    expect(numberKindOfCode('"¥"#,##0;-"¥"#,##0')).toBe(CELL_JPY);
    expect(numberKindOfCode("[$¥-411]#,##0")).toBe(CELL_JPY);
    expect(numberKindOfCode('#,##0"円"')).toBe(CELL_JPY);
    expect(numberKindOfCode("\\¥#,##0;\\¥\\-#,##0")).toBe(CELL_JPY);
    expect(numberKindOfCode('"$"#,##0.00')).toBe(CELL_USD);
    expect(numberKindOfCode("$#,##0.00_);($#,##0.00)")).toBe(CELL_USD);
    expect(numberKindOfCode("[$€-x-euro2] #,##0.00")).toBe(CELL_EUR);
    expect(numberKindOfCode("#,##0.00")).toBe(CELL_NUMBER);
    expect(numberKindOfCode("0.00E+00")).toBe(CELL_NUMBER);
    // % は % で見せる数値の列にする（2026-12-09）
    expect(numberKindOfCode("0%")).toBe(CELL_PERCENT);
    expect(numberKindOfCode("General")).toBe(CELL_NUMBER);
    expect(numberKindOfCode("#,##0_);[Red](#,##0)")).toBe(CELL_NUMBER);
    expect(numberKindOfCode("@")).toBe(CELL_NUMBER);
  });

  it("組み込みの番号（書式記号がファイルにないもの）", () => {
    expect(numberKindOfFormat(14, null)).toBe(CELL_DATE);
    expect(numberKindOfFormat(22, null)).toBe(CELL_DATETIME);
    expect(numberKindOfFormat(20, null)).toBe(CELL_TIME);
    expect(numberKindOfFormat(57, null)).toBe(CELL_DATE);
    expect(numberKindOfFormat(0, null)).toBe(CELL_NUMBER);
    expect(numberKindOfFormat(4, null)).toBe(CELL_NUMBER);
  });
});

describe("値を文字にする", () => {
  it("シリアル値を日付にする（1900 年基準・1904 年基準）", () => {
    // 2026-11-01 は 1900 年基準で 46327
    expect(serialToDays(46327, false)).toBe(Date.UTC(2026, 10, 1) / 86_400_000);
    expect(serialToDays(46327 - 1462, true)).toBe(Date.UTC(2026, 10, 1) / 86_400_000);
    // 1900-01-01 は 1、1900-02-28 は 59、60 は実在しない 1900-02-29
    expect(serialToDays(1, false)).toBe(Date.UTC(1900, 0, 1) / 86_400_000);
    expect(serialToDays(59, false)).toBe(Date.UTC(1900, 1, 28) / 86_400_000);
    expect(serialToDays(60, false)).toBeNull();
    expect(serialToDays(61, false)).toBe(Date.UTC(1900, 2, 1) / 86_400_000);
  });

  it("数は有効数字15桁で、指数を使わずに書く", () => {
    expect(numberText(0.1 + 0.2)).toBe("0.3");
    expect(numberText(1200.5)).toBe("1200.5");
    expect(numberText(-42)).toBe("-42");
    expect(numberText(1e-7)).toBe("0.0000001");
    expect(numberText(1e21)).toBe("1000000000000000000000");
    // 小数20桁に収まらないほど小さい数は、0 にせず指数の形で渡す
    expect(numberText(1e-21)).toBe("1e-21");
    expect(numberText(-2.5e-30)).toBe("-2.5e-30");
  });

  it("範囲の書き方", () => {
    expect(parseRange("B2:C10")).toEqual({ rowStart: 1, rowEnd: 10, colStart: 1, colEnd: 3 });
    expect(parseRange("$A$1")).toEqual({ rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 });
    expect(parseRange("AA:AB")?.colStart).toBe(26);
  });

  it("XML の読み取り：小分けに渡しても同じに読み、&amp; と _x000D_ を直す", () => {
    const events: string[] = [];
    const scanner = new XmlScanner({
      open: (name, _attrs, self) => events.push(`<${name}${self ? "/" : ""}>`),
      close: (name) => events.push(`</${name}>`),
      text: (t) => events.push(t),
    });
    const xml = '<?xml version="1.0"?><x:a k="1"><b>A&amp;B</b><c/><!-- 注 --><d><![CDATA[<生>]]></d></x:a>';
    for (const ch of xml) scanner.push(ch);
    scanner.end();
    expect(events.join("")).toBe("<a><b>A&B</b><c/></c><d><生></d></a>");
    expect(decodeExcelEscapes("行1_x000D_行2_x005F_x000D_")).toBe("行1\r行2_x000D_");
  });
});

describe("Frogel が書き出した .xlsx を読み戻す", () => {
  it("型（数値・通貨・日付・日時・真偽値・選択肢・テキスト）と値が戻る", async () => {
    const csv =
      "日付,支店,金額,単価,済,日時,メモ,コード\n" +
      "2026-11-01,東京,1200.5,¥1980,TRUE,2026-11-01 09:30:00,あ,0123\n" +
      "2026-11-02,大阪,300,¥260,FALSE,2026-11-02 18:05:10.250,,0456\n" +
      "2026-11-03,東京,0.1,¥780,TRUE,2026-11-03 00:00:00,い,0789\n" +
      "2026-11-04,大阪,-42,¥110,FALSE,2026-11-04 12:00:00,う,0001\n";
    const blob = new Blob([csv]);
    const preview = await previewCsv(blob, ctx);
    const specs = preview.columns.map((c) => ({ type: c.type, format: c.format, options: c.options }));
    const { table } = await importCsv(blob, specs, { id: "t1", name: "売上", ctx });
    const { file } = await writeXlsx([table]);
    const { sheets, hiddenSheets, font } = await readXlsx(file);
    expect(hiddenSheets).toBe(0);
    // 本文のフォントは BIZ UDゴシック
    expect(font).toEqual(RECOMMENDED_FONT);
    expect(RECOMMENDED_FONT).toMatchObject({ name: "BIZ UDゴシック", size: 11 });
    const [back] = tablesOf(sheets);
    expect(shape(back!)).toEqual(shape(table));
    // 日時はミリ秒まで戻る（表示の形では見えないので、値で比べる）
    const datetimes = (t: Table) => Array.from({ length: t.viewCount() }, (_, r) => t.columns[5]!.data.get(t.slot(r)));
    expect(datetimes(back!)).toEqual(datetimes(table));
    expect((datetimes(table)[1] as number) % 1000).toBe(250);
  });

  it("選択肢が多く、隠したシートの一覧を指す入力規則でも、選択肢として戻る", async () => {
    const labels = Array.from({ length: 16 }, (_, i) => `とても長い名前の選択肢その${i + 1}番目です`);
    const csv = `区分\n${labels.map((l) => `${l}\n${l}`).join("\n")}\n`;
    const blob = new Blob([csv]);
    const preview = await previewCsv(blob, ctx);
    const { table } = await importCsv(blob, preview.columns.map((c) => ({ type: c.type, format: c.format, options: c.options })), { id: "t1", name: "区分", ctx });
    expect(table.columns[0]!.meta.type).toBe("choice");
    const { file } = await writeXlsx([table]);
    const { sheets, hiddenSheets } = await readXlsx(file);
    expect(hiddenSheets).toBe(1);
    expect(sheets.map((s) => s.name)).toEqual(["区分"]);
    const [back] = tablesOf(sheets);
    expect(back!.columns[0]!.meta.type).toBe("choice");
    expect(back!.columns[0]!.meta.options.map((o) => o.label)).toEqual(labels);
  });
});

/** 手で組み立てた .xlsx */
async function makeXlsx(files: Record<string, string>): Promise<Blob> {
  const enc = new TextEncoder();
  return writeZip(Object.entries(files).map(([name, xml]) => ({ name, data: enc.encode(xml) })));
}

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function workbookFiles(sheets: { name: string; xml: string; hidden?: boolean; rels?: string }[], extra: Record<string, string> = {}, date1904 = false) {
  const files: Record<string, string> = {
    "_rels/.rels": `<Relationships><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml":
      `<workbook xmlns:r="${REL}"><workbookPr${date1904 ? ' date1904="1"' : ""}/><sheets>` +
      sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ""} r:id="rId${i + 1}"/>`).join("") +
      `</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels":
      `<Relationships>` +
      sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
      `<Relationship Id="rS" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/>` +
      `<Relationship Id="rT" Type="${REL}/styles" Target="/xl/styles.xml"/>` +
      `</Relationships>`,
    ...extra,
  };
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = s.xml;
    if (s.rels) files[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = s.rels;
  });
  return files;
}

const STYLES =
  `<styleSheet><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy/m/d"/><numFmt numFmtId="165" formatCode="&quot;¥&quot;#,##0"/></numFmts>` +
  `<cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="22"/></cellXfs></styleSheet>`;

describe("本文のフォント", () => {
  it("開いたファイルのフォントを渡せば、そのフォントで書く", async () => {
    const blob = new Blob(["a\n1\n"]);
    const specs = (await previewCsv(blob, ctx)).columns.map((c) => ({ type: c.type, format: c.format, options: c.options }));
    const { table } = await importCsv(blob, specs, { id: "t1", name: "T", ctx });
    const { file } = await writeXlsx([table], { font: { name: "Calibri", size: 10.5 } });
    expect((await readXlsx(file)).font).toEqual({ name: "Calibri", size: 10.5 });
  });

  it("「標準」スタイルが指すフォントを読む。なければ最初のフォント。名前か大きさがなければ null", () => {
    const fonts = `<fonts count="2"><font><sz val="9"/><name val="Arial"/></font><font><sz val="11"/><color theme="1"/><name val="游ゴシック"/><family val="3"/><charset val="128"/><scheme val="minor"/></font></fonts>`;
    const normal = `<cellStyleXfs count="2"><xf fontId="0"/><xf fontId="1"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0"/></cellXfs><cellStyles><cellStyle name="Normal" xfId="1" builtinId="0"/></cellStyles>`;
    expect(readStyles(`<styleSheet>${fonts}${normal}</styleSheet>`).font).toEqual({ name: "游ゴシック", size: 11, family: 3, charset: 128 });
    expect(readStyles(`<styleSheet>${fonts}</styleSheet>`).font).toEqual({ name: "Arial", size: 9 });
    expect(readStyles(`<styleSheet><fonts><font><name val="Arial"/></font></fonts></styleSheet>`).font).toBeNull();
    expect(readStyles(STYLES).font).toBeNull();
  });
});

describe("エラー値だけの行", () => {
  /** 2列の表。行ごとのセル：数・"error"・文字・null（セルなし） */
  function gridOf(rows: (number | string | null)[][]): SheetGrid {
    const grid = new SheetGrid("表", [], false);
    grid.setText(0, 0, "数");
    grid.setText(0, 1, "値");
    rows.forEach((cells, r) =>
      cells.forEach((cell, c) => {
        if (cell === "error") grid.set(r + 1, c, CELL_ERROR, 0);
        else if (typeof cell === "number") grid.set(r + 1, c, CELL_NUMBER, cell);
        else if (cell !== null) grid.setText(r + 1, c, cell);
      }),
    );
    return grid;
  }
  const read = (grid: SheetGrid) => regionToTable(grid, grid.regions()[0]!, { id: "t1", ctx });

  it("読み飛ばして、行の数を返す。ほかに値のある行は残し、ただの空の行は数えない", () => {
    const { table, errorRows } = read(gridOf([[1, 2], ["error", "error"], [null, "error"], [3, "error"], [null, null], [5, 6]]));
    expect(shape(table).rows).toEqual([
      ["1", "3", "5"],
      ["2", "", "6"],
    ]);
    expect(errorRows).toBe(2);
  });

  it("エラー値だけの行がなければ 0", () => {
    expect(read(gridOf([[1, "error"], [null, null], [2, 3]])).errorRows).toBe(0);
  });

  it("型に合わない値があってテキストの列で読み直しても、二重に数えない", () => {
    // 型は先頭の値から決めるので、そのあとの文字は数値に合わず、読み直しになる
    const rows: (number | string | null)[][] = Array.from({ length: PREVIEW_ROWS }, (_, i) => [String(i), i]);
    const result = read(gridOf([...rows, ["error", "error"], ["文字", 1]]));
    expect(result.failures).toHaveLength(1);
    expect(result.errorRows).toBe(1);
    expect(result.table.rowCount).toBe(PREVIEW_ROWS + 1);
  });
});

describe("いろいろな .xlsx を読む", () => {
  it("共有の文字（ふりがなは読まない）・文字の直書き・数式・エラー・結合・番地のないセル", async () => {
    const sst =
      `<sst><si><t>日付</t></si><si><t>支店</t></si><si><t>金額</t></si><si><r><t>東</t></r><r><t>京</t></r><rPh><t>トウキョウ</t></rPh></si><si><t>大阪</t></si><si><t>メモ</t></si></sst>`;
    const sheet =
      `<x:worksheet xmlns:x="main"><x:sheetData>` +
      `<x:row r="1"><x:c r="A1" t="s"><x:v>0</x:v></x:c><x:c t="s"><x:v>1</x:v></x:c><x:c t="s"><x:v>2</x:v></x:c><x:c t="s"><x:v>5</x:v></x:c></x:row>` +
      `<x:row><x:c s="1"><x:v>46327</x:v></x:c><x:c t="s"><x:v>3</x:v></x:c><x:c s="2"><x:f>B9*2</x:f><x:v>1980</x:v></x:c><x:c t="inlineStr"><x:is><x:t>改行_x000D_\n入り</x:t></x:is></x:c></x:row>` +
      `<x:row><x:c s="1"><x:v>46328</x:v></x:c><x:c t="s"><x:v>4</x:v></x:c><x:c s="2" t="e"><x:f>1/0</x:f><x:v>#DIV/0!</x:v></x:c><x:c t="str"><x:f>"a"&amp;"b"</x:f><x:v>ab</x:v></x:c></x:row>` +
      `<x:row r="5"><x:c r="A5" s="1"><x:v>46329</x:v></x:c><x:c r="B5" t="s"><x:v>3</x:v></x:c><x:c r="C5" s="2"><x:v>260</x:v></x:c><x:c r="D5"><x:f>NOW()</x:f></x:c></x:row>` +
      `</x:sheetData><x:mergeCells><x:mergeCell ref="D3:E3"/></x:mergeCells></x:worksheet>`;
    const file = await makeXlsx(
      workbookFiles([{ name: "売上", xml: sheet }, { name: "隠し", xml: "<worksheet><sheetData/></worksheet>", hidden: true }], {
        "xl/sharedStrings.xml": sst,
        "xl/styles.xml": STYLES,
      }),
    );
    const { sheets, hiddenSheets } = await readXlsx(file);
    expect(hiddenSheets).toBe(1);
    const grid = sheets[0]!;
    expect(grid.formulas).toBe(4);
    expect(grid.uncalculated).toBe(1);
    expect(grid.merges).toHaveLength(1);
    const table = tablesOf(sheets)[0]!;
    // 4行目は空の行なので読み飛ばす（CSV と同じ）
    expect(shape(table)).toEqual({
      name: "売上",
      columns: ["日付:date", "支店:text", "金額:currency", "メモ:text"],
      rows: [
        ["2026-11-01", "2026-11-02", "2026-11-03"],
        ["東京", "大阪", "東京"],
        ["¥1,980", "", "¥260"],
        ["改行\r\n入り", "ab", ""],
      ],
    });
  });

  it("円とドルのセルが混ざった列は、見えている形のままテキストの列にして知らせる", async () => {
    const styles =
      `<styleSheet><numFmts count="2"><numFmt numFmtId="165" formatCode="&quot;¥&quot;#,##0"/><numFmt numFmtId="166" formatCode="&quot;$&quot;#,##0.00"/></numFmts>` +
      `<cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="165"/><xf numFmtId="166"/></cellXfs></styleSheet>`;
    const sheet =
      `<worksheet><sheetData>` +
      `<row r="1"><c r="A1" t="inlineStr"><is><t>金額</t></is></c><c r="B1" t="inlineStr"><is><t>円</t></is></c></row>` +
      `<row r="2"><c r="A2" s="1"><v>1200</v></c><c r="B2" s="1"><v>100</v></c></row>` +
      `<row r="3"><c r="A3" s="2"><v>3.5</v></c><c r="B3" s="1"><v>200</v></c></row>` +
      `</sheetData></worksheet>`;
    const { sheets } = await readXlsx(await makeXlsx(workbookFiles([{ name: "通貨", xml: sheet }], { "xl/styles.xml": styles })));
    const grid = sheets[0]!;
    const result = regionToTable(grid, grid.regions()[0]!, { id: "t1", ctx });
    expect(result.table.columns.map((c) => c.meta.type)).toEqual(["text", "currency"]);
    expect(result.table.readRows(0, 2)).toEqual([["¥1,200", "$3.50"], ["¥100", "¥200"]]);
    expect(result.mixedUnits).toEqual(["金額"]);
    expect(result.droppedCurrency).toEqual([]);
    const notices = importNotices([{ failures: [], rounded: [], tooLong: [], mixedUnits: result.mixedUnits ?? [] }], false);
    expect(notices).toEqual({ list: [expect.stringContaining("「金額」の列は、違う通貨や % の値が混ざっていたため")] });
  });

  it("% とほかの数が混ざった列はテキスト、通貨とふつうの数は数値、% だけは % の数値にする", () => {
    const read = (cells: [number, number][]) => {
      const grid = new SheetGrid("S", [], false);
      grid.setText(0, 0, "値");
      cells.forEach(([kind, value], i) => grid.set(i + 1, 0, kind, value));
      const result = regionToTable(grid, grid.regions()[0]!, { id: "t1", ctx });
      return {
        type: result.table.columns[0]!.meta.type,
        values: result.table.readRows(0, cells.length)[0]!,
        mixed: result.mixedUnits,
        dropped: result.droppedCurrency,
      };
    };
    const mixed = { type: "text", mixed: ["値"], dropped: [] };
    expect(read([[CELL_JPY, 1200], [CELL_PERCENT, 0.125]])).toEqual({ ...mixed, values: ["¥1,200", "12.5%"] });
    expect(read([[CELL_PERCENT, 0.1], [CELL_NUMBER, 5]])).toEqual({ ...mixed, values: ["10%", "5"] });
    expect(read([[CELL_JPY, 1200], [CELL_PERCENT, 0.07], [CELL_NUMBER, 5]])).toEqual({ ...mixed, values: ["¥1,200", "7%", "5"] });
    // 負の数・桁区切り・小数は丸めずに残す
    expect(read([[CELL_JPY, -1234567.5], [CELL_USD, 1000], [CELL_EUR, 0.125]])).toEqual({ ...mixed, values: ["-¥1,234,567.5", "$1,000.00", "€0.125"] });
    expect(read([[CELL_JPY, 1200], [CELL_NUMBER, 5]])).toEqual({ type: "number", values: ["1200", "5"], mixed: [], dropped: ["値"] });
    expect(read([[CELL_PERCENT, 0.1], [CELL_PERCENT, 0.5]])).toEqual({ type: "number", values: ["10%", "50%"], mixed: [], dropped: [] });
  });

  it("文字と、通貨や % のセルが混ざった列も、見えている形で残す", () => {
    const read = (cells: ([number, number] | string)[]) => {
      const grid = new SheetGrid("S", [], false);
      grid.setText(0, 0, "値");
      cells.forEach((cell, i) => (typeof cell === "string" ? grid.setText(i + 1, 0, cell) : grid.set(i + 1, 0, cell[0], cell[1])));
      const result = regionToTable(grid, grid.regions()[0]!, { id: "t1", ctx });
      return { type: result.table.columns[0]!.meta.type, values: result.table.readRows(0, cells.length)[0]! };
    };
    expect(read(["未定", [CELL_PERCENT, 0.125], [CELL_JPY, 1200]])).toEqual({ type: "text", values: ["未定", "12.5%", "¥1,200"] });
    expect(read([[CELL_NUMBER, 1200], "未定"])).toEqual({ type: "text", values: ["1200", "未定"] });
    // 文字で入った値も同じ単位なら、その型の列にする（CSV と同じ）
    expect(read([[CELL_JPY, 1200], "¥500"])).toEqual({ type: "currency", values: ["¥1,200", "¥500"] });
    expect(read([[CELL_PERCENT, 0.125], "10%"])).toEqual({ type: "number", values: ["12.5%", "10.0%"] });
    // 先頭の値で決めた型に合わない通貨が後ろにあっても、記号を落とさない
    const many: ([number, number] | string)[] = Array.from({ length: PREVIEW_ROWS }, () => "5");
    expect(read([...many, [CELL_JPY, 1200]]).values[PREVIEW_ROWS]).toBe("¥1,200");
  });

  it("とても小さい数（1e-21）を 0 にしない", async () => {
    const sheet =
      `<worksheet><sheetData>` +
      `<row r="1"><c r="A1" t="inlineStr"><is><t>値</t></is></c></row>` +
      `<row r="2"><c r="A2"><v>1E-21</v></c></row>` +
      `<row r="3"><c r="A3"><v>2</v></c></row>` +
      `</sheetData></worksheet>`;
    const { sheets } = await readXlsx(await makeXlsx(workbookFiles([{ name: "小さい数", xml: sheet }])));
    const table = tablesOf(sheets)[0]!;
    expect(table.columns[0]!.meta.type).toBe("number");
    expect(table.columns[0]!.data.value(0)).toBe(1e-21);
    expect(table.columns[0]!.data.value(1)).toBe(2);
  });

  it("Excel の「テーブル」があれば、その範囲（見出しから、集計の行の前まで）を読む。1904 年基準の日付", async () => {
    const sheet =
      `<worksheet><sheetData>` +
      `<row r="1"><c r="A1" t="inlineStr"><is><t>タイトル</t></is></c></row>` +
      `<row r="3"><c r="A3" t="inlineStr"><is><t>品名</t></is></c><c r="B3" t="inlineStr"><is><t>日時</t></is></c><c r="C3" t="inlineStr"><is><t>済</t></is></c></row>` +
      `<row r="4"><c r="A4" t="inlineStr"><is><t>ペン</t></is></c><c r="B4" s="3"><v>44865.5</v></c><c r="C4" t="b"><v>1</v></c></row>` +
      `<row r="5"><c r="A5" t="inlineStr"><is><t>ノート</t></is></c><c r="B5" s="3"><v>44866.25</v></c><c r="C5" t="b"><v>0</v></c></row>` +
      `<row r="6"><c r="A6" t="inlineStr"><is><t>合計</t></is></c><c r="C6"><f>SUBTOTAL(103,C4:C5)</f><v>2</v></c></row>` +
      `</sheetData><tableParts count="1"><tablePart r:id="rId1" xmlns:r="${REL}"/></tableParts></worksheet>`;
    const file = await makeXlsx(
      workbookFiles(
        [{ name: "品目", xml: sheet, rels: `<Relationships><Relationship Id="rId1" Type="${REL}/table" Target="../tables/table1.xml"/></Relationships>` }],
        { "xl/styles.xml": STYLES, "xl/tables/table1.xml": `<table name="T1" displayName="品目表" ref="A3:C6" totalsRowCount="1"/>` },
        true,
      ),
    );
    const { sheets } = await readXlsx(file);
    expect(shape(tablesOf(sheets)[0]!)).toEqual({
      name: "品目",
      columns: ["品名:text", "日時:datetime", "済:boolean"],
      rows: [
        ["ペン", "ノート"],
        ["2026-11-01 12:00", "2026-11-02 06:00"],
        ["TRUE", "FALSE"],
      ],
    });
  });

  it("数と文字が混ざった列は、CSV と同じ決まりでテキストにする", async () => {
    const sheet =
      `<worksheet><sheetData>` +
      `<row r="1"><c t="inlineStr"><is><t>番号</t></is></c></row>` +
      `<row r="2"><c><v>1</v></c></row><row r="3"><c t="inlineStr"><is><t>A-2</t></is></c></row><row r="4"><c><v>3</v></c></row>` +
      `</sheetData></worksheet>`;
    const { sheets } = await readXlsx(await makeXlsx(workbookFiles([{ name: "S", xml: sheet }], { "xl/styles.xml": STYLES })));
    expect(shape(tablesOf(sheets)[0]!).columns).toEqual(["番号:text"]);
    expect(shape(tablesOf(sheets)[0]!).rows).toEqual([["1", "A-2", "3"]]);
  });
});
