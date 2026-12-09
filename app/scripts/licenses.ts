// 依存ライブラリとそのライセンスの一覧（npm run licenses）。package-lock.json から、配るアプリに入るもの（実行時）と、
// 開発・テスト・ビルドだけで使うもの（配るものには入らない）に分けて、Markdown の表で出す。
// 情シスなどに「何が入っているか」を聞かれたときに使う。依存ライブラリは増やさない
import { readFileSync } from "node:fs";

export type Dependency = { name: string; version: string; license: string; runtime: boolean };

/** 配るアプリに入ってよいライセンス（実行時）。ここにないものが入ったら、単体テストで止めて確かめる */
export const RUNTIME_LICENSES = ["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "0BSD"];
/** 開発だけで使ってよいライセンス（配るものには入らないので、ファイル単位のコピーレフトの MPL-2.0 も含める） */
export const DEV_LICENSES = [...RUNTIME_LICENSES, "MPL-2.0", "BlueOak-1.0.0", "CC0-1.0", "CC-BY-4.0", "Python-2.0"];

export function dependencies(lock: { packages: Record<string, { version?: string; license?: string; dev?: boolean }> }): Dependency[] {
  return Object.entries(lock.packages)
    .filter(([path]) => path.startsWith("node_modules/"))
    .map(([path, info]) => ({
      name: path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length),
      version: info.version ?? "",
      license: info.license ?? "（書かれていない）",
      runtime: !info.dev,
    }))
    .sort((a, b) => Number(b.runtime) - Number(a.runtime) || a.name.localeCompare(b.name));
}

export function toMarkdown(deps: readonly Dependency[]): string {
  const table = (rows: readonly Dependency[]) =>
    ["| ライブラリ | 版 | ライセンス |", "| --- | --- | --- |", ...rows.map((d) => `| ${d.name} | ${d.version} | ${d.license} |`)].join("\n");
  const runtime = deps.filter((d) => d.runtime);
  const dev = deps.filter((d) => !d.runtime);
  const counts = new Map<string, number>();
  for (const d of dev) counts.set(d.license, (counts.get(d.license) ?? 0) + 1);
  return [
    "# INOSHIKA の依存ライブラリ",
    "",
    `## 配るアプリに入るもの（${runtime.length}個）`,
    "",
    "このほかに、フォントの Noto Sans Mono（SIL Open Font License 1.1）が入っています。ライセンスの全文は、アプリの licenses.txt にあります。",
    "",
    table(runtime),
    "",
    `## 開発・テスト・ビルドだけで使うもの（${dev.length}個。配るアプリには入りません）`,
    "",
    [...counts].sort((a, b) => b[1] - a[1]).map(([license, n]) => `${license} ${n}個`).join("、"),
    "",
    table(dev),
    "",
  ].join("\n");
}

if (import.meta.main) {
  process.stdout.write(toMarkdown(dependencies(JSON.parse(readFileSync("package-lock.json", "utf8")))));
}
