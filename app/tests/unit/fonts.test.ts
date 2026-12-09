import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FONT_FAMILY, MONO_FAMILY } from "../../src/grid/theme";

// CLAUDE.md の約束：フォントは src/grid/theme.ts と src/app/app.css で揃える
const css = readFileSync(join(import.meta.dirname, "../../src/app/app.css"), "utf8");

function block(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} が app.css にない`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("}", start));
}

describe("フォント", () => {
  it("画面全体はグリッドの見出しと同じフォント", () => {
    expect(block(":root")).toContain(`font-family: ${FONT_FAMILY};`);
  });

  it("等幅のフォントの指定（--mono-font）はセルと同じ。セルの入力欄はそれを使う", () => {
    expect(block(":root")).toContain(`--mono-font: ${MONO_FAMILY};`);
    expect(block(".cell-editor")).toContain("font: 13px var(--mono-font);");
  });

  it("アプリに入れた Noto Sans Mono を、等幅のフォントの先頭に置く", () => {
    expect(MONO_FAMILY.startsWith('"Noto Sans Mono"')).toBe(true);
    expect(css).toContain('font-family: "Noto Sans Mono";');
    expect(css).toContain('url("/fonts/NotoSansMono-latin.woff2")');
  });
});
