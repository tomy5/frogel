// 古い Excel 形式（.xls。Excel 97〜2003 の BIFF8）を読み、シートごとの SheetGrid にする。
// .xls は「複合ファイル」（Compound File Binary。小さなファイルシステムのような入れ物）の中の
// Workbook という流れに、BIFF8 のレコード（種類・長さ・中身）が並んだもの。どちらも自作で読む。
// Excel 95 以前（BIFF5 以前。流れの名前が Book）とパスワード付きのファイルは、理由を出して止める。
// 読むのは値だけ（数式は計算された値。色・罫線・グラフ・マクロ・入力規則は読まない）。

import { SpreadsheetError, toFont, type ExcelFont, type ReadSheets, type SheetProgress } from "./xlsxReader";
import { CELL_BOOL, CELL_ERROR, CELL_NUMBER, CELL_STRING, SheetGrid, numberKindOfFormat } from "./sheetGrid";

const CFB_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const END_OF_CHAIN = 0xfffffffe;
const FREE_SECTOR = 0xffffffff;

/** 先頭が複合ファイル（.xls・パスワード付きの .xlsx など）の印か */
export function isCompoundFile(head: Uint8Array): boolean {
  return CFB_SIGNATURE.every((b, i) => head[i] === b);
}

// ---- 複合ファイル ----

type DirEntry = { name: string; type: number; start: number; size: number };

const broken = () => new SpreadsheetError("ファイルが壊れているため読めません");

export class CompoundFile {
  readonly entries: DirEntry[] = [];
  private readonly sectorSize: number;
  private readonly fat: Uint32Array;
  private miniFat: Uint32Array = new Uint32Array(0);
  private miniStream: Uint8Array = new Uint8Array(0);
  private readonly miniCutoff: number;

  private constructor(private readonly bytes: Uint8Array) {
    if (bytes.length < 512 || !isCompoundFile(bytes)) throw broken();
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const sectorShift = dv.getUint16(0x1e, true);
    if (sectorShift !== 9 && sectorShift !== 12) throw broken();
    this.sectorSize = 1 << sectorShift;
    this.miniCutoff = dv.getUint32(0x38, true);
    const fatSectorCount = dv.getUint32(0x2c, true);

    // FAT の場所（先頭の 109 個と、DIFAT の鎖の続き）
    const fatSectors: number[] = [];
    for (let i = 0; i < 109 && fatSectors.length < fatSectorCount; i++) {
      const sector = dv.getUint32(0x4c + i * 4, true);
      if (sector !== FREE_SECTOR) fatSectors.push(sector);
    }
    const perSector = this.sectorSize / 4;
    let difat = dv.getUint32(0x44, true);
    for (let guard = 0; fatSectors.length < fatSectorCount && difat < END_OF_CHAIN; guard++) {
      if (guard > bytes.length / this.sectorSize) throw broken();
      const at = this.offsetOf(difat);
      for (let i = 0; i < perSector - 1 && fatSectors.length < fatSectorCount; i++) {
        const sector = dv.getUint32(at + i * 4, true);
        if (sector !== FREE_SECTOR) fatSectors.push(sector);
      }
      difat = dv.getUint32(at + (perSector - 1) * 4, true);
    }
    this.fat = new Uint32Array(fatSectors.length * perSector).fill(FREE_SECTOR);
    fatSectors.forEach((sector, i) => {
      const at = this.offsetOf(sector);
      for (let j = 0; j < perSector && at + j * 4 + 4 <= bytes.length; j++) this.fat[i * perSector + j] = dv.getUint32(at + j * 4, true);
    });

    // ディレクトリ（128 バイトずつ。名前は UTF-16）
    const dir = this.chain(dv.getUint32(0x30, true), null);
    const ddv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
    const utf16 = new TextDecoder("utf-16le");
    for (let p = 0; p + 128 <= dir.length; p += 128) {
      const type = dir[p + 66]!;
      if (type === 0) continue;
      const nameLength = Math.min(64, ddv.getUint16(p + 64, true));
      this.entries.push({
        name: utf16.decode(dir.subarray(p, p + Math.max(0, nameLength - 2))),
        type,
        start: ddv.getUint32(p + 116, true),
        size: ddv.getUint32(p + 120, true),
      });
    }
    const root = this.entries.find((e) => e.type === 5);
    if (!root) throw broken();
    if (root.start < END_OF_CHAIN) this.miniStream = this.chain(root.start, root.size);
    const miniFatStart = dv.getUint32(0x3c, true);
    if (miniFatStart < END_OF_CHAIN) {
      const raw = this.chain(miniFatStart, null);
      this.miniFat = new Uint32Array(raw.slice(0, raw.length & ~3).buffer);
    }
  }

