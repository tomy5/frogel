// 拡張が起こすコマンドの、起こし方と止め方（vscode に依存しない。画面を持つ側は extension.ts）。
//
// 動かすコマンドはいつも1つだけ。新しく動かすときは、前のものが終わるまで待ってから始める
// （前のものがデバッガーの口を開いたまま残ると、次のデバッグが古いほうにつながるため）。
// ターミナルごとに Session を分け、止めるのは自分が起こしたコマンドだけにする。VS Code がターミナルを閉じたことを
// 知らせてくるのは閉じたあとしばらくしてからなので、「いま動いているもの」を止めると、次に始めたコマンドまで止めてしまう

import { spawn, type ChildProcess } from "node:child_process";

/** コマンドの終わり方。数は終了コード、null は起こせなかったか落ちた、"stopped" は使う人が止めた */
export type Ended = number | null | "stopped";

export class Session {
  private child: ChildProcess | null = null;
  private ended: Promise<unknown> = Promise.resolve();
  private stopped = false;

  constructor(private readonly out: (text: string) => void) {}

  run(command: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv }): Promise<Ended> {
    if (this.stopped) return Promise.resolve("stopped");
    const result = new Promise<Ended>((done) => {
      const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
      this.child = child;
      child.stdout.on("data", (chunk: Buffer) => this.out(chunk.toString("utf-8")));
      child.stderr.on("data", (chunk: Buffer) => this.out(chunk.toString("utf-8")));
      child.on("error", (e) => {
        this.out(`${e.message}\n`);
        done(this.stopped ? "stopped" : null);
      });
      child.on("close", (code) => {
        this.child = null;
        done(this.stopped ? "stopped" : code);
      });
    });
    this.ended = result;
    return result;
  }

  /** 止めて、終わるまで待つ。このあとの run は何も起こさない */
  async stop(): Promise<void> {
    this.stopped = true;
    const child = this.child;
    if (child) {
      // コマンドは、合図を受けるとマクロの子のプロセスも止めて片付ける（cli/frogel.ts）。
      // Windows には合図がないので、子ごと止める
      if (process.platform === "win32" && child.pid !== undefined) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }).on("error", () => child.kill());
      else child.kill();
    }
    await this.ended;
  }
}
