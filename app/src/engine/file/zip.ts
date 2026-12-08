// ZIP の読み書き（専用ファイル .ishk の入れ物）。
// 圧縮はブラウザ標準の CompressionStream（deflate-raw）を使い、ライブラリには頼らない。
// 扱うのは「格納（0）」と「deflate（8）」だけ。ZIP64・暗号化・複数ディスクは扱わない。

export class ZipError extends Error {}

/**
 * ZIP に入れる項目。data は中身そのもの。chunks は中身を少しずつ作る関数で、作るそばから圧縮する
 * （xlsx のシートのように大きな中身を、1つのバイト列にまとめずに入れるため）
 */
export type ZipEntryInput = { name: string; data: Uint8Array } | { name: string; chunks: () => AsyncIterable<Uint8Array> };

const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const END_SIGNATURE = 0x06054b50;
/** ファイル名を UTF-8 で書いた印 */
const FLAG_UTF8 = 0x0800;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const MAX_UINT32 = 0xffffffff;

// ---- CRC-32（slicing-by-4） ----

const CRC_TABLES = (() => {
  const tables = new Uint32Array(256 * 4);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tables[n] = c >>> 0;
  }
  for (let n = 0; n < 256; n++) {
    let c = tables[n]!;
    for (let t = 1; t < 4; t++) {
      c = tables[c & 0xff]! ^ (c >>> 8);
      tables[t * 256 + n] = c >>> 0;
    }
  }
  return tables;
})();

/** CRC-32。previous に前の部分の CRC を渡すと、続きとして計算する */
export function crc32(data: Uint8Array, previous = 0): number {
  const t = CRC_TABLES;
  let crc = (previous ^ 0xffffffff) >>> 0;
  let i = 0;
  const end4 = data.length & ~3;
  for (; i < end4; i += 4) {
    crc ^= data[i]! | (data[i + 1]! << 8) | (data[i + 2]! << 16) | (data[i + 3]! << 24);
    crc =
      t[768 + (crc & 0xff)]! ^ t[512 + ((crc >>> 8) & 0xff)]! ^ t[256 + ((crc >>> 16) & 0xff)]! ^ t[crc >>> 24]!;
  }
  for (; i < data.length; i++) crc = t[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

async function pipe(data: Blob, transform: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  return new Uint8Array(await new Response(data.stream().pipeThrough(transform)).arrayBuffer());
}

/** 少しずつ作る中身を、作るそばから deflate で圧縮する。圧縮したものと、元の CRC・大きさを返す */
async function deflateChunks(chunks: AsyncIterable<Uint8Array>): Promise<{ body: Uint8Array[]; crc: number; size: number }> {
  const stream = new CompressionStream("deflate-raw");
  const body: Uint8Array[] = [];
  const reader = stream.readable.getReader();
  const reading = (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      body.push(value);
    }
  })();
  const writer = stream.writable.getWriter();
  let crc = 0;
  let size = 0;
  try {
    for await (const chunk of chunks) {
      crc = crc32(chunk, crc);
      size += chunk.length;
      // 圧縮が終わるのを待たずに次を作る（待つのは、圧縮の待ち行列が空くまで）。失敗は close で受け取る
      await writer.ready;
      writer.write(chunk as Uint8Array<ArrayBuffer>).catch(() => {});
    }
    await writer.close();
  } catch (e) {
    await writer.abort(e).catch(() => {});
    await reading.catch(() => {});
    throw e;
  }
  await reading;
  return { body, crc, size };
}

