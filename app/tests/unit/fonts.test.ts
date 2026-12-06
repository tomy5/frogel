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

  it("セルの入力欄はセルと同じ等幅のフォント", () => {
    expect(block(".cell-editor")).toContain(`font: 13px ${MONO_FAMILY};`);
  });
});
