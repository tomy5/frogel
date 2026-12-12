import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { backupOf, dropBackup, hasBackup, restoreBackup } from "./backup";

describe("動かす前の写し", () => {
  let dir: string;
  let book: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "frogel-backup-test-"));
    book = join(dir, "売上.frogel");
    writeFileSync(book, "今");
    writeFileSync(backupOf(book), "前");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("元に戻すと、ブックは動かす前の中身になり、写しはなくなる", () => {
    expect(hasBackup(book)).toBe(true);
    restoreBackup(book);
    expect(readFileSync(book, "utf-8")).toBe("前");
    expect(readdirSync(dir)).toEqual(["売上.frogel"]);
    expect(hasBackup(book)).toBe(false);
  });

  it("今の状態から続けるときは、ブックを変えずに写しだけを消す", () => {
    dropBackup(book);
    expect(readFileSync(book, "utf-8")).toBe("今");
    expect(readdirSync(dir)).toEqual(["売上.frogel"]);
  });
});