  static open(bytes: Uint8Array): CompoundFile {
    return new CompoundFile(bytes);
  }

  private offsetOf(sector: number): number {
    const offset = (sector + 1) * this.sectorSize;
    if (offset >= this.bytes.length) throw broken();
    return offset;
  }

  /** start から FAT の鎖をたどって、つないだ中身（size があればその長さまで） */
  private chain(start: number, size: number | null): Uint8Array {
    const sectors: number[] = [];
    for (let sector = start; sector < END_OF_CHAIN; sector = this.fat[sector] ?? END_OF_CHAIN) {
      if (sectors.length > this.fat.length) throw broken();
      sectors.push(sector);
    }
    const out = new Uint8Array(Math.min(size ?? Infinity, sectors.length * this.sectorSize));
    sectors.forEach((sector, i) => {
      const at = this.offsetOf(sector);
      const n = Math.min(this.sectorSize, out.length - i * this.sectorSize, this.bytes.length - at);
      if (n > 0) out.set(this.bytes.subarray(at, at + n), i * this.sectorSize);
    });
    return out;
  }

  private find(name: string): DirEntry | undefined {
    const lower = name.toLowerCase();
    return this.entries.find((e) => e.type === 2 && e.name.toLowerCase() === lower);
  }

  has(name: string): boolean {
    return this.find(name) !== undefined;
  }

  /** 流れ（stream）の中身。なければ null */
  read(name: string): Uint8Array | null {
    const entry = this.find(name);
    if (!entry) return null;
    if (entry.size >= this.miniCutoff) return this.chain(entry.start, entry.size);
    // 小さな流れは、ミニストリームの中に 64 バイトずつ置かれている
    const out = new Uint8Array(entry.size);
    let written = 0;
    for (let sector = entry.start, guard = 0; sector < END_OF_CHAIN && written < out.length; sector = this.miniFat[sector] ?? END_OF_CHAIN, guard++) {
      if (guard > this.miniFat.length) throw broken();
      const chunk = this.miniStream.subarray(sector * 64, sector * 64 + Math.min(64, out.length - written));
      if (chunk.length === 0) throw broken();
      out.set(chunk, written);
      written += chunk.length;
    }
    return out;
  }
}

// ---- BIFF8 ----

const BOF = 0x0809;
const EOF = 0x000a;
const CONTINUE = 0x003c;
const FILEPASS = 0x002f;
const DATEMODE = 0x0022;
const FORMAT = 0x041e;
const XF = 0x00e0;
const FONT = 0x0031;
const BOUNDSHEET = 0x0085;
const SST = 0x00fc;
const LABELSST = 0x00fd;
const LABEL = 0x0204;
const RSTRING = 0x00d6;
const NUMBER = 0x0203;
const RK = 0x027e;
const MULRK = 0x00bd;
const BOOLERR = 0x0205;
const FORMULA = 0x0006;
const STRING = 0x0207;
const MERGEDCELLS = 0x00e5;

const PASSWORD_MESSAGE = "パスワードの付いたファイルは読めません。Excel でパスワードを外して保存し直してから開いてください";

/** パスワードの付いた .xlsx（中身は暗号化され、複合ファイルに入っている）か */
export function isEncryptedPackage(file: CompoundFile): boolean {
  return file.has("EncryptedPackage") || file.has("EncryptionInfo");
}