/** MS-DOS 形式の日時（ZIP の項目に書く更新日時） */
function dosDateTime(date: Date): { time: number; day: number } {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    day: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/** ZIP を作る。小さくならない項目は圧縮せずに入れる。中身を1つにつなげず、Blob の部品のまま返す */
/** 進み具合（処理した元の大きさと、全体の大きさ。バイト） */
export type ZipProgress = (done: number, total: number) => void;

export async function writeZip(
  entries: readonly ZipEntryInput[],
  options: { now?: Date; onProgress?: ZipProgress } = {},
): Promise<Blob> {
  const now = options.now ?? new Date();
  // 少しずつ作る項目は大きさが先に分からないので、進み具合には数えない
  const total = entries.reduce((n, e) => n + ("data" in e ? e.data.length : 0), 0);
  let done = 0;
  const encoder = new TextEncoder();
  const { time, day } = dosDateTime(now);
  const parts: BlobPart[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    let crc: number;
    let size: number;
    let body: Uint8Array[];
    let method: number;
    if ("data" in entry) {
      crc = crc32(entry.data);
      size = entry.data.length;
      const deflated = size > 0 ? await pipe(new Blob([entry.data as Uint8Array<ArrayBuffer>]), new CompressionStream("deflate-raw")) : null;
      const useDeflate = deflated !== null && deflated.length < size;
      body = [useDeflate ? deflated : entry.data];
      method = useDeflate ? METHOD_DEFLATE : METHOD_STORE;
    } else {
      ({ body, crc, size } = await deflateChunks(entry.chunks()));
      method = METHOD_DEFLATE;
    }
    const bodyLength = body.reduce((n, b) => n + b.length, 0);
    if (size > MAX_UINT32 || offset + 30 + name.length + bodyLength > MAX_UINT32) {
      throw new ZipError("ファイルが大きすぎて保存できません（4GB まで）。テーブルを分けて保存してください");
    }

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, LOCAL_SIGNATURE, true);
    local.setUint16(4, 20, true); // 読むのに要るバージョン 2.0
    local.setUint16(6, FLAG_UTF8, true);
    local.setUint16(8, method, true);
    local.setUint16(10, time, true);
    local.setUint16(12, day, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, bodyLength, true);
    local.setUint32(22, size, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    parts.push(local.buffer, name as Uint8Array<ArrayBuffer>, ...(body as Uint8Array<ArrayBuffer>[]));

    const header = new Uint8Array(46 + name.length);
    const c = new DataView(header.buffer);
    c.setUint32(0, CENTRAL_SIGNATURE, true);
    c.setUint16(4, 20, true); // 作ったバージョン
    c.setUint16(6, 20, true);
    c.setUint16(8, FLAG_UTF8, true);
    c.setUint16(10, method, true);
    c.setUint16(12, time, true);
    c.setUint16(14, day, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, bodyLength, true);
    c.setUint32(24, size, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    header.set(name, 46);
    central.push(header);
    offset += 30 + name.length + bodyLength;
    if ("data" in entry) {
      done += size;
      options.onProgress?.(done, total);
    }
  }

  if (entries.length > 0xffff) throw new ZipError("ファイルに入れる項目が多すぎます。列やテーブルを減らしてください");
  const centralSize = central.reduce((n, h) => n + h.length, 0);
  if (offset + centralSize > MAX_UINT32) {
    throw new ZipError("ファイルが大きすぎて保存できません（4GB まで）。テーブルを分けて保存してください");
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, END_SIGNATURE, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  parts.push(...(central as Uint8Array<ArrayBuffer>[]), end.buffer);
  return new Blob(parts, { type: "application/zip" });
}

type CentralEntry = { name: string; method: number; crc: number; compressedSize: number; size: number; offset: number };

/** ZIP の中身を、名前で引いて読めるようにする。中身は必要になったときに読む */
export class ZipReader {
  private constructor(
    private readonly blob: Blob,
    private readonly entries: Map<string, CentralEntry>,
  ) {}

  static async open(blob: Blob): Promise<ZipReader> {
    const notZip = () => new ZipError("ZIP の形式になっていません");
    // 終わりの記録は、最後の 22 バイト〜（コメントがあれば最大 64KB 前）にある
    const tailStart = Math.max(0, blob.size - (22 + 0xffff));
    const tail = new Uint8Array(await blob.slice(tailStart).arrayBuffer());
    const tv = new DataView(tail.buffer);
    let endAt = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tv.getUint32(i, true) === END_SIGNATURE) {
        endAt = i;
        break;
      }
    }
    if (endAt < 0) throw notZip();
    const count = tv.getUint16(endAt + 10, true);
    const centralSize = tv.getUint32(endAt + 12, true);
    const centralOffset = tv.getUint32(endAt + 16, true);
    if (count === 0xffff || centralOffset === MAX_UINT32) {
      throw new ZipError("大きすぎる ZIP（ZIP64）には対応していません");
    }
    if (centralOffset + centralSize > blob.size) throw notZip();

    const dir = new Uint8Array(await blob.slice(centralOffset, centralOffset + centralSize).arrayBuffer());
    const dv = new DataView(dir.buffer);
    const decoder = new TextDecoder("utf-8", { fatal: false });
    const entries = new Map<string, CentralEntry>();
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (p + 46 > dir.length || dv.getUint32(p, true) !== CENTRAL_SIGNATURE) throw notZip();
      const flags = dv.getUint16(p + 8, true);
      const nameLength = dv.getUint16(p + 28, true);
      const extraLength = dv.getUint16(p + 30, true);
      const commentLength = dv.getUint16(p + 32, true);
      if (p + 46 + nameLength > dir.length) throw notZip();
      const name = decoder.decode(dir.subarray(p + 46, p + 46 + nameLength));
      if (flags & 1) throw new ZipError(`暗号化された項目は読めません：${name}`);
      entries.set(name, {
        name,
        method: dv.getUint16(p + 10, true),
        crc: dv.getUint32(p + 16, true),
        compressedSize: dv.getUint32(p + 20, true),
        size: dv.getUint32(p + 24, true),
        offset: dv.getUint32(p + 42, true),
      });
      p += 46 + nameLength + extraLength + commentLength;
    }
    return new ZipReader(blob, entries);
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  names(): string[] {
    return [...this.entries.keys()];
  }

  /** 項目の圧縮した大きさ（読み込みの進み具合に使う）。なければ 0 */
  compressedSize(name: string): number {
    return this.entries.get(name)?.compressedSize ?? 0;
  }

  /**
   * 項目の中身を少しずつ読む（xlsx のシートのように、1つのバイト列にすると大きすぎる中身のため）。
   * onCompressed には、読んだ圧縮前のバイト数を渡す。最後に CRC と大きさを確かめ、合わなければ ZipError
   */
  async stream(name: string, onCompressed?: (bytes: number) => void): Promise<ReadableStream<Uint8Array>> {
    const entry = this.entries.get(name);
    if (!entry) throw new ZipError(`項目がありません：${name}`);
    const broken = () => new ZipError(`項目が壊れています：${name}`);
    const header = new DataView(await this.blob.slice(entry.offset, entry.offset + 30).arrayBuffer());
    if (header.byteLength < 30 || header.getUint32(0, true) !== LOCAL_SIGNATURE) throw broken();
    const start = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
    const body = this.blob.slice(start, start + entry.compressedSize);
    if (body.size !== entry.compressedSize) throw broken();
    if (entry.method !== METHOD_STORE && entry.method !== METHOD_DEFLATE) {
      throw new ZipError(`この圧縮方式（${entry.method}）は読めません：${name}`);
    }
    let raw: ReadableStream<Uint8Array> = body.stream();
    if (onCompressed) {
      raw = raw.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            onCompressed(chunk.byteLength);
            controller.enqueue(chunk);
          },
        }),
      );
    }
    const data = entry.method === METHOD_STORE ? raw : raw.pipeThrough(new DecompressionStream("deflate-raw") as unknown as TransformStream<Uint8Array, Uint8Array>);
    let crc = 0;
    let size = 0;
    return data.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          crc = crc32(chunk, crc);
          size += chunk.byteLength;
          controller.enqueue(chunk);
        },
        flush() {
          if (size !== entry.size || crc !== entry.crc) throw broken();
        },
      }),
    );
  }

  /** 項目の中身を読む。CRC と大きさを確かめ、合わなければ ZipError */
  async read(name: string): Promise<Uint8Array> {
    const entry = this.entries.get(name);
    if (!entry) throw new ZipError(`項目がありません：${name}`);
    const broken = () => new ZipError(`項目が壊れています：${name}`);
    const header = new DataView(await this.blob.slice(entry.offset, entry.offset + 30).arrayBuffer());
    if (header.byteLength < 30 || header.getUint32(0, true) !== LOCAL_SIGNATURE) throw broken();
    const start = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
    const body = this.blob.slice(start, start + entry.compressedSize);
    if (body.size !== entry.compressedSize) throw broken();
    let data: Uint8Array;
    if (entry.method === METHOD_STORE) data = new Uint8Array(await body.arrayBuffer());
    else if (entry.method === METHOD_DEFLATE) {
      try {
        data = await pipe(body, new DecompressionStream("deflate-raw"));
      } catch {
        throw broken();
      }
    } else throw new ZipError(`この圧縮方式（${entry.method}）は読めません：${name}`);
    if (data.length !== entry.size || crc32(data) !== entry.crc) throw broken();
    return data;
  }
}
