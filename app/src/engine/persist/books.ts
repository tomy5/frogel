// ブック：ブラウザの中に名前を付けて保存したワークブック。保存先は1つで、ブックごとにキーの頭（prefix）を分ける。
//
// キー
//   books              … ブックの一覧（BookIndex）
//   b{n}/manifest など … ブック b{n} の中身（snapshot.ts のキーの頭に b{n}/ を付けたもの）
//
// ブックの一覧ができる前（1冊だけ保存していたころ）のデータは、キーの頭なし（prefix ""）のまま
// 「ブック1」として一覧に載せる（書き直さない。100万行あっても移すのに時間がかからない）。

import { MANIFEST_KEY, RestoreError, type KeyValueStore, type Manifest, type StoredValue } from "./snapshot";

export const BOOKS_KEY = "books";
export const BOOK_INDEX_VERSION = 1;
/** ブックの名前の長さの上限 */
export const MAX_BOOK_NAME = 100;

export type BookEntry = {
  id: string;
  /** 保存先のキーの頭（"b3/" など。一覧ができる前のブックは ""） */
  prefix: string;
  name: string;
  /** 最後に保存した時刻（ミリ秒） */
  savedAt: number;
};

export type BookIndex = { version: number; nextBookId: number; books: BookEntry[] };

const EMPTY_INDEX: BookIndex = { version: BOOK_INDEX_VERSION, nextBookId: 1, books: [] };

/** ブックの一覧を読む。一覧ができる前のデータがあれば「ブック1」として載せる（そのときは書いておく） */
export async function readBookIndex(store: KeyValueStore, now = Date.now()): Promise<BookIndex> {
  const [index, legacy] = (await store.get([BOOKS_KEY, MANIFEST_KEY])) as [BookIndex | undefined, Manifest | undefined];
  if (index) {
    if (index.version !== BOOK_INDEX_VERSION) {
      throw new RestoreError("保存されているブックの一覧の形式が、このバージョンでは読めません");
    }
    return index;
  }
  if (!legacy) return { ...EMPTY_INDEX, books: [] };
  const migrated: BookIndex = {
    version: BOOK_INDEX_VERSION,
    nextBookId: 1,
    books: [{ id: "b0", prefix: "", name: "ブック1", savedAt: now }],
  };
  await store.write([], [[BOOKS_KEY, migrated]]);
  return migrated;
}

/** ブックの名前を確かめる。使えなければ理由を返す */
export function checkBookName(index: BookIndex, name: string, selfId: string | null): string | null {
  const trimmed = name.trim();
  if (trimmed === "") return "ブックの名前を入力してください";
  if (trimmed.length > MAX_BOOK_NAME) return `ブックの名前は${MAX_BOOK_NAME}文字までです`;
  if (index.books.some((b) => b.id !== selfId && b.name === trimmed)) {
    return `同じ名前のブックがすでにあります：「${trimmed}」。別の名前にするか、一覧から開いて上書きしてください`;
  }
  return null;
}

/** 新しいブックの場所を決める（一覧への追加は保存と一緒に行う） */
export function newBookEntry(index: BookIndex, name: string, now: number): { entry: BookEntry; index: BookIndex } {
  const id = `b${index.nextBookId}`;
  const entry: BookEntry = { id, prefix: `${id}/`, name: name.trim(), savedAt: now };
  return { entry, index: { ...index, nextBookId: index.nextBookId + 1, books: [...index.books, entry] } };
}

/** 1冊のブックの中身だけを見る保存先（キーの頭を付け外しする） */
export class PrefixedStore implements KeyValueStore {
  constructor(
    private readonly root: KeyValueStore,
    readonly prefix: string,
  ) {}

  get(keys: readonly string[]): Promise<(StoredValue | undefined)[]> {
    return this.root.get(keys.map((k) => this.prefix + k));
  }

  write(deletes: readonly string[], puts: readonly (readonly [string, StoredValue])[]): Promise<void> {
    return this.root.write(
      deletes.map((k) => this.prefix + k),
      puts.map(([k, v]) => [this.prefix + k, v] as const),
    );
  }
}

/** ブックの中身を消すときのキーの頭。一覧ができる前のブック（prefix ""）は、ほかのブックを消さないよう1つずつ挙げる */
export async function bookDeletePrefixes(root: KeyValueStore, entry: BookEntry): Promise<string[]> {
  if (entry.prefix !== "") return [entry.prefix];
  const [manifest] = (await root.get([MANIFEST_KEY])) as [Manifest | undefined];
  return [MANIFEST_KEY, ...(manifest?.tables ?? []).map((t) => `${t.id}/`)];
}
