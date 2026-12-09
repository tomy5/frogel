import type { ShortcutId } from "./shortcuts";

/** 画面のすべての操作。コマンドパレットとショートカットキーの両方から使う */
export type Command = {
  id: string;
  /** 何の操作か（「ブック」「行」など）。一覧で名前の左に出す */
  group: string;
  label: string;
  /** 名前のほかに、探すときに当たる言葉（「けす」「削除」など） */
  keywords?: string;
  /** マウスを乗せたときに出す、どういう処理か（使えないときは使えない理由を出す） */
  description?: string;
  shortcut?: ShortcutId;
  /** 今は使えない理由。あれば一覧で薄く出し、選べない */
  disabledReason?: string | null;
  run: () => void | Promise<void>;
};

/** 探す言葉に合うか。全角・半角と大文字・小文字を区別せず、空白で区切った言葉がすべて含まれていれば合う */
export function matchesQuery(command: Command, query: string): boolean {
  const normalize = (s: string) => s.normalize("NFKC").toLowerCase();
  const haystack = normalize(`${command.group} ${command.label} ${command.keywords ?? ""}`);
  return normalize(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

/**
 * 合う操作の並べ方：名前がそのまま合う → 名前がその言葉で始まる → 名前に入っている → キーワードやまとまりだけに合う。
 * 同じ段の中は元の順のまま（「デコード」と打って、「元に戻す：デコード」より「デコード」を先に出すため）
 */
export function matchRank(command: Command, query: string): number {
  const normalize = (s: string) => s.normalize("NFKC").toLowerCase().trim();
  const q = normalize(query);
  const label = normalize(command.label);
  if (q === "" || label === q) return 0;
  if (label.startsWith(q)) return 1;
  return label.includes(q) ? 2 : 3;
}

/** query に合う操作を、合い方のよい順に並べて返す */
export function searchCommands<T extends Command>(commands: readonly T[], query: string): T[] {
  return commands
    .filter((c) => matchesQuery(c, query))
    .map((c, i) => ({ c, i, rank: matchRank(c, query) }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((x) => x.c);
}
