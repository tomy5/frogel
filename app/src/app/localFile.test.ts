import { describe, expect, it } from "vitest";
import { FileWriteError, writeToFile } from "./localFile";

/** 書き込みを、一時の中身に書いて close() で入れ替える、ブラウザと同じ形のまねで作る */
function fakeHandle(original: string, fail: "write" | "close" | null) {
  const file = { content: original, aborted: false };
  const handle = {
    name: "売上.frogel",
    async getFile() {
      return { lastModified: 1 };
    },
    async createWritable() {
      let pending = "";
      return {
        async write(data: Blob) {
          if (fail === "write") throw new DOMException("disk full", "QuotaExceededError");
          pending += await data.text();
        },
        async close() {
          if (fail === "close") throw new Error("closed");
          file.content = pending;
        },
        async abort() {
          file.aborted = true;
        },
      };
    },
  };
  return { file, handle: handle as unknown as FileSystemFileHandle };
}

describe("writeToFile", () => {
  it("書けたら中身を入れ替える", async () => {
    const { file, handle } = fakeHandle("前の中身", null);
    await writeToFile(handle, new Blob(["新しい中身"]));
    expect(file.content).toBe("新しい中身");
    expect(file.aborted).toBe(false);
  });

  it("書く途中で失敗したら abort() し、元の中身を残して理由を返す", async () => {
    for (const fail of ["write", "close"] as const) {
      const { file, handle } = fakeHandle("前の中身", fail);
      await expect(writeToFile(handle, new Blob(["新しい中身"]))).rejects.toBeInstanceOf(FileWriteError);
      expect(file.content).toBe("前の中身");
      expect(file.aborted).toBe(true);
    }
  });
});
