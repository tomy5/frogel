// マクロを動かすブックの一覧（VS Code の拡張）。VS Code に依存しない部分だけをここに置き、単体テストで確かめる。
// 並び：このマクロで前に使ったブック → 前に使ったブック（新しい順）→ マクロと同じフォルダの .frogel。
// 同じファイルは1回だけ出し（key で見分ける。本当の場所）、もうないファイルは出さない。
// アプリ（ブラウザ）で開いているブックは、ブラウザがファイルの場所をページに渡さないので一覧に出せない

/** 一覧の1つ。group は見出しの種類 */
export type BookChoice = { path: string; group: "last" | "recent" | "folder" };

/** 前に使ったブックを覚えておく数 */
export const RECENT_LIMIT = 10;

export function bookChoices(options: {
  /** このマクロで前に使ったブック */
  lastForMacro: string | null;
  /** 前に使ったブック（新しい順） */
  recent: readonly string[];
  /** マクロと同じフォルダの .frogel（名前の順） */
  folder: readonly string[];
  exists: (path: string) => boolean;
  /** 同じファイルかを見分ける鍵（本当の場所。読めなければそのまま） */
  key: (path: string) => string;
}): BookChoice[] {
  const seen = new Set<string>();
  const out: BookChoice[] = [];
  const add = (path: string, group: BookChoice["group"]) => {
    if (!options.exists(path)) return;
    const k = options.key(path);
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ path, group });
  };
  if (options.lastForMacro) add(options.lastForMacro, "last");
  for (const p of options.recent) add(p, "recent");
  for (const p of options.folder) add(p, "folder");
  return out;
}

/** 使ったブックを先頭に入れ直した、前に使ったブックの一覧（同じものは1つにし、RECENT_LIMIT 件まで） */
export function rememberBook(recent: readonly string[], book: string, key: (path: string) => string): string[] {
  const k = key(book);
  return [book, ...recent.filter((p) => key(p) !== k)].slice(0, RECENT_LIMIT);
}

/** マクロを動かせる Node の版の下限（通信を止める権限の仕組みが 25 から） */
export const MIN_NODE_MAJOR = 25;

/** `node --version` の出力（v26.13.1 など）から、大きい版の数。読めなければ null */
export function nodeMajor(output: string): number | null {
  const m = /^v?(\d+)\./.exec(output.trim());
  return m ? Number(m[1]) : null;
}
