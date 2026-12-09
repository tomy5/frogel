import { describe, expect, it } from "vitest";
import { matchesQuery, type Command } from "./commands";
import { formatShortcut, matchesShortcut, SHORTCUTS } from "./shortcuts";

const key = (code: string, opts: { meta?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean; key?: string } = {}) => ({
  code,
  key: opts.key ?? code,
  metaKey: !!opts.meta,
  ctrlKey: !!opts.ctrl,
  altKey: !!opts.alt,
  shiftKey: !!opts.shift,
});

describe("matchesShortcut", () => {
  it("Mac は ⌘、Windows は Ctrl を見る", () => {
    expect(matchesShortcut(key("KeyS", { meta: true }), SHORTCUTS.save, true)).toBe(true);
    expect(matchesShortcut(key("KeyS", { ctrl: true }), SHORTCUTS.save, true)).toBe(false);
    expect(matchesShortcut(key("KeyS", { ctrl: true }), SHORTCUTS.save, false)).toBe(true);
    expect(matchesShortcut(key("KeyS", { meta: true }), SHORTCUTS.save, false)).toBe(false);
  });

  it("修飾キーが多くても少なくても合わない", () => {
    expect(matchesShortcut(key("KeyS", { meta: true, shift: true }), SHORTCUTS.save, true)).toBe(false);
    expect(matchesShortcut(key("KeyS", { meta: true, shift: true }), SHORTCUTS.saveAs, true)).toBe(true);
    expect(matchesShortcut(key("KeyS", { meta: true, alt: true }), SHORTCUTS.download, true)).toBe(true);
    expect(matchesShortcut(key("KeyG", { meta: true }), SHORTCUTS.addRows, true)).toBe(false);
  });

  it("⌥ で文字が変わっても、キーの位置（code）で合う", () => {
    expect(matchesShortcut(key("KeyG", { meta: true, alt: true, key: "©" }), SHORTCUTS.addRows, true)).toBe(true);
  });

  it("矢印は key で合う。拡大は ＋ のキーのどれでもよい", () => {
    expect(matchesShortcut(key("ArrowDown", { meta: true, alt: true }), SHORTCUTS.nextTable, true)).toBe(true);
    expect(matchesShortcut(key("Semicolon", { meta: true }), SHORTCUTS.zoomIn, true)).toBe(true);
    expect(matchesShortcut(key("NumpadAdd", { ctrl: true }), SHORTCUTS.zoomIn, false)).toBe(true);
  });

  it("今の日時は「:」の文字で合う（日本語キーボードの「:」のキーでも、英語キーボードの Shift+; でも）。拡大とは重ならない", () => {
    // 日本語キーボード：「:」は1つのキー（位置は Quote）
    expect(matchesShortcut(key("Quote", { meta: true, key: ":" }), SHORTCUTS.insertNow, true)).toBe(true);
    expect(matchesShortcut(key("Quote", { ctrl: true, key: ":" }), SHORTCUTS.insertNow, false)).toBe(true);
    // 英語キーボード：Shift+;
    expect(matchesShortcut(key("Semicolon", { meta: true, shift: true, key: ":" }), SHORTCUTS.insertNow, true)).toBe(true);
    expect(matchesShortcut(key("Semicolon", { meta: true, shift: true, key: ":" }), SHORTCUTS.zoomIn, true)).toBe(false);
    // ⌘; は拡大のまま。⌥ を足すと今日の日付
    expect(matchesShortcut(key("Semicolon", { meta: true, key: ";" }), SHORTCUTS.insertNow, true)).toBe(false);
    expect(matchesShortcut(key("Semicolon", { meta: true, alt: true, key: "…" }), SHORTCUTS.insertToday, true)).toBe(true);
    // Mac では control キーではない
    expect(matchesShortcut(key("Quote", { ctrl: true, key: ":" }), SHORTCUTS.insertNow, true)).toBe(false);
    expect(formatShortcut(SHORTCUTS.insertNow, true)).toBe("⌘:");
    expect(formatShortcut(SHORTCUTS.insertNow, false)).toBe("Ctrl+:");
  });

  it("やり直すは Windows では Ctrl+Y でもよい。Mac では ⌘Y は使わない", () => {
    expect(matchesShortcut(key("KeyY", { ctrl: true }), SHORTCUTS.redo, false)).toBe(true);
    expect(matchesShortcut(key("KeyZ", { ctrl: true, shift: true }), SHORTCUTS.redo, false)).toBe(true);
    expect(matchesShortcut(key("KeyY", { meta: true }), SHORTCUTS.redo, true)).toBe(false);
  });
});

describe("formatShortcut", () => {
  it("Mac は記号を ⇧⌥⌘ の順に並べる", () => {
    expect(formatShortcut(SHORTCUTS.save, true)).toBe("⌘S");
    expect(formatShortcut(SHORTCUTS.deleteRows, true)).toBe("⇧⌥⌘G");
    expect(formatShortcut(SHORTCUTS.nextTable, true)).toBe("⌥⌘↓");
    expect(formatShortcut(SHORTCUTS.zoomIn, true)).toBe("⌘+");
    expect(formatShortcut(SHORTCUTS.zoomReset, true)).toBe("⌘0");
  });

  it("Windows は Ctrl+Alt+Shift+キー。Windows だけのキーがあればそれを出す", () => {
    expect(formatShortcut(SHORTCUTS.deleteRows, false)).toBe("Ctrl+Alt+Shift+G");
    expect(formatShortcut(SHORTCUTS.zoomOut, false)).toBe("Ctrl+-");
    expect(formatShortcut(SHORTCUTS.redo, false)).toBe("Ctrl+Y");
    expect(formatShortcut(SHORTCUTS.redo, true)).toBe("⇧⌘Z");
  });

  it("同じ押し方を2つの操作に割り当てていない", () => {
    const seen = new Map<string, string>();
    for (const [id, s] of Object.entries(SHORTCUTS)) {
      for (const k of s.keys) {
        const sig = `${s.mod}-${"alt" in s && s.alt}-${"shift" in s && s.shift}-${k}`;
        expect(seen.get(sig), `${id} と ${seen.get(sig)}`).toBeUndefined();
        seen.set(sig, id);
      }
    }
  });
});

describe("matchesQuery", () => {
  const command: Command = { id: "addRows", group: "行", label: "下に行を追加", keywords: "ふやす insert", run: () => {} };

  it("空なら全部に合う", () => {
    expect(matchesQuery(command, "")).toBe(true);
    expect(matchesQuery(command, "   ")).toBe(true);
  });

  it("空白で区切った言葉がすべて、まとまり・名前・探す言葉のどこかに含まれれば合う", () => {
    expect(matchesQuery(command, "行を追加")).toBe(true);
    expect(matchesQuery(command, "行 ふやす")).toBe(true);
    expect(matchesQuery(command, "行 削除")).toBe(false);
  });

  it("全角・半角と大文字・小文字を区別しない", () => {
    expect(matchesQuery(command, "ＩＮＳＥＲＴ")).toBe(true);
    expect(matchesQuery(command, "Insert")).toBe(true);
  });
});