export async function readXls(blob: Blob, onProgress?: SheetProgress): Promise<ReadSheets> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const file = CompoundFile.open(bytes);
  if (isEncryptedPackage(file)) throw new SpreadsheetError(PASSWORD_MESSAGE);
  const stream = file.read("Workbook");
  if (!stream) {
    if (file.has("Book")) {
      throw new SpreadsheetError("Excel 95 より前の古い形式のファイルは読めません。Excel で .xlsx 形式で保存し直してから開いてください");
    }
    throw new SpreadsheetError("Excel のブックとして読めませんでした");
  }
  return readWorkbookStream(stream, onProgress);
}

/** Workbook の流れ（BIFF8 のレコードの並び）を読む */
export function readWorkbookStream(stream: Uint8Array, onProgress?: SheetProgress): ReadSheets {
  const dv = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const recordAt = (p: number) => {
    if (p + 4 > stream.length) throw broken();
    const type = dv.getUint16(p, true);
    const length = dv.getUint16(p + 2, true);
    if (p + 4 + length > stream.length) throw broken();
    return { type, length, data: p + 4, next: p + 4 + length };
  };
  /** p のレコードと、それに続く CONTINUE の中身 */
  const withContinues = (p: number): { parts: Uint8Array[]; next: number } => {
    const first = recordAt(p);
    const parts = [stream.subarray(first.data, first.next)];
    let next = first.next;
    while (next + 4 <= stream.length && dv.getUint16(next, true) === CONTINUE) {
      const r = recordAt(next);
      parts.push(stream.subarray(r.data, r.next));
      next = r.next;
    }
    return { parts, next };
  };

  // ブック全体の部分
  const bof = recordAt(0);
  if (bof.type !== BOF || bof.length < 4) throw broken();
  if (dv.getUint16(bof.data, true) !== 0x0600) {
    throw new SpreadsheetError("Excel 95 より前の古い形式のファイルは読めません。Excel で .xlsx 形式で保存し直してから開いてください");
  }
  let date1904 = false;
  const formats = new Map<number, string>();
  const xfFormats: number[] = [];
  const sheets: { name: string; offset: number; visible: boolean }[] = [];
  let strings: string[] = [];
  /** 最初の FONT（0番）が本文のフォント */
  let font: ExcelFont | null | undefined;
  let p = bof.next;
  for (;;) {
    if (p + 4 > stream.length) break;
    const r = recordAt(p);
    if (r.type === EOF) break;
    switch (r.type) {
      case FILEPASS:
        throw new SpreadsheetError(PASSWORD_MESSAGE);
      case DATEMODE:
        date1904 = dv.getUint16(r.data, true) === 1;
        break;
      case FORMAT: {
        const reader = new BiffReader(withContinues(p).parts);
        const id = reader.u16();
        formats.set(id, reader.unicodeString(reader.u16()));
        break;
      }
      case FONT: {
        if (font !== undefined) break;
        // 高さ（1/20 ポイント）・書式・色・太さ・上下付き・下線・系統・文字セット・予備・名前の長さ・名前
        const reader = new BiffReader([stream.subarray(r.data, r.next)]);
        const height = reader.u16();
        reader.skip(8);
        reader.u8();
        const family = reader.u8();
        const charset = reader.u8();
        reader.u8();
        const name = reader.unicodeString(reader.u8());
        font = toFont({ name, size: height / 20, ...(family > 0 && { family }), charset });
        break;
      }
      case XF:
        xfFormats.push(dv.getUint16(r.data + 2, true));
        break;
      case BOUNDSHEET: {
        const reader = new BiffReader([stream.subarray(r.data, r.next)]);
        const offset = reader.u32();
        const state = reader.u8() & 3;
        const kind = reader.u8();
        const name = reader.unicodeString(reader.u8());
        // 0 はふつうのシート（2 はグラフ、6 はマクロ）
        if (kind === 0) sheets.push({ name, offset, visible: state === 0 });
        break;
      }
      case SST: {
        const { parts, next } = withContinues(p);
        strings = readSst(new BiffReader(parts));
        p = next;
        continue;
      }
    }
    p = r.next;
  }
  const xfKinds = xfFormats.map((id) => numberKindOfFormat(id, formats.get(id) ?? null));

  const visible = sheets.filter((s) => s.visible);
  const total = visible.length;
  const grids: SheetGrid[] = [];
  visible.forEach((sheet, i) => {
    const grid = new SheetGrid(sheet.name, strings, date1904);
    readSheet(stream, sheet.offset, grid, xfKinds, recordAt, withContinues);
    grids.push(grid);
    onProgress?.(i + 1, total);
  });
  return { sheets: grids, hiddenSheets: sheets.length - visible.length, font: font ?? null };
}

