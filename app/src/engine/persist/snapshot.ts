// 保存の中身：ワークブックを「キーと値」の組に分け、そこから元に戻す。
// 保存先（IndexedDB など）には依存しない。
//
// キー
//   manifest              … テーブル一覧と列の定義
//   {t}/order             … 表示順（Uint32Array）
//   {t}/{c}/{チャンク番号} … 列の値（CHUNK_ROWS 行ずつ）と空値のビット配列
//   {t}/{c}/dict          … テキスト列の辞書
// テーブルや列を消したときは、その接頭辞（{t}/ や {t}/{c}/）で始まるキーをまとめて消す。

import { upgradeFormat, type ColumnMeta } from "../../shared/schema";
import { CHUNK_ROWS, TextColumn, TypedColumn, createColumn } from "../store/column";
import { Table } from "../store/table";
import type { Workbook } from "../workbook";
import type { BookIndex } from "./books";

export const SNAPSHOT_VERSION = 1;
export const MANIFEST_KEY = "manifest";

export type ManifestColumn = { meta: ColumnMeta };

export type ManifestTable = {
  id: string;
  name: string;
  frozenColumns: number;
  rowStripes?: boolean;
  columnStripes?: boolean;
  summaryRow?: boolean;
  nextColumnId: number;
  slotCount: number;
  rowCount: number;
  columns: ManifestColumn[];
};

export type Manifest = {
  version: number;
  nextTableId: number;
  tables: ManifestTable[];
};

type NumericArray = Float64Array | Int32Array | Uint8Array | Uint16Array;

/** 1チャンク分の値。テキストは辞書の番号（codes）か文字列そのもの（plain） */
export type ChunkRecord =
  | { nulls: Uint8Array; values: NumericArray }
  | { nulls: Uint8Array; codes: Uint32Array }
  | { nulls: Uint8Array; plain: string[] };

/** BookIndex はブックの一覧（books.ts） */
export type StoredValue = Manifest | Uint32Array | ChunkRecord | string[] | BookIndex;

/** 一度の保存で書くもの。deletes を先に、puts をあとに行う */
export type SaveBatch = {
  deletes: string[];
  puts: [string, StoredValue][];
  /** 保存に失敗したとき、印を付け直す */
  restoreDirty: () => void;
};

export interface KeyValueStore {
  get(keys: readonly string[]): Promise<(StoredValue | undefined)[]>;
  write(deletes: readonly string[], puts: readonly (readonly [string, StoredValue])[]): Promise<void>;
}

export const chunkKey = (t: string, c: string, chunk: number) => `${t}/${c}/${chunk}`;
export const dictKey = (t: string, c: string) => `${t}/${c}/dict`;
export const orderKey = (t: string) => `${t}/order`;

export function hasUnsaved(wb: Workbook): boolean {
  if (wb.metaDirty || wb.pendingDeletes.length > 0) return true;
  return wb.tables.some(
    (t) =>
      t.orderDirty ||
      t.columns.some((c) => c.data.dirtyChunks.size > 0 || (c.data instanceof TextColumn && c.data.dictDirty)),
  );
}

export function manifestOf(wb: Workbook): Manifest {
  return {
    version: SNAPSHOT_VERSION,
    nextTableId: wb.nextTableId,
    tables: wb.tables.map((t) => ({
      id: t.id,
      name: t.name,
      frozenColumns: t.frozenColumns,
      ...(t.rowStripes && { rowStripes: true }),
      ...(t.columnStripes && { columnStripes: true }),
      ...(t.summaryRow && { summaryRow: true }),
      nextColumnId: t.nextColumnId,
      slotCount: t.slotCount,
      rowCount: t.rowCount,
      columns: t.columns.map((c) => ({ meta: c.meta })),
    })),
  };
}

/**
 * すべてを保存していないことにする（名前を付けて別の場所へ保存するとき。そこにはまだ何もないので、全部を書く）。
 * 前の保存場所あての消す予定（pendingDeletes）は外す。戻す関数を返す（保存に失敗したときに、消す予定を元に戻す）
 */
export function markAllUnsaved(wb: Workbook): () => void {
  const deletes = wb.pendingDeletes;
  wb.pendingDeletes = [];
  wb.metaDirty = true;
  for (const t of wb.tables) {
    t.orderDirty = true;
    for (const { data } of t.columns) {
      data.markAllDirty();
      if (data instanceof TextColumn) data.dictDirty = true;
    }
  }
  return () => {
    wb.pendingDeletes = [...deletes, ...wb.pendingDeletes];
  };
}

/**
 * 保存していない変更を取り出し、印を消す。値は写しを取るので、このあと編集が続いても保存の中身は変わらない。
 * 変更がなければ null。
 */
