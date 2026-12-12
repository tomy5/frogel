import { describe, expect, it } from "vitest";
import { ZipReader } from "../engine/file/zip";
import { buildVsix } from "./vsix";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("VS Code 拡張の .vsix", () => {
  const vsix = buildVsix("1.2.3", {
    "extension.cjs": bytes("本体"),
    "frogel.js": bytes("コマンド"),
    "icon.png": bytes("絵"),
    "LICENSE.txt": bytes("ライセンス"),
    "NOTICE.txt": bytes("NOTICE"),
  });
  const open = () => ZipReader.open(new Blob([vsix]));
  const read = async (name: string) => new TextDecoder().decode(await (await open()).read(name));

  it("拡張のファイルは extension/ の下に入り、説明が指すファイルと拡張の本体はすべて中にある", async () => {
    const names = (await open()).names();
    const manifest = await read("extension.vsixmanifest");
    const paths = [...manifest.matchAll(/Path="([^"]+)"/g)].map((m) => m[1]!);
    expect(paths.length).toBe(4);
    for (const path of paths) expect(names).toContain(path);
    const pkg = JSON.parse(await read("extension/package.json")) as { main: string; icon: string };
    expect(names).toContain(`extension/${pkg.main.replace("./", "")}`);
    expect(names).toContain(`extension/${pkg.icon}`);
    expect(await read("extension/extension.cjs")).toBe("本体");
  });

  it("版・名前・出す人は、拡張の宣言と同じ", async () => {
    const pkg = JSON.parse(await read("extension/package.json")) as { name: string; version: string; publisher: string };
    expect(pkg.version).toBe("1.2.3");
    expect(await read("extension.vsixmanifest")).toContain(`Id="${pkg.name}" Version="${pkg.version}" Publisher="${pkg.publisher}"`);
  });

  it("中のファイルの拡張子は、すべて種類の一覧にある", async () => {
    const types = await read("[Content_Types].xml");
    for (const name of (await open()).names()) {
      if (name !== "[Content_Types].xml") expect(types, name).toContain(`Extension="${name.slice(name.lastIndexOf("."))}"`);
    }
  });
});