function readSheet(
  stream: Uint8Array,
  offset: number,
  grid: SheetGrid,
  xfKinds: readonly number[],
  recordAt: (p: number) => { type: number; length: number; data: number; next: number },
  withContinues: (p: number) => { parts: Uint8Array[]; next: number },
): void {
  const dv = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const first = recordAt(offset);
  if (first.type !== BOF) throw new SpreadsheetError(`シート「${grid.name}」が壊れているため読めません`);
  const kindOf = (xf: number) => xfKinds[xf] ?? CELL_NUMBER;
  let pendingString: [number, number] | null = null;
  let p = first.next;
  while (p + 4 <= stream.length) {
    const r = recordAt(p);
    if (r.type === EOF) break;
    const d = r.data;
    switch (r.type) {
      case LABELSST:
        grid.set(dv.getUint16(d, true), dv.getUint16(d + 2, true), CELL_STRING, dv.getUint32(d + 6, true));
        break;
      case LABEL:
      case RSTRING: {
        const reader = new BiffReader(withContinues(p).parts);
        const row = reader.u16();
        const col = reader.u16();
        reader.u16();
        const text = reader.unicodeString(reader.u16());
        if (text !== "") grid.setText(row, col, text);
        break;
      }
      case NUMBER:
        grid.set(dv.getUint16(d, true), dv.getUint16(d + 2, true), kindOf(dv.getUint16(d + 4, true)), dv.getFloat64(d + 6, true));
        break;
      case RK:
        grid.set(dv.getUint16(d, true), dv.getUint16(d + 2, true), kindOf(dv.getUint16(d + 4, true)), rkValue(dv.getUint32(d + 6, true)));
        break;
      case MULRK: {
        const row = dv.getUint16(d, true);
        const colFirst = dv.getUint16(d + 2, true);
        const count = Math.floor((r.length - 6) / 6);
        for (let i = 0; i < count; i++) {
          const at = d + 4 + i * 6;
          grid.set(row, colFirst + i, kindOf(dv.getUint16(at, true)), rkValue(dv.getUint32(at + 2, true)));
        }
        break;
      }
      case BOOLERR: {
        const row = dv.getUint16(d, true);
        const col = dv.getUint16(d + 2, true);
        if (stream[d + 7] === 1) grid.set(row, col, CELL_ERROR, 0);
        else grid.set(row, col, CELL_BOOL, stream[d + 6] ? 1 : 0);
        break;
      }
      case FORMULA: {
        const row = dv.getUint16(d, true);
        const col = dv.getUint16(d + 2, true);
        grid.formulas++;
        if (dv.getUint16(d + 12, true) === 0xffff) {
          // 数でない結果：0 は文字（次の STRING レコード）、1 は真偽値、2 はエラー、3 は空の文字
          const kind = stream[d + 6];
          if (kind === 0) pendingString = [row, col];
          else if (kind === 1) grid.set(row, col, CELL_BOOL, stream[d + 8] ? 1 : 0);
          else if (kind === 2) grid.set(row, col, CELL_ERROR, 0);
        } else {
          grid.set(row, col, kindOf(dv.getUint16(d + 4, true)), dv.getFloat64(d + 6, true));
        }
        break;
      }
      case STRING: {
        if (pendingString) {
          const reader = new BiffReader(withContinues(p).parts);
          const text = reader.unicodeString(reader.u16());
          if (text !== "") grid.setText(pendingString[0], pendingString[1], text);
          pendingString = null;
        }
        break;
      }
      case MERGEDCELLS: {
        const count = dv.getUint16(d, true);
        for (let i = 0; i < count && d + 2 + i * 8 + 8 <= r.next; i++) {
          const at = d + 2 + i * 8;
          grid.merges.push({
            rowStart: dv.getUint16(at, true),
            rowEnd: dv.getUint16(at + 2, true) + 1,
            colStart: dv.getUint16(at + 4, true),
            colEnd: dv.getUint16(at + 6, true) + 1,
          });
        }
        break;
      }
    }
    p = r.next;
  }
}

