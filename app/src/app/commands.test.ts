import { describe, expect, it } from "vitest";
import { searchCommands, type Command } from "./commands";

const command = (id: string, label: string, keywords?: string): Command => ({ id, group: "編集", label, ...(keywords && { keywords }), run: () => {} });

describe("searchCommands", () => {
  const commands = [
    command("undo", "元に戻す：デコード"),
    command("paste", "貼り付け", "ペースト デコードしない"),
    command("decodeUrls", "デコード", "URL 読める形に戻す"),
    command("decodeAll", "デコードをすべて"),
  ];

  it("名前がそのまま合う → 名前がその言葉で始まる → 名前に入っている → キーワードだけ、の順に並べる", () => {
    expect(searchCommands(commands, "デコード").map((c) => c.id)).toEqual(["decodeUrls", "decodeAll", "undo", "paste"]);
  });

  it("キーワードだけに合うものも出す。言葉がなければ元の順のまま", () => {
    expect(searchCommands(commands, "読める形").map((c) => c.id)).toEqual(["decodeUrls"]);
    expect(searchCommands(commands, "").map((c) => c.id)).toEqual(["undo", "paste", "decodeUrls", "decodeAll"]);
  });
});
