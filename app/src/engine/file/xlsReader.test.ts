import { describe, expect, it } from "vitest";
import { defaultContext } from "../types/values";
import { regionToTable, type SheetGrid } from "./sheetGrid";
import { CompoundFile, readXls, rkValue } from "./xlsReader";

// テスト用に、.xls（複合ファイルの中の BIFF8）を仕様どおりに組み立てる

const ctx = defaultContext();

function u16(n: number): number[] {
  return [n & 0xff, (n >> 8) & 0xff];
}
function u32(n: number): number[] {
  return [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
}
function f64(n: number): number[] {
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, n, true);
  return [...new Uint8Array(dv.buffer)];
}
function utf16(s: string): number[] {
  return [...s].flatMap((c) => u16(c.charCodeAt(0)));
}
/** 文字数（2バイト）・印・文字（日本語があれば2バイト文字、なければ1バイト文字） */
function xlString(s: string, countBytes = 2): number[] {
  const wide = /[^\x00-\xff]/.test(s);
  const count = countBytes === 2 ? u16(s.length) : [s.length];
  return [...count, wide ? 1 : 0, ...(wide ? utf16(s) : [...s].map((c) => c.charCodeAt(0)))];
}
function record(type: number, data: number[]): number[] {
  return [...u16(type), ...u16(data.length), ...data];
}
function rkInt(n: number, div100 = false): number {
  return ((n << 2) | 2 | (div100 ? 1 : 0)) >>> 0;
}

type Cell = number[];
const labelSst = (r: number, c: number, i: number): Cell => record(0x00fd, [...u16(r), ...u16(c), ...u16(0), ...u32(i)]);
const label = (r: number, c: number, s: string): Cell => record(0x0204, [...u16(r), ...u16(c), ...u16(0), ...xlString(s)]);
const numberCell = (r: number, c: number, xf: number, v: number): Cell => record(0x0203, [...u16(r), ...u16(c), ...u16(xf), ...f64(v)]);
const rk = (r: number, c: number, xf: number, v: number): Cell => record(0x027e, [...u16(r), ...u16(c), ...u16(xf), ...u32(v)]);
const mulrk = (r: number, c: number, cells: [number, number][]): Cell =>
  record(0x00bd, [...u16(r), ...u16(c), ...cells.flatMap(([xf, v]) => [...u16(xf), ...u32(v)]), ...u16(c + cells.length - 1)]);
const boolerr = (r: number, c: number, value: number, error: boolean): Cell => record(0x0205, [...u16(r), ...u16(c), ...u16(0), value, error ? 1 : 0]);
const formulaString = (r: number, c: number, text: string): Cell => [
  ...record(0x0006, [...u16(r), ...u16(c), ...u16(0), 0, 0, 0, 0, 0, 0, 0xff, 0xff, ...u16(0), ...u32(0), ...u16(0)]),
  ...record(0x0207, xlString(text)),
];
const formulaError = (r: number, c: number): Cell =>
  record(0x0006, [...u16(r), ...u16(c), ...u16(0), 2, 0, 7, 0, 0, 0, 0xff, 0xff, ...u16(0), ...u32(0), ...u16(0)]);
const merged = (r0: number, r1: number, c0: number, c1: number): Cell => record(0x00e5, [...u16(1), ...u16(r0), ...u16(r1), ...u16(c0), ...u16(c1)]);

/** SST。最後の文字を途中で CONTINUE に分ける（続きの先頭に、2バイト文字の印を置く） */
function sst(strings: string[]): number[] {
  const head = [...u32(strings.length), ...u32(strings.length)];
  const body = strings.slice(0, -1).flatMap((s) => xlString(s));
  const last = strings[strings.length - 1]!;
  const lastHead = [...u16(last.length), 1];
  const first = utf16(last.slice(0, 2));
  const rest = utf16(last.slice(2));
  return [...record(0x00fc, [...head, ...body, ...lastHead, ...first]), ...record(0x003c, [1, ...rest])];
}

function workbookStream(sheets: { name: string; hidden?: boolean; cells: Cell[] }[], strings: string[], date1904 = false): Uint8Array {
  const bof = (dt: number) => record(0x0809, [...u16(0x0600), ...u16(dt), ...u16(0), ...u16(0), ...u32(0), ...u32(0)]);
  const eof = record(0x000a, []);
  const font = (name: string, height: number, charset: number) =>
    record(0x0031, [...u16(height), ...u16(0), ...u16(0x7fff), ...u16(400), ...u16(0), 0, 3, charset, 0, ...xlString(name, 1)]);
  const xf = (fmt: number) => record(0x00e0, [...u16(0), ...u16(fmt), ...new Array<number>(16).fill(0)]);
  const before = [
    ...bof(5),
    ...record(0x0022, u16(date1904 ? 1 : 0)),
    ...record(0x041e, [...u16(164), ...xlString("yyyy/m/d")]),
    ...record(0x041e, [...u16(165), ...xlString('"¥"#,##0')]),
    // FONT：最初（0番）が本文のフォント。高さは 1/20 ポイント
    ...font("ＭＳ Ｐゴシック", 220, 128),
    ...font("Arial", 200, 0),
    ...xf(0),
    ...xf(164),
    ...xf(22),
    ...xf(165),
  ];
  const boundsheet = (offset: number, s: { name: string; hidden?: boolean }) => record(0x0085, [...u32(offset), s.hidden ? 1 : 0, 0, ...xlString(s.name, 1)]);
  const after = [...sst(strings), ...eof];
  const bodies = sheets.map((s) => [...bof(0x10), ...s.cells.flat(), ...eof]);
  const boundLength = sheets.reduce((n, s) => n + boundsheet(0, s).length, 0);
  let offset = before.length + boundLength + after.length;
  const bounds = sheets.flatMap((s, i) => {
    const r = boundsheet(offset, s);
    offset += bodies[i]!.length;
    return r;
  });
  return Uint8Array.from([...before, ...bounds, ...after, ...bodies.flat()]);
}

