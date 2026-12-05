import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// CLAUDE.md の約束：src/engine は Web Worker で動くので、React や画面側のコードを import しない
const ENGINE_DIR = join(import.meta.dirname, "../../src/engine");
// 保存（src/engine/persist）は Worker の中で動くので、engine の一部として import してよい
const FORBIDDEN = [/^react(-dom)?(\/|$)/, /^(\.\.\/)+(app|grid)(\/|$)/];

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return listSourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

function importSpecifiers(source: string): string[] {
  const pattern = /(?:import|export)[^'"]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;
  return [...source.matchAll(pattern)].map((m) => m[1] ?? m[2] ?? "");
}

describe("src/engine の依存", () => {
  it("React や画面側のモジュールを import していない", () => {
    const violations = listSourceFiles(ENGINE_DIR).flatMap((file) =>
      importSpecifiers(readFileSync(file, "utf8"))
        .filter((spec) => FORBIDDEN.some((re) => re.test(spec)))
        .map((spec) => `${relative(ENGINE_DIR, file)}: ${spec}`),
    );
    expect(violations).toEqual([]);
  });
});
