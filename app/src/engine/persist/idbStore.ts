// IndexedDB の保存先（標準 API のみ）。オブジェクトストアは1つで、キーは文字列。

import type { KeyValueStore, StoredValue } from "./snapshot";

// 前の名前（Sheetless）のときの名前のまま。変えると、ブラウザに保存したブックが見えなくなる
const DB_NAME = "sheetless";
const DB_VERSION = 1;
const STORE = "kv";

function promisify<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("保存が中断されました"));
  });
}

export class IdbStore implements KeyValueStore {
  private constructor(private readonly db: IDBDatabase) {}

  static async open(name = DB_NAME): Promise<IdbStore> {
    const request = indexedDB.open(name, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    return new IdbStore(await promisify(request));
  }

  async get(keys: readonly string[]): Promise<(StoredValue | undefined)[]> {
    const tx = this.db.transaction(STORE, "readonly");
    const store = tx.objectStore(STORE);
    const results = await Promise.all(keys.map((k) => promisify(store.get(k) as IDBRequest<StoredValue | undefined>)));
    await done(tx);
    return results;
  }

  /** 消すのと書くのを1つのトランザクションで行う（途中で失敗したら何も変わらない） */
  async write(deletes: readonly string[], puts: readonly (readonly [string, StoredValue])[]): Promise<void> {
    const tx = this.db.transaction(STORE, "readwrite", { durability: "relaxed" });
    const store = tx.objectStore(STORE);
    for (const prefix of deletes) store.delete(IDBKeyRange.bound(prefix, `${prefix}￿`));
    for (const [key, value] of puts) store.put(value, key);
    await done(tx);
  }
}
