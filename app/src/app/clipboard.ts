// クリップボードに書く（文字と、テーブルまるごと）

/** クリップボードに書く。値の用意を待つあいだも、操作の直後として扱われるよう ClipboardItem を使う */
export async function writeClipboard(text: Promise<string>): Promise<void> {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    try {
      const blob = text.then((t) => new Blob([t], { type: "text/plain" }));
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
      return;
    } catch {
      // 下の方法で試す
    }
  }
  await navigator.clipboard.writeText(await text);
}

/** テーブルをまるごとクリップボードに書く（タブ区切りのテキストと、Frogel のテーブルを埋めた HTML） */
export async function writeClipboardTable(data: Promise<{ text: string; html: string }>): Promise<void> {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
    await navigator.clipboard.writeText((await data).text);
    return;
  }
  await navigator.clipboard.write([
    new ClipboardItem({
      "text/plain": data.then((d) => new Blob([d.text], { type: "text/plain" })),
      "text/html": data.then((d) => new Blob([d.html], { type: "text/html" })),
    }),
  ]);
}