/** 複合ファイル（セクタは 512 バイト。4096 バイト未満の流れはミニストリームに入れる） */
function compoundFile(streams: { name: string; data: Uint8Array }[]): Uint8Array<ArrayBuffer> {
  const SECTOR = 512;
  const sectors: Uint8Array[] = [];
  const fat: number[] = [];
  const END = 0xfffffffe;
  const alloc = (data: Uint8Array): number => {
    if (data.length === 0) return END;
    const start = sectors.length;
    for (let p = 0; p < data.length; p += SECTOR) {
      const sector = new Uint8Array(SECTOR);
      sector.set(data.subarray(p, p + SECTOR));
      sectors.push(sector);
      fat.push(p + SECTOR < data.length ? sectors.length : END);
    }
    return start;
  };
  const mini: number[] = [];
  const miniFat: number[] = [];
  const placed = streams.map((s) => {
    if (s.data.length >= 4096) return { ...s, start: alloc(s.data) };
    const start = mini.length / 64;
    for (let p = 0; p < s.data.length; p += 64) {
      const chunk = [...s.data.subarray(p, p + 64)];
      mini.push(...chunk, ...new Array<number>(64 - chunk.length).fill(0));
      miniFat.push(p + 64 < s.data.length ? mini.length / 64 : END);
    }
    return { ...s, start };
  });
  const miniStart = alloc(Uint8Array.from(mini));
  const miniFatStart = miniFat.length > 0 ? alloc(Uint8Array.from(miniFat.flatMap(u32))) : END;
  const entry = (name: string, type: number, start: number, size: number) => {
    const e = new Uint8Array(128);
    e.set(utf16(name));
    e.set(u16((name.length + 1) * 2), 64);
    e[66] = type;
    e.set([...u32(0xffffffff), ...u32(0xffffffff), ...u32(0xffffffff)], 68);
    e.set(u32(start), 116);
    e.set(u32(size), 120);
    return e;
  };
  const dir = [entry("Root Entry", 5, mini.length > 0 ? miniStart : END, mini.length), ...placed.map((s) => entry(s.name, 2, s.start, s.data.length))];
  const dirBytes = new Uint8Array(Math.ceil(dir.length / 4) * SECTOR);
  dir.forEach((e, i) => dirBytes.set(e, i * 128));
  const dirStart = alloc(dirBytes);
  // FAT 自身のセクタ
  const fatSectorCount = Math.ceil((sectors.length + 1) / 128);
  const fatStart = sectors.length;
  for (let i = 0; i < fatSectorCount; i++) fat.push(0xfffffffd);
  const fatBytes = new Uint8Array(fatSectorCount * SECTOR).fill(0xff);
  fatBytes.set(Uint8Array.from(fat.flatMap(u32)));
  for (let i = 0; i < fatSectorCount; i++) sectors.push(fatBytes.subarray(i * SECTOR, (i + 1) * SECTOR));

  const header = new Uint8Array(SECTOR);
  header.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  header.set(u16(0x3e), 0x18);
  header.set(u16(3), 0x1a);
  header.set(u16(0xfffe), 0x1c);
  header.set(u16(9), 0x1e);
  header.set(u16(6), 0x20);
  header.set(u32(fatSectorCount), 0x2c);
  header.set(u32(dirStart), 0x30);
  header.set(u32(4096), 0x38);
  header.set(u32(miniFatStart), 0x3c);
  header.set(u32(miniFat.length > 0 ? Math.ceil((miniFat.length * 4) / SECTOR) : 0), 0x40);
  header.set(u32(END), 0x44);
  header.fill(0xff, 0x4c);
  for (let i = 0; i < fatSectorCount; i++) header.set(u32(fatStart + i), 0x4c + i * 4);
  const out = new Uint8Array(SECTOR * (sectors.length + 1));
  out.set(header);
  sectors.forEach((s, i) => out.set(s, (i + 1) * SECTOR));
  return out;
}