export function takeSaveBatch(wb: Workbook): SaveBatch | null {
  // 見た目だけの設定（viewDirty）は「保存していない変更」に数えないが、保存するときはいっしょに書く
  if (!hasUnsaved(wb) && !wb.viewDirty) return null;
  const deletes = wb.pendingDeletes;
  const puts: [string, StoredValue][] = [];
  const undo: (() => void)[] = [];

  for (const t of wb.tables) {
    if (t.orderDirty) {
      puts.push([orderKey(t.id), t.order.slice(0, t.rowCount)]);
      t.orderDirty = false;
      undo.push(() => (t.orderDirty = true));
    }
    for (const { meta, data } of t.columns) {
      if (data instanceof TextColumn && data.encoding === "dict" && data.dictDirty) {
        puts.push([dictKey(t.id, meta.id), data.dictionary().slice()]);
        data.dictDirty = false;
        undo.push(() => (data.dictDirty = true));
      } else if (data instanceof TextColumn && data.encoding === "plain") {
        data.dictDirty = false; // 文字列そのものを持つ列に辞書はない
      }
      const chunks = [...data.dirtyChunks].sort((a, b) => a - b);
      for (const chunk of chunks) {
        const from = chunk * CHUNK_ROWS;
        const to = Math.min(data.length, from + CHUNK_ROWS);
        if (from >= to) continue;
        const nulls = data.nullBytes(from, to);
        let record: ChunkRecord;
        if (data instanceof TextColumn) {
          record = data.encoding === "dict" ? { nulls, codes: data.codeSlice(from, to) } : { nulls, plain: data.plainSlice(from, to) };
        } else {
          record = { nulls, values: (data as TypedColumn).valueSlice(from, to) };
        }
        puts.push([chunkKey(t.id, meta.id, chunk), record]);
      }
      data.dirtyChunks.clear();
      undo.push(() => chunks.forEach((c) => data.dirtyChunks.add(c)));
    }
  }

  // 一覧は最後に書く（読み込みは一覧を起点にするので、途中の状態を指さないように）
  puts.push([MANIFEST_KEY, manifestOf(wb)]);
  const wasMetaDirty = wb.metaDirty;
  const wasViewDirty = wb.viewDirty;
  wb.metaDirty = false;
  wb.viewDirty = false;
  wb.pendingDeletes = [];

  return {
    deletes,
    puts,
    restoreDirty: () => {
      for (const f of undo) f();
      if (wasMetaDirty) wb.metaDirty = true;
      if (wasViewDirty) wb.viewDirty = true;
      wb.pendingDeletes = [...deletes, ...wb.pendingDeletes];
    },
  };
}

export class RestoreError extends Error {}

/** 保存したものからワークブックの中身を作り直す。何も保存されていなければ false */
export async function restoreInto(wb: Workbook, store: KeyValueStore): Promise<boolean> {
  const [manifest] = (await store.get([MANIFEST_KEY])) as [Manifest | undefined];
  if (!manifest) return false;
  if (manifest.version !== SNAPSHOT_VERSION) {
    throw new RestoreError("保存されているデータの形式が、このバージョンでは読めません");
  }

  // 必要なキーをまとめて読む
  const keys: string[] = [];
  for (const t of manifest.tables) {
    keys.push(orderKey(t.id));
    const chunks = Math.ceil(t.slotCount / CHUNK_ROWS);
    for (const { meta } of t.columns) {
      if (meta.type === "text") keys.push(dictKey(t.id, meta.id));
      for (let c = 0; c < chunks; c++) keys.push(chunkKey(t.id, meta.id, c));
    }
  }
  const values = await store.get(keys);
  const byKey = new Map<string, StoredValue | undefined>();
  keys.forEach((k, i) => byKey.set(k, values[i]));

  const tables: Table[] = [];
  for (const mt of manifest.tables) {
    const table = new Table(mt.id, mt.name);
    table.frozenColumns = mt.frozenColumns;
    table.rowStripes = mt.rowStripes === true;
    table.columnStripes = mt.columnStripes === true;
    table.summaryRow = mt.summaryRow === true;
    table.nextColumnId = mt.nextColumnId;
    const order = byKey.get(orderKey(mt.id));
    if (!(order instanceof Uint32Array) || order.length !== mt.rowCount) {
      throw new RestoreError(`テーブル「${mt.name}」の行の並びが壊れています`);
    }
    const chunks = Math.ceil(mt.slotCount / CHUNK_ROWS);
    for (const { meta: stored } of mt.columns) {
      // 前の版の今はない日付の形（年月日）は、初めの形にする
      const meta = { ...stored, format: upgradeFormat(stored.format) };
      const data = createColumn(meta.type);
      if (data instanceof TextColumn) {
        const dict = byKey.get(dictKey(mt.id, meta.id));
        if (Array.isArray(dict)) data.loadDictionary(dict);
      }
      for (let c = 0; c < chunks; c++) {
        const record = byKey.get(chunkKey(mt.id, meta.id, c)) as ChunkRecord | undefined;
        if (!record) throw new RestoreError(`テーブル「${mt.name}」の列「${meta.name}」のデータが足りません`);
        const from = c * CHUNK_ROWS;
        if ("values" in record) (data as TypedColumn).loadValues(from, record.values);
        else if ("codes" in record) (data as TextColumn).loadCodes(from, record.codes);
        else (data as TextColumn).loadPlain(from, record.plain);
        data.loadNullBytes(from, record.nulls);
      }
      data.ensureLength(mt.slotCount);
      data.dirtyChunks.clear();
      if (data instanceof TextColumn) data.dictDirty = false;
      table.columns.push({ meta, data });
    }
    table.loadOrder(order, mt.slotCount);
    tables.push(table);
  }

  wb.tables = tables;
  wb.nextTableId = manifest.nextTableId;
  wb.history.clear();
  wb.metaDirty = false;
  wb.viewDirty = false;
  wb.pendingDeletes = [];
  return true;
}

/** テスト用・保存先がないとき用の、メモリ上の保存先 */
export class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, StoredValue>();

  async get(keys: readonly string[]): Promise<(StoredValue | undefined)[]> {
    return keys.map((k) => this.data.get(k));
  }

  async write(deletes: readonly string[], puts: readonly (readonly [string, StoredValue])[]): Promise<void> {
    for (const prefix of deletes) {
      for (const k of [...this.data.keys()]) if (k.startsWith(prefix)) this.data.delete(k);
    }
    for (const [k, v] of puts) this.data.set(k, structuredClone(v));
  }
}
