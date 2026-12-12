import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEV_LICENSES, RUNTIME_LICENSES, dependencies, toMarkdown } from "../../scripts/licenses";

// 依存ライブラリとライセンス（npm run licenses）。配るアプリに入るものが変わったら、docs/enterprise.html・NOTICE・SECURITY.md を直す合図
const deps = dependencies(JSON.parse(readFileSync("package-lock.json", "utf8")));

describe("licenses", () => {
  it("配るアプリに入るのは React の3つだけ（変わったら、docs/enterprise.html・NOTICE・.github/SECURITY.md も直す）", () => {
    expect(deps.filter((d) => d.runtime).map((d) => d.name)).toEqual(["react", "react-dom", "scheduler"]);
  });

  it("ライセンスは決めた中のもの（実行時はコピーレフトなし）", () => {
    for (const d of deps) expect(d.runtime ? RUNTIME_LICENSES : DEV_LICENSES, `${d.name} ${d.license}`).toContain(d.license);
  });

  it("一覧は、実行時と開発だけに分けて Markdown の表にする", () => {
    const md = toMarkdown([
      { name: "a", version: "1.0.0", license: "MIT", runtime: true },
      { name: "b", version: "2.0.0", license: "MPL-2.0", runtime: false },
    ]);
    expect(md).toContain("## 配るアプリに入るもの（1個）");
    expect(md).toContain("| a | 1.0.0 | MIT |");
    expect(md).toContain("## 開発・テスト・ビルドだけで使うもの（1個。配るアプリには入りません）");
    expect(md).toContain("MPL-2.0 1個");
  });
});