function shape(grids: SheetGrid[]) {
  return grids.flatMap((grid) =>
    grid.regions().map((region) => {
      const table = regionToTable(grid, region, { id: "t1", ctx }).table;
      return { name: table.name, columns: table.columns.map((c) => `${c.meta.name}:${c.meta.type}`), rows: table.readRows(0, table.viewCount()) };
    }),
  );
}

const STRINGS = ["日付", "金額", "済", "東京", "大阪の支店"];

function salesSheet(extraRows = 0): Cell[] {
  const cells: Cell[] = [
    labelSst(0, 0, 0),
    labelSst(0, 1, 1),
    labelSst(0, 2, 2),
    label(0, 3, "memo"),
    numberCell(1, 0, 1, 46327),
    rk(1, 1, 3, rkInt(1980)),
    boolerr(1, 2, 1, false),
    ...[formulaString(1, 3, "計算結果")],
    mulrk(2, 0, [
      [1, rkInt(46328)],
      [3, rkInt(123400, true)],
    ]),
    boolerr(2, 2, 0, false),
    labelSst(2, 3, 4),
    rk(3, 0, 1, rkInt(46329)),
    formulaError(3, 1),
    boolerr(3, 2, 0, false),
    labelSst(3, 3, 3),
    merged(3, 3, 3, 4),
  ];
  for (let i = 0; i < extraRows; i++) {
    cells.push(numberCell(4 + i, 0, 1, 46330 + i), numberCell(4 + i, 1, 3, i), boolerr(4 + i, 2, 1, false), label(4 + i, 3, `行${i}`));
  }
  return cells;
}

describe(".xls（Excel 97〜2003）を読む", () => {
  it("共有の文字（CONTINUE で分かれた文字も）・数・RK・真偽値・数式の結果・エラー・結合・隠したシート", async () => {
    const stream = workbookStream(
      [
        { name: "売上", cells: salesSheet() },
        { name: "隠し", hidden: true, cells: [label(0, 0, "x")] },
      ],
      STRINGS,
    );
    expect(stream.length).toBeLessThan(4096);
    const file = new Blob([compoundFile([{ name: "Workbook", data: stream }])]);
    const { sheets, hiddenSheets, font } = await readXls(file);
    expect(hiddenSheets).toBe(1);
    expect(font).toEqual({ name: "ＭＳ Ｐゴシック", size: 11, family: 3, charset: 128 });
    expect(sheets[0]!.formulas).toBe(2);
    expect(sheets[0]!.merges).toHaveLength(1);
    expect(shape(sheets)).toEqual([
      {
        name: "売上",
        columns: ["日付:date", "金額:currency", "済:boolean", "memo:text"],
        rows: [
          ["2026-11-01", "2026-11-02", "2026-11-03"],
          ["¥1,980", "¥1,234", ""],
          ["TRUE", "FALSE", "FALSE"],
          ["計算結果", "大阪の支店", "東京"],
        ],
      },
    ]);
  });

  it("大きな流れ（ミニストリームでなく、ふつうのセクタに入るもの）も読む。1904 年基準の日付", async () => {
    const stream = workbookStream([{ name: "売上", cells: salesSheet(200) }], STRINGS, true);
    expect(stream.length).toBeGreaterThan(4096);
    const { sheets } = await readXls(new Blob([compoundFile([{ name: "Workbook", data: stream }])]));
    const [table] = shape(sheets);
    expect(table!.rows[0]!.length).toBe(203);
    // 1904 年基準では、同じシリアル値が 1462 日あと
    expect(table!.rows[0]![0]).toBe("2030-11-02");
    expect(table!.rows[3]![202]).toBe("行199");
  });

  it("パスワード付き・Excel 95 以前・壊れたファイルは、理由を出して止める", async () => {
    const encrypted = compoundFile([{ name: "EncryptedPackage", data: new Uint8Array(10) }]);
    await expect(readXls(new Blob([encrypted]))).rejects.toThrow("パスワード");
    const old = compoundFile([{ name: "Book", data: new Uint8Array(10) }]);
    await expect(readXls(new Blob([old]))).rejects.toThrow("Excel 95 より前");
    await expect(readXls(new Blob([new Uint8Array(600)]))).rejects.toThrow("壊れて");
  });

  it("複合ファイルの流れを名前で読む", () => {
    const data = Uint8Array.from({ length: 5000 }, (_, i) => i & 0xff);
    const file = CompoundFile.open(compoundFile([{ name: "Workbook", data }, { name: "Small", data: data.subarray(0, 100) }]));
    expect(file.read("workbook")).toEqual(data);
    expect(file.read("Small")).toEqual(data.subarray(0, 100));
    expect(file.read("none")).toBeNull();
  });

  it("RK の形の数", () => {
    expect(rkValue(rkInt(1980))).toBe(1980);
    expect(rkValue(rkInt(-5))).toBe(-5);
    expect(rkValue(rkInt(1234, true))).toBe(12.34);
    // 浮動小数点の上位30ビット：1.0 は 0x3FF00000
    expect(rkValue(0x3ff00000)).toBe(1);
    expect(rkValue(0x3ff00001)).toBe(0.01);
  });
});
