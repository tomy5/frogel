// 手元のファイルへの保存（ブラウザの File System Access API）。
// Chrome・Edge などにあり、Safari・Firefox にはない。ないブラウザでは、保存は .frogel のダウンロードにする。
// 開いたファイルの場所（FileSystemFileHandle）は、開いているあいだだけ覚える（最近使ったファイルの一覧は作らない）。

import type { FileFormat } from "../shared/protocol";
import { msg } from "../shared/i18n";

type PickerType = { description: string; accept: Record<string, string[]> };

type FilePickers = {
  showOpenFilePicker(options: { types?: PickerType[]; excludeAcceptAllOption?: boolean; multiple?: boolean }): Promise<FileSystemFileHandle[]>;
  showSaveFilePicker(options: { suggestedName?: string; types?: PickerType[]; excludeAcceptAllOption?: boolean }): Promise<FileSystemFileHandle>;
};

type WritableHandle = FileSystemFileHandle & {
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void>; abort?(): Promise<void> }>;
  queryPermission?(options: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(options: { mode: "read" | "readwrite" }): Promise<PermissionState>;
};

const pickers = (): FilePickers => window as unknown as FilePickers;

/** 手元のファイルに直接保存できるブラウザか */
export function canSaveToFiles(): boolean {
  return typeof window !== "undefined" && typeof (window as Partial<FilePickers>).showSaveFilePicker === "function" && typeof (window as Partial<FilePickers>).showOpenFilePicker === "function";
}

/** 開いたファイルの形式。"xls" は、開けるが上書きできない Excel のファイル（.xls と .xlsm） */
export type OpenedFormat = FileFormat | "xls";

export const FORMAT_LABELS: Record<FileFormat, string> = {
  get frogel() {
    return msg.files.frogel;
  },
  get xlsx() {
    return msg.files.xlsx;
  },
  csv: "CSV",
  tsv: "TSV",
};

/** ファイル名の拡張子から形式を決める。.txt は CSV・TSV と同じく区切りの文字として読むが、保存はしない（null） */
export function formatOfName(name: string): OpenedFormat | null {
  const ext = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase();
  switch (ext) {
    case "frogel":
      return "frogel";
    case "xlsx":
      return "xlsx";
    // .xlsm（マクロ付き）は .xlsx の形で上書きすると Excel で開けなくなり、マクロも消えるので、.xls と同じく上書きしない
    case "xlsm":
    case "xls":
      return "xls";
    case "csv":
      return "csv";
    case "tsv":
      return "tsv";
    default:
      return null;
  }
}

const SAVE_TYPES: Record<FileFormat, PickerType> = {
  frogel: { get description() { return msg.files.frogel; }, accept: { "application/octet-stream": [".frogel"] } },
  xlsx: { get description() { return msg.files.xlsx; }, accept: { "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"] } },
  csv: { get description() { return msg.files.csv; }, accept: { "text/csv": [".csv"] } },
  tsv: { get description() { return msg.files.tsv; }, accept: { "text/tab-separated-values": [".tsv"] } },
};

const OPEN_TYPES: PickerType[] = [
  {
    get description() {
      return msg.files.openable;
    },
    accept: {
      "application/octet-stream": [".frogel"],
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx", ".xlsm"],
      "application/vnd.ms-excel": [".xls"],
      "text/csv": [".csv"],
      "text/tab-separated-values": [".tsv"],
      "text/plain": [".txt"],
    },
  },
];

/** 選ぶ画面を閉じた（やめた）とき */
function isAbort(e: unknown): boolean {
  return e instanceof DOMException && e.name === "AbortError";
}

/** 開くファイルを選ぶ。やめたら null */
export async function pickFileToOpen(): Promise<{ file: File; handle: FileSystemFileHandle } | null> {
  try {
    const [handle] = await pickers().showOpenFilePicker({ types: OPEN_TYPES, multiple: false });
    if (!handle) return null;
    return { file: await handle.getFile(), handle };
  } catch (e) {
    if (isAbort(e)) return null;
    throw e;
  }
}

/** 保存先を選ぶ。preferred の形式を最初に出す（ほかの形式も選べる）。やめたら null */
export async function pickFileToSave(suggestedName: string, preferred: FileFormat): Promise<FileSystemFileHandle | null> {
  const order: FileFormat[] = [preferred, ...(["frogel", "xlsx", "csv", "tsv"] as const).filter((f) => f !== preferred)];
  try {
    return await pickers().showSaveFilePicker({
      suggestedName,
      types: order.map((f) => SAVE_TYPES[f]),
      excludeAcceptAllOption: true,
    });
  } catch (e) {
    if (isAbort(e)) return null;
    throw e;
  }
}

/** ファイルの最終更新の時刻。読めなければ（消された・許可がない）null */
export async function lastModifiedOf(handle: FileSystemFileHandle): Promise<number | null> {
  try {
    return (await handle.getFile()).lastModified;
  } catch {
    return null;
  }
}

export class FileWriteError extends Error {}

/**
 * ファイルに書く（中身をまるごと置き換える）。書いたあとの最終更新の時刻を返す。
 * createWritable はブラウザが別の一時ファイルに書き、close() で元のファイルと入れ替える（Chrome・Edge）。
 * 途中で失敗したら abort() で一時ファイルを捨て、元のファイルはそのまま残す
 */
export async function writeToFile(handle: FileSystemFileHandle, data: Blob): Promise<number | null> {
  const h = handle as WritableHandle;
  try {
    if (h.queryPermission && (await h.queryPermission({ mode: "readwrite" })) !== "granted") {
      if (h.requestPermission && (await h.requestPermission({ mode: "readwrite" })) !== "granted") {
        throw new FileWriteError(msg.files.noPermission(handle.name));
      }
    }
    const writable = await h.createWritable();
    try {
      await writable.write(data);
      await writable.close();
    } catch (e) {
      await writable.abort?.().catch(() => undefined);
      throw e;
    }
  } catch (e) {
    if (e instanceof FileWriteError) throw e;
    if (e instanceof DOMException && e.name === "NotAllowedError") {
      throw new FileWriteError(msg.files.noPermission(handle.name));
    }
    if (e instanceof DOMException && e.name === "NotFoundError") {
      throw new FileWriteError(msg.files.notFound(handle.name));
    }
    if (e instanceof DOMException && e.name === "QuotaExceededError") {
      throw new FileWriteError(msg.files.diskFull(handle.name));
    }
    throw new FileWriteError(msg.files.writeFailed(handle.name, e instanceof Error ? e.message : String(e)));
  }
  return lastModifiedOf(handle);
}

/** 拡張子を除いた名前（ブックの名前にする） */
export function baseName(fileName: string): string {
  return fileName.replace(/\.[^.]*$/, "");
}
