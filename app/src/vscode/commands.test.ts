import { describe, expect, it } from "vitest";
import { Session } from "./commands";

const node = process.execPath;
const forever = ["-e", "console.log('始めた'); setInterval(() => {}, 1000)"];

describe("拡張が起こすコマンド（Session）", () => {
  it("出力を流し、終了コードを返す", async () => {
    let out = "";
    const session = new Session((text) => (out += text));
    expect(await session.run(node, ["-e", "console.log('a'); console.error('b'); process.exitCode = 3"], {})).toBe(3);
    expect(out).toContain("a");
    expect(out).toContain("b");
  });

  it("起こせなければ null を返し、理由を流す", async () => {
    let out = "";
    expect(await new Session((text) => (out += text)).run("/no/such/node", [], {})).toBe(null);
    expect(out).toContain("ENOENT");
  });

  it("止めたものは stopped を返し（失敗と分ける）、そのあとは何も起こさない", async () => {
    let started: () => void = () => {};
    const ready = new Promise<void>((done) => (started = done));
    const session = new Session(() => started());
    const ended = session.run(node, forever, {});
    await ready;
    await session.stop();
    expect(await ended).toBe("stopped");
    expect(await session.run(node, ["-e", ""], {})).toBe("stopped");
  });

  it("前のターミナルが閉じた知らせが遅れて届いても、次に始めたコマンドは止めない", async () => {
    const before = new Session(() => {});
    void before.run(node, forever, {});
    await before.stop();
    const next = new Session(() => {});
    const ended = next.run(node, ["-e", "setTimeout(() => {}, 300)"], {});
    await before.stop();
    expect(await ended).toBe(0);
  });
});
