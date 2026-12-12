import { describe, expect, it } from "vitest";
import { ZipError, ZipReader, crc32, writeZip, writeZipSync } from "./zip";

const text = (s: string) => new TextEncoder().encode(s);

describe("crc32", () => {
  it("決まった値になる", () => {
    expect(crc32(text("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
    // 4 バイトずつの処理と、端の 1 バイトずつの処理がつながる
    expect(crc32(text("The quick brown fox jumps over the lazy dog"))).toBe(0x414fa339);
  });

  it("前の部分の CRC を渡すと、つなげた全体の CRC になる", () => {
    expect(crc32(text("56789"), crc32(text("1234")))).toBe(0xcbf43926);
  });
});

describe("writeZip / ZipReader", () => {
  it("少しずつ作る項目は、作るそばから圧縮して入れ、読み戻せる", async () => {
    async function* parts() {
      for (let i = 0; i < 50; i++) yield text(`<row r="${i}">${"あ".repeat(1000)}</row>`);
    }
    const zip = await writeZip([{ name: "a.txt", data: text("前") }, { name: "sheet.xml", chunks: parts }]);
    const reader = await ZipReader.open(zip);
    const expected = Array.from({ length: 50 }, (_, i) => `<row r="${i}">${"あ".repeat(1000)}</row>`).join("");
    expect(new TextDecoder().decode(await reader.read("sheet.xml"))).toBe(expected);
    expect(new TextDecoder().decode(await reader.read("a.txt"))).toBe("前");
  });

  it("少しずつ作る途中で失敗したら、その理由のまま止める", async () => {
    async function* parts() {
      yield text("a");
      throw new Error("作れません");
    }
    await expect(writeZip([{ name: "x", chunks: parts }])).rejects.toThrow("作れません");
  });

  it("書いた項目を名前で読み戻せる。縮む項目は圧縮し、縮まない項目はそのまま入れる", async () => {
    const repeated = new Uint8Array(100_000).fill(7);
    const random = crypto.getRandomValues(new Uint8Array(1000));
    const zip = await writeZip([
      { name: "manifest.json", data: text('{"a":1}') },
      { name: "columns/t1/c1.bin", data: repeated },
      { name: "columns/t1/日本語.bin", data: random },
      { name: "empty", data: new Uint8Array(0) },
    ]);
    expect(zip.size).toBeLessThan(repeated.length / 10);
    const reader = await ZipReader.open(zip);
    expect(reader.names()).toEqual(["manifest.json", "columns/t1/c1.bin", "columns/t1/日本語.bin", "empty"]);
    expect(new TextDecoder().decode(await reader.read("manifest.json"))).toBe('{"a":1}');
    expect(await reader.read("columns/t1/c1.bin")).toEqual(repeated);
    expect(await reader.read("columns/t1/日本語.bin")).toEqual(random);
    expect((await reader.read("empty")).length).toBe(0);
    await expect(reader.read("ない")).rejects.toThrow("項目がありません：ない");
  });

  it("書くあいだ、処理した元の大きさを知らせる", async () => {
    const seen: [number, number][] = [];
    await writeZip(
      [
        { name: "a", data: new Uint8Array(300) },
        { name: "b", data: new Uint8Array(700) },
      ],
      { onProgress: (done, total) => seen.push([done, total]) },
    );
    expect(seen).toEqual([
      [300, 1000],
      [1000, 1000],
    ]);
  });

  it("ZIP でないものや、中身が壊れたものは理由つきで断る", async () => {
    await expect(ZipReader.open(new Blob(["名前,金額\n東京,1\n"]))).rejects.toThrow(ZipError);
    const zip = new Uint8Array(await (await writeZip([{ name: "a", data: new Uint8Array(5000).fill(1) }])).arrayBuffer());
    // 圧縮した中身の途中を書き換える
    zip[40] = zip[40]! ^ 0xff;
    const reader = await ZipReader.open(new Blob([zip]));
    await expect(reader.read("a")).rejects.toThrow("項目が壊れています：a");
  });
});

describe("writeZipSync（待たずに作る）", () => {
  const entries = [
    { name: "manifest.json", data: text('{"a":1}') },
    { name: "rows.bin", data: new Uint8Array(50_000).fill(3) },
    { name: "empty", data: new Uint8Array(0) },
  ];

  it("圧縮せずに入れたものを、今の読み込みで読み戻せる", async () => {
    const reader = await ZipReader.open(new Blob([writeZipSync(entries)]));
    expect(reader.names()).toEqual(["manifest.json", "rows.bin", "empty"]);
    expect(new TextDecoder().decode(await reader.read("manifest.json"))).toBe('{"a":1}');
    expect(await reader.read("rows.bin")).toEqual(entries[1]!.data);
    expect((await reader.read("empty")).length).toBe(0);
  });

  it("deflate を渡すと縮む項目を圧縮し、読み戻せる。中身は writeZip と同じものになる", async () => {
    const now = new Date(2026, 11, 12, 9, 30, 0);
    // 待たずに圧縮するもの（Node の zlib など）の代わりに、先にブラウザ標準の deflate で作っておいたものを返す
    const deflated = new Map<Uint8Array, Uint8Array>();
    for (const e of entries) {
      const stream = new Blob([e.data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream("deflate-raw"));
      deflated.set(e.data, new Uint8Array(await new Response(stream).arrayBuffer()));
    }
    const packed = writeZipSync(entries, { now, deflate: (d) => deflated.get(d)! });
    const stored = writeZipSync(entries, { now });
    expect(packed.length).toBeLessThan(stored.length);
    const reader = await ZipReader.open(new Blob([packed]));
    expect(await reader.read("rows.bin")).toEqual(entries[1]!.data);
    // 圧縮しないときの並びは、writeZip で縮まない項目を入れたときと同じ形
    const plain = [{ name: "x.bin", data: new Uint8Array([1, 2, 3]) }];
    expect(writeZipSync(plain, { now })).toEqual(new Uint8Array(await (await writeZip(plain, { now })).arrayBuffer()));
  });
});
