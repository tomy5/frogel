import { describe, expect, it } from "vitest";
import { MAX_TEXT_LENGTH, graphemeCount, textOverLimit, textTooLongMessage, truncateText } from "./textLimit";

describe("テキストの文字数の上限", () => {
  it("見た目の1文字で数える（家族の絵文字・国旗・濁点の合成も1文字）", () => {
    expect(graphemeCount("👨‍👩‍👧")).toBe(1);
    expect(graphemeCount("🇯🇵a")).toBe(2);
    expect(graphemeCount("が")).toBe(1);
    expect(graphemeCount("")).toBe(0);
  });

  it("上限ちょうどは入り、1字でも超えれば文字数を返す。length が上限を超えても、見た目の文字数が上限以下なら入る", () => {
    expect(textOverLimit("あ".repeat(MAX_TEXT_LENGTH))).toBeNull();
    expect(textOverLimit("あ".repeat(MAX_TEXT_LENGTH + 1))).toBe(MAX_TEXT_LENGTH + 1);
    // 絵文字1つは length 8。10万個なら length は80万だが、10万字
    expect(textOverLimit("👨‍👩‍👧".repeat(MAX_TEXT_LENGTH))).toBeNull();
    expect(textOverLimit("👨‍👩‍👧".repeat(MAX_TEXT_LENGTH + 2))).toBe(MAX_TEXT_LENGTH + 2);
  });

  it("切り詰めると上限の文字数になり、見た目の1文字の途中では切らない", () => {
    const cut = truncateText("👨‍👩‍👧".repeat(MAX_TEXT_LENGTH + 5));
    expect(graphemeCount(cut)).toBe(MAX_TEXT_LENGTH);
    expect(cut.endsWith("👨‍👩‍👧")).toBe(true);
    expect(truncateText("短い")).toBe("短い");
  });

  it("理由の文には上限と今の文字数を出す", () => {
    expect(textTooLongMessage(123456)).toBe("1セルに入るのは100,000字までです（今は123,456字）");
  });
});
