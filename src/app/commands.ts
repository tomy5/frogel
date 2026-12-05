import type { ShortcutId } from "./shortcuts";

/** 画面のすべての操作。コマンドパレットとショートカットキーの両方から使う */
export type Command = {
  id: string;
  /** 何の操作か（「ブック」「行」など）。一覧で名前の左に出す */
  group: string;
  label: string;
  /** 名前のほかに、探すときに当たる言葉（「けす」「削除」など） */
  keywords?: string;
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
