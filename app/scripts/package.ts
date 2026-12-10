// 社内のサーバーに置くための zip（npm run package）を作る。ビルドした dist/ のうち、アプリのファイルだけを
// inoshika/ のフォルダに入れ、LICENSE・NOTICE と置き方の短い説明（README.txt）を添える。
// 紹介ページ・説明書・写真・動画・サンプル（about/・docs/・images/・videos/・samples/）は公開の場所（GitHub Pages）のためのものなので入れない。
// 作ったものは app/release/inoshika-<版>.zip。依存ライブラリを増やさないよう、ZIP は Node の zlib（deflate・crc32）で自前で書く
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

/** 公開の場所のためだけのもの（zip に入れない） */
export const SITE_ONLY = ["about/", "docs/", "images/", "videos/", "samples/"];

/** zip に入れる dist/ のファイル（dist/ からの場所。/ 区切り、名前の順） */
export function appFiles(all: readonly string[]): string[] {
  return all.filter((file) => !SITE_ONLY.some((dir) => file.startsWith(dir)) && !file.endsWith(".map")).sort();
}

export const README = `INOSHIKA
========

[日本語]
このフォルダ（inoshika/）の中身を、そのまま社内の Web サーバーに置いてください。
置く場所のパスは自由です（例：https://intra.example.co.jp/tools/inoshika/）。

- HTTPS で配ってください。HTTP では、アプリとしてのインストール・ネットにつながらないときの起動・
  手元のファイルへの上書き保存（Chrome・Edge）が使えません（ダウンロードでの保存だけになります）
- 拡張子ごとの Content-Type：.js は text/javascript、.webmanifest は application/manifest+json、
  .woff2 は font/woff2、.svg は image/svg+xml（ほかはふつうの設定で足ります）
- 更新するときは、フォルダの中身をすべて入れ替えてください（古いファイルは消してかまいません）
- アプリは、置いた場所以外へ通信しません。データはサーバーにも送りません
- くわしい手順：説明書 https://tomy5.github.io/inoshika/docs/#screens-intranet

[English]
Put the contents of this folder (inoshika/) on your internal web server as they are.
Any path works (e.g. https://intra.example.co.jp/tools/inoshika/).

- Serve it over HTTPS. Over plain HTTP, installing as an app, starting offline, and saving
  over a local file (Chrome, Edge) are not available (saving falls back to downloads).
- Content-Type by extension: .js text/javascript, .webmanifest application/manifest+json,
  .woff2 font/woff2, .svg image/svg+xml (defaults are fine for the rest).
- To update, replace the whole folder contents (old files can be deleted).
- The app talks only to the place it is served from. No data is sent to any server.
- Details (Japanese): https://tomy5.github.io/inoshika/docs/#screens-intranet

License: Apache License 2.0 (see LICENSE and NOTICE).
`;

/** ZIP を作る（UTF-8 の名前。小さくならないものは圧縮しない） */
export function zip(entries: readonly { name: string; data: Uint8Array }[], now = new Date()): Uint8Array {
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  const day = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = new TextEncoder().encode(entry.name);
    const deflated = deflateRawSync(entry.data);
    const store = deflated.length >= entry.data.length;
    const body = store ? entry.data : deflated;
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // 名前は UTF-8
    local.writeUInt16LE(store ? 0 : 8, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, body);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0800, 8);
    header.writeUInt16LE(store ? 0 : 8, 10);
    header.writeUInt16LE(time, 12);
    header.writeUInt16LE(day, 14);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(body.length, 20);
    header.writeUInt32LE(entry.data.length, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(offset, 42);
    central.push(header, name);
    offset += 30 + name.length + body.length;
  }
  const centralSize = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}

function main(): void {
  const version = (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;
  const all = (readdirSync("dist", { recursive: true }) as string[]).map((f) => f.split(sep).join("/")).filter((f) => statSync(join("dist", f)).isFile());
  if (!all.includes("index.html")) throw new Error("dist/index.html がありません。先に npm run build を流してください");
  const entries = [
    ...appFiles(all).map((file) => ({ name: `inoshika/${file}`, data: readFileSync(join("dist", file)) })),
    { name: "inoshika/LICENSE", data: readFileSync("../LICENSE") },
    { name: "inoshika/NOTICE", data: readFileSync("../NOTICE") },
    { name: "inoshika/README.txt", data: new TextEncoder().encode(README) },
  ];
  mkdirSync("release", { recursive: true });
  const out = `release/inoshika-${version}.zip`;
  const data = zip(entries);
  writeFileSync(out, data);
  console.log(`${out}（${entries.length}個のファイル、${(data.length / 1024 / 1024).toFixed(1)}MB）を作りました`);
}

if (import.meta.main) {
  try {
    main();
  } catch (e) {
    console.error(`zip を作れませんでした：${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
