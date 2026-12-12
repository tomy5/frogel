import { describe, expect, it } from "vitest";
import { bookChoices, nodeMajor, rememberBook, RECENT_LIMIT } from "./bookPicker";

const key = (p: string) => p.replace(/^\/link/, "/real");

describe("マクロを動かすブックの一覧", () => {
  it("このマクロで前に使ったもの → 前に使ったもの（新しい順）→ 同じフォルダ、の順に、同じファイルは1回だけ出す", () => {
    const choices = bookChoices({
      lastForMacro: "/real/b.frogel",
      recent: ["/real/a.frogel", "/link/b.frogel", "/real/c.frogel"],
      folder: ["/real/c.frogel", "/real/d.frogel"],
      exists: () => true,
      key,
    });
    expect(choices).toEqual([
      { path: "/real/b.frogel", group: "last" },
      { path: "/real/a.frogel", group: "recent" },
      { path: "/real/c.frogel", group: "recent" },
      { path: "/real/d.frogel", group: "folder" },
    ]);
  });

  it("もうないファイルは出さない。前に使ったものがなければ、同じフォルダのものだけ", () => {
    const choices = bookChoices({
      lastForMacro: "/real/gone.frogel",
      recent: ["/real/gone.frogel"],
      folder: ["/real/x.frogel"],
      exists: (p) => !p.includes("gone"),
      key,
    });
    expect(choices).toEqual([{ path: "/real/x.frogel", group: "folder" }]);
  });

  it("使ったブックを先頭に入れ直し、同じものは1つにして、決めた数まで覚える", () => {
    expect(rememberBook(["/real/a.frogel", "/real/b.frogel"], "/link/b.frogel", key)).toEqual(["/link/b.frogel", "/real/a.frogel"]);
    const many = Array.from({ length: RECENT_LIMIT + 3 }, (_, i) => `/real/${i}.frogel`);
    expect(rememberBook(many, "/real/new.frogel", key)).toHaveLength(RECENT_LIMIT);
  });

  it("Node の版を読む", () => {
    expect(nodeMajor("v26.13.1\n")).toBe(26);
    expect(nodeMajor("v24.0.0")).toBe(24);
    expect(nodeMajor("nothing")).toBeNull();
  });
});