const rkScratch = new DataView(new ArrayBuffer(8));

/** RK の形（数を4バイトに詰めたもの）を数にする */
export function rkValue(rk: number): number {
  let v: number;
  if (rk & 2) v = (rk | 0) >> 2;
  else {
    rkScratch.setUint32(0, 0, true);
    rkScratch.setUint32(4, (rk & 0xfffffffc) >>> 0, true);
    v = rkScratch.getFloat64(0, true);
  }
  return rk & 1 ? v / 100 : v;
}

/** 共有の文字（SST）の一覧 */
function readSst(reader: BiffReader): string[] {
  reader.u32();
  const unique = reader.u32();
  const list: string[] = [];
  for (let i = 0; i < unique && !reader.atEnd(); i++) list.push(reader.richString());
  return list;
}

/**
 * レコードと CONTINUE の中身を、続けて読む。文字の途中で CONTINUE に分かれたときは、
 * 次の CONTINUE の先頭に「1バイト文字か2バイト文字か」の印が入っているので、それを読んで続ける
 */
export class BiffReader {
  private part = 0;
  private pos = 0;

  constructor(private readonly parts: Uint8Array[]) {}

  atEnd(): boolean {
    while (this.part < this.parts.length && this.pos >= this.parts[this.part]!.length) {
      this.part++;
      this.pos = 0;
    }
    return this.part >= this.parts.length;
  }

  u8(): number {
    if (this.atEnd()) throw broken();
    return this.parts[this.part]![this.pos++]!;
  }

  u16(): number {
    return this.u8() | (this.u8() << 8);
  }

  u32(): number {
    return (this.u16() | (this.u16() << 16)) >>> 0;
  }

  skip(n: number): void {
    for (let left = n; left > 0; ) {
      if (this.atEnd()) return;
      const step = Math.min(left, this.parts[this.part]!.length - this.pos);
      this.pos += step;
      left -= step;
    }
  }

  /** 文字の数が分かっている文字（印のバイトから） */
  unicodeString(count: number): string {
    const flags = this.u8();
    return this.chars(count, (flags & 1) !== 0);
  }

  /** SST の文字（書式の並び・ふりがなの情報が付くことがある） */
  richString(): string {
    const count = this.u16();
    const flags = this.u8();
    const runs = flags & 0x08 ? this.u16() : 0;
    const ext = flags & 0x04 ? this.u32() : 0;
    const text = this.chars(count, (flags & 1) !== 0);
    this.skip(runs * 4 + ext);
    return text;
  }

  private chars(count: number, wide: boolean): string {
    let out = "";
    let left = count;
    let isWide = wide;
    while (left > 0) {
      let part = this.parts[this.part];
      if (!part || this.pos >= part.length) {
        // 文字の途中で CONTINUE に分かれた
        this.part++;
        this.pos = 0;
        part = this.parts[this.part];
        if (!part) break;
        isWide = (part[this.pos++]! & 1) !== 0;
        continue;
      }
      const available = isWide ? Math.floor((part.length - this.pos) / 2) : part.length - this.pos;
      const n = Math.min(left, available);
      if (n <= 0) {
        this.pos = part.length;
        continue;
      }
      if (isWide) {
        for (let i = 0; i < n; i++) out += String.fromCharCode(part[this.pos + i * 2]! | (part[this.pos + i * 2 + 1]! << 8));
        this.pos += n * 2;
      } else {
        for (let i = 0; i < n; i++) out += String.fromCharCode(part[this.pos + i]!);
        this.pos += n;
      }
      left -= n;
    }
    return out;
  }
}
