import { describe, expect, it } from "vitest";
import { ZipReader } from "../../src/engine/file/zip";
import { appFiles, zip } from "../../scripts/package";

// 社内のサーバーに置く zip（npm run package）
describe("package", () => {
  it("アプリのファイルだけを入れる。紹介ページ・写真・動画・サンプルと .map は入れない", () => {
    expect(appFiles(["sw.js", "about/index.html", "assets/index.js", "assets/index.js.map", "images/a.png", "videos/a.mp4", "samples/a.csv", "fonts/a.woff2", "index.html"])).toEqual([
      "assets/index.js",
      "fonts/a.woff2",
      "index.html",
      "sw.js",
    ]);
  });

  it("作った ZIP を読み戻すと、名前（日本語も）と中身が同じ", async () => {
    const big = new TextEncoder().encode("猪鹿".repeat(1000));
    const small = new Uint8Array([1, 2, 3]);
    const data = zip([
      { name: "inoshika/index.html", data: big },
      { name: "inoshika/置き方.txt", data: small },
    ]);
    const reader = await ZipReader.open(new Blob([data as Uint8Array<ArrayBuffer>]));
    expect(await reader.read("inoshika/index.html")).toEqual(big);
    expect(await reader.read("inoshika/置き方.txt")).toEqual(small);
  });
});
