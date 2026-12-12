import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// 訪問数を数えるスクリプト（GoatCounter）は、公開の場所の紹介ページ（日本語版・英語版）にだけ入れる。
// アプリ本体とハンドブックには入れない（アプリは「データを外へ送らない」。Content-Security-Policy もそのまま）

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const SCRIPT = '<script data-goatcounter="https://frogel.goatcounter.com/count" async src="https://gc.zgo.at/count.js"></script>';

describe("訪問数の計測", () => {
  it.each(["../../../docs/about/index.html", "../../../docs/about/en/index.html"])("紹介ページ %s に入っている", (path) => {
    expect(read(path)).toContain(SCRIPT);
  });

  it.each(["../../index.html", "../../../docs/index.html", "../../../docs/philosophy.html", "../../../docs/enterprise.html"])("アプリ本体・ハンドブック %s には入っていない", (path) => {
    expect(read(path)).not.toMatch(/<script[^>]*(goatcounter|gc\.zgo\.at)/i);
  });
});
