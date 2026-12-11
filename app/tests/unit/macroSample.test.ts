import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readFrogelInto, writeFrogel } from "../../src/engine/file/frogel";
import { defaultContext } from "../../src/engine/types/values";
import { Workbook } from "../../src/engine/workbook";
import { bookDts, frogelDts, packageJson, tsconfigJson } from "../../src/macro/frogelTypes";
import { buildMacroSampleBook, MACRO_SAMPLE_BOOK, MACRO_SAMPLE_DIR } from "../../scripts/macroSample";

// マクロのサンプル（samples/macros/）の例のブックと型定義が、今の版で開けて、今の API と合っているかを確かめる。
// WRITE_SAMPLES=1 のとき（npm run samples）は、scripts/macroSample.ts から作り直して書き出す。
// マクロが思ったとおりに動くかは tests/unit/macro-cli.test.ts で確かめる

const dir = fileURLToPath(new URL(`../../../samples/${MACRO_SAMPLE_DIR}/`, import.meta.url));

/** 例のブックから作るファイル（ブック・型定義・設定） */
const generated = (wb: Workbook): Record<string, string> => ({
  "frogel.d.ts": frogelDts(),
  "book.d.ts": bookDts(wb),
  "tsconfig.json": tsconfigJson(),
  "package.json": packageJson(),
});

const tableRows = (wb: Workbook) => wb.tables.map((t) => ({ name: t.name, columns: t.columns.map((c) => [c.meta.name, c.meta.type]), rows: t.readRows(0, t.rowCount) }));

describe("マクロのサンプル", () => {
  it.runIf(process.env.WRITE_SAMPLES)("作り直して書き出す", async () => {
    const wb = buildMacroSampleBook();
    const blob = await writeFrogel(wb, { now: new Date(2026, 11, 12, 9, 0, 0) });
    await writeFile(join(dir, MACRO_SAMPLE_BOOK), new Uint8Array(await blob.arrayBuffer()));
    for (const [name, content] of Object.entries(generated(wb))) await writeFile(join(dir, name), content);
  });

  it("例のブックは今の版で開けて、作るときの中身と同じになる", async () => {
    const opened = new Workbook(defaultContext);
    await readFrogelInto(opened, new Blob([await readFile(join(dir, MACRO_SAMPLE_BOOK))]));
    opened.recalc();
    expect(tableRows(opened)).toEqual(tableRows(buildMacroSampleBook()));
  });

  it("型定義と設定のファイルは、今のブックと API から作ったものと同じ", async () => {
    for (const [name, content] of Object.entries(generated(buildMacroSampleBook()))) {
      expect(await readFile(join(dir, name), "utf-8"), name).toBe(content);
    }
  });
});
