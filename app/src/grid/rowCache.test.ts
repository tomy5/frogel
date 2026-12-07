import { describe, expect, it, vi } from "vitest";
import { RowCache, type FetchRows, type RowBlock } from "./rowCache";

/** row 行目の値が "r{row}" になる、1列のテーブル */
function fakeFetch(): FetchRows & { calls: number[] } {
  const calls: number[] = [];
  const fn = (async (start: number, count: number) => {
    calls.push(start);
    return { columns: [Array.from({ length: count }, (_, i) => `r${start + i}`)] };
  }) as FetchRows & { calls: number[] };
  fn.calls = calls;
  return fn;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("RowCache", () => {
  it("見える範囲と前後1ブロックを取得し、取得できたら知らせる", async () => {
    const fetch = fakeFetch();
    const onLoaded = vi.fn();
    const cache = new RowCache(fetch, onLoaded, 10);
    cache.prefetch(25, 35, 1000);
    expect(fetch.calls).toEqual([10, 20, 30, 40]);
    expect(cache.getCell(25, 0)).toBeUndefined();
    await flush();
    expect(cache.getCell(25, 0)).toBe("r25");
    expect(cache.getCell(49, 0)).toBe("r49");
    expect(onLoaded).toHaveBeenCalledTimes(4);
  });

  it("取得中や取得済みのブロックは、もう一度取りに行かない", async () => {
    const fetch = fakeFetch();
    const cache = new RowCache(fetch, () => {}, 10);
    cache.prefetch(0, 5, 1000);
    cache.prefetch(0, 5, 1000);
    await flush();
    cache.prefetch(0, 5, 1000);
    expect(fetch.calls).toEqual([0, 10]);
  });

  it("表の末尾を超えるブロックは取りに行かない", () => {
    const fetch = fakeFetch();
    const cache = new RowCache(fetch, () => {}, 10);
    cache.prefetch(95, 100, 100);
    expect(fetch.calls).toEqual([80, 90]);
  });

  it("上限を超えたら、最近使っていないブロックから捨てる", async () => {
    const fetch = fakeFetch();
    const cache = new RowCache(fetch, () => {}, 10, 3);
    cache.prefetch(0, 1, 1000); // ブロック 0, 1
    await flush();
    cache.prefetch(100, 101, 1000); // ブロック 9, 10, 11
    await flush();
    expect(cache.size).toBe(3);
    expect(cache.getCell(0, 0)).toBeUndefined();
    expect(cache.getCell(100, 0)).toBe("r100");
  });

  it("切り替える前に依頼した取得の結果は捨てる", async () => {
    const fetch = fakeFetch();
    const cache = new RowCache(fetch, () => {}, 10);
    cache.prefetch(0, 1, 1000);
    const other: FetchRows = async (start, count) => ({ columns: [Array.from({ length: count }, () => "別")] });
    cache.reset(other);
    await flush();
    expect(cache.getCell(0, 0)).toBeUndefined();
    cache.prefetch(0, 1, 1000);
    await flush();
    expect(cache.getCell(0, 0)).toBe("別");
  });

  it("取得に失敗したブロックは、次の prefetch でもう一度取りに行く", async () => {
    let fail = true;
    const calls: number[] = [];
    const fetch: FetchRows = async (start, count) => {
      calls.push(start);
      if (fail) throw new Error("失敗");
      return { columns: [Array.from({ length: count }, () => "ok")] };
    };
    const cache = new RowCache(fetch, () => {}, 10);
    cache.prefetch(0, 1, 5);
    await flush();
    fail = false;
    cache.prefetch(0, 1, 5);
    await flush();
    expect(calls).toEqual([0, 0]);
    expect(cache.getCell(0, 0)).toBe("ok");
  });

  it("値が変わったら取り直し、届くまでは古い値を見せる", async () => {
    let version = "古い";
    const calls: number[] = [];
    const fetch: FetchRows = async (start, count) => {
      calls.push(start);
      return { columns: [Array.from({ length: count }, () => version)] };
    };
    const cache = new RowCache(fetch, () => {}, 10);
    cache.prefetch(0, 1, 5);
    await flush();
    version = "新しい";
    cache.invalidate();
    expect(cache.getCell(0, 0)).toBe("古い");
    cache.prefetch(0, 1, 5);
    expect(cache.getCell(0, 0)).toBe("古い");
    await flush();
    expect(cache.getCell(0, 0)).toBe("新しい");
    expect(calls).toEqual([0, 0]);
  });

  it("取り直しを頼む前の古い取得の結果は使わない", async () => {
    const resolvers: ((v: RowBlock) => void)[] = [];
    const fetch: FetchRows = () => new Promise((resolve) => resolvers.push(resolve));
    const cache = new RowCache(fetch, () => {}, 10);
    cache.prefetch(0, 1, 5);
    cache.invalidate();
    cache.prefetch(0, 1, 5);
    resolvers[0]!({ columns: [["編集前"]] });
    await flush();
    expect(cache.getCell(0, 0)).toBeUndefined();
    resolvers[1]!({ columns: [["編集後"]] });
    await flush();
    expect(cache.getCell(0, 0)).toBe("編集後");
  });

  it("隠す列ごとの「上と同じ値か」を、値と一緒に取り置く（届く前と、付いていないときは隠さない）", async () => {
    // 隠す列が2つ。0番目は偶数の行、1番目は3の倍数の行が上と同じ
    const fetch: FetchRows = async (start, count) => ({
      columns: [Array.from({ length: count }, () => "x")],
      repeats: [
        Uint8Array.from({ length: count }, (_, i) => ((start + i) % 2 === 0 ? 1 : 0)),
        Uint8Array.from({ length: count }, (_, i) => ((start + i) % 3 === 0 ? 1 : 0)),
      ],
    });
    const cache = new RowCache(fetch, () => {}, 10);
    expect(cache.isRepeat(4, 0)).toBe(false);
    cache.prefetch(0, 10, 100);
    await flush();
    expect([4, 3, 6].map((r) => [cache.isRepeat(r, 0), cache.isRepeat(r, 1)])).toEqual([
      [true, false],
      [false, true],
      [true, true],
    ]);
    cache.reset(async (_start, count) => ({ columns: [Array.from({ length: count }, () => "y")] }));
    cache.prefetch(0, 10, 100);
    await flush();
    expect(cache.isRepeat(4, 0)).toBe(false);
  });
});
