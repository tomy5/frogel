import { describe, expect, it } from "vitest";
import { History, HISTORY_LIMIT } from "./history";

function counter() {
  const state = { value: 0 };
  const add = (n: number) => ({
    label: `+${n}`,
    undo: () => (state.value -= n),
    redo: () => (state.value += n),
  });
  return { state, add };
}

describe("History", () => {
  it("戻すとやり直すを順にたどる", () => {
    const h = new History();
    const { state, add } = counter();
    for (const n of [1, 2, 3]) {
      state.value += n;
      h.push(add(n));
    }
    expect(h.undoLabel).toBe("+3");
    h.undo();
    h.undo();
    expect(state.value).toBe(1);
    expect(h.redoLabel).toBe("+2");
    h.redo();
    expect(state.value).toBe(3);
  });

  it("新しい操作をすると、やり直しの記録は消える", () => {
    const h = new History();
    const { state, add } = counter();
    state.value += 1;
    h.push(add(1));
    h.undo();
    state.value += 5;
    h.push(add(5));
    expect(h.redoLabel).toBeNull();
    expect(h.redo()).toBeNull();
    expect(state.value).toBe(5);
  });

  it(`記録は ${HISTORY_LIMIT} 件まで`, () => {
    const h = new History();
    const { add } = counter();
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) h.push(add(1));
    let n = 0;
    while (h.undo()) n++;
    expect(n).toBe(HISTORY_LIMIT);
  });

  it("記録がなければ何もしない", () => {
    const h = new History();
    expect(h.undo()).toBeNull();
    expect(h.undoLabel).toBeNull();
  });
});
