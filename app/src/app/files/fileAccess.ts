// ファイルの読み書きの、ブラウザごとの違いを閉じ込める層。
// Chrome・Edge（File System Access API がある）は、手元のファイルを選んで開き、そのファイルに上書きできる。
// Safari・Firefox（ない）は、<input type=file> で開き、保存はダウンロードにする。
// 保存・読み込みの手順（確かめ・進み具合・知らせ）は BookFiles（bookFiles.ts）が持ち、ここはファイルの出し入れだけをする。

import type { FileFormat } from "../../shared/protocol";
import { canSaveToFiles, lastModifiedOf, pickFileToOpen, pickFileToSave, writeToFile } from "../localFile";

/** 開くファイル。handle は、あとで上書きできるファイルの場所（Chrome・Edge で選ぶ画面・ドロップから開いたときだけ） */
export type OpenedFile = { file: File; handle: FileSystemFileHandle | null };

/** どのブラウザでもできること */
interface CommonFileAccess {
  /**
   * 開くファイルを選ぶ。やめたら null。
   * 手元のファイルに保存できないブラウザでは、隠したファイル選択の欄を押して null を返す（選んだファイルは、その欄の change から届く）
   */
  pickToOpen(): Promise<OpenedFile | null>;
  /** ドロップされたファイル。ファイルの場所はドロップの処理の中で頼む必要があるので、待つ前に頼む */
  fromDrop(data: DataTransfer): Promise<OpenedFile | null>;
  /** ダウンロードとして渡す（どのブラウザでも同じ動き） */
  download(data: Blob, fileName: string): void;
  /**
   * インストールしたアプリ（PWA）で .frogel・CSV・TSV・Excel をダブルクリックして開いたときのファイルを受け取る（manifest の file_handlers と launchQueue）。
   * ブラウザは受け取り手が決まるまでファイルを預かるので、エンジンの準備ができてから呼ぶ。launchQueue のないブラウザでは何もしない
   */
  onLaunch(open: (file: OpenedFile) => void): void;
}

/** Chrome・Edge：手元のファイルに直接保存できる */
export interface LocalFileAccess extends CommonFileAccess {
  readonly canWriteInPlace: true;
  /** 保存先を選ぶ（preferred の形式を最初に出す）。やめたら null */
  pickToSave(suggestedName: string, preferred: FileFormat): Promise<FileSystemFileHandle | null>;
  /** ファイルに書く（中身をまるごと置き換える）。書いたあとの最終更新の時刻を返す。書けなければ FileWriteError */
  write(handle: FileSystemFileHandle, data: Blob): Promise<number | null>;
  /** ファイルの最終更新の時刻。読めなければ null */
  lastModified(handle: FileSystemFileHandle): Promise<number | null>;
  /** ファイルの今の中身（外で変わったファイルの読み直し）。読めなければ（消された・許可がない）null */
  read(handle: FileSystemFileHandle): Promise<File | null>;
}

/** Safari・Firefox：保存はダウンロード */
export interface DownloadOnlyFileAccess extends CommonFileAccess {
  readonly canWriteInPlace: false;
}

export type FileAccess = LocalFileAccess | DownloadOnlyFileAccess;

/** ダウンロードとして保存する */
function download(data: Blob, fileName: string): void {
  const url = URL.createObjectURL(data);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

type LaunchParams = { files: readonly FileSystemHandle[] };
type LaunchQueue = { setConsumer(consumer: (params: LaunchParams) => void): void };

/** launchQueue からファイルを受け取る。keepHandle なら、あとで上書きできるようファイルの場所も渡す */
function listenLaunch(open: (file: OpenedFile) => void, keepHandle: boolean): void {
  const queue = (window as unknown as { launchQueue?: LaunchQueue }).launchQueue;
  queue?.setConsumer((params) => {
    // 1回の起動で開くのは1つ目のファイルだけ（ブックは1つの窓に1つ）
    const handle = params.files.find((h): h is FileSystemFileHandle => h.kind === "file");
    if (!handle) return;
    void handle.getFile().then((file) => open({ file, handle: keepHandle ? handle : null }));
  });
}

type DropItem = DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> };

/** Chrome・Edge：手元のファイルを選んで開き、そのファイルに上書きする */
class BrowserLocalFileAccess implements LocalFileAccess {
  readonly canWriteInPlace = true as const;
  pickToOpen() {
    return pickFileToOpen();
  }
  async fromDrop(data: DataTransfer): Promise<OpenedFile | null> {
    const file = data.files[0];
    const item = data.items?.[0] as DropItem | undefined;
    // await の前に頼む（ドロップの処理が終わると、ファイルの場所はもらえない）
    const handle = item?.getAsFileSystemHandle ? item.getAsFileSystemHandle().catch(() => null) : Promise.resolve(null);
    if (!file) return null;
    const h = await handle;
    return { file, handle: h?.kind === "file" ? (h as FileSystemFileHandle) : null };
  }
  pickToSave(suggestedName: string, preferred: FileFormat) {
    return pickFileToSave(suggestedName, preferred);
  }
  onLaunch(open: (file: OpenedFile) => void) {
    listenLaunch(open, true);
  }
  write(handle: FileSystemFileHandle, data: Blob) {
    return writeToFile(handle, data);
  }
  lastModified(handle: FileSystemFileHandle) {
    return lastModifiedOf(handle);
  }
  read(handle: FileSystemFileHandle) {
    return handle.getFile().catch(() => null);
  }
  download(data: Blob, fileName: string) {
    download(data, fileName);
  }
}

/** Safari・Firefox：<input type=file> で開き、保存はダウンロードにする */
class DownloadFileAccess implements DownloadOnlyFileAccess {
  readonly canWriteInPlace = false as const;
  constructor(private readonly clickOpenInput: () => void) {}
  async pickToOpen(): Promise<OpenedFile | null> {
    this.clickOpenInput();
    return null;
  }
  async fromDrop(data: DataTransfer): Promise<OpenedFile | null> {
    const file = data.files[0];
    return file ? { file, handle: null } : null;
  }
  onLaunch(open: (file: OpenedFile) => void) {
    listenLaunch(open, false);
  }
  download(data: Blob, fileName: string) {
    download(data, fileName);
  }
}

/** 今のブラウザに合う FileAccess。clickOpenInput は、隠したファイル選択の欄を押す（Safari・Firefox の「開く」） */
export function browserFileAccess(clickOpenInput: () => void): FileAccess {
  return canSaveToFiles() ? new BrowserLocalFileAccess() : new DownloadFileAccess(clickOpenInput);
}
