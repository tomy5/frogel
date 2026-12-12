// ブックの保存・読み込みの手順（1か所の入口）。React には依存せず、画面とのやり取りは BookFilesUi の関数で行う。
// ブラウザごとの違い（手元のファイルに書けるか・ダウンロードか）は FileAccess（fileAccess.ts）が持つ。
// 保存の流れ：上書きの確かめ → ほかで書き換えられていないかの確かめ → 裏で保存（上の帯に「保存中… 45%」）。
// 保存中にもう一度頼まれたら、終わってから1回だけ続けて保存する。
// 開いている .frogel は見張り、外（マクロなど）で書き換えられたら読み直す（保存していない変更があれば知らせるだけ）。

import { locale, msg } from "../../shared/i18n";
import { nothingToSave, type BookInfo, type FileFormat, type RenamedName, type WorkbookInfo } from "../../shared/protocol";
import type { EngineClient, Progress } from "../engineClient";
import { FORMAT_LABELS, FileWriteError, baseName, formatOfName, type OpenedFormat } from "../localFile";
import type { FileAccess, OpenedFile } from "./fileAccess";

/** エンジンとのやり取り（単体テストでは偽物を渡す） */
export type BookEngine = Pick<EngineClient, "request">;

/**
 * 開いているブックの保存先のファイル。handle がないのは、選ぶ画面を使わずに開いたファイル（初めての保存で場所を選ぶ）。
 * overwriteChecked：Excel・CSV・TSV に上書きしてよいか、もう確かめた。font：開いた Excel のファイルの本文のフォント
 */
export type FileTarget = {
  handle: FileSystemFileHandle | null;
  name: string;
  format: OpenedFormat | null;
  lastModified: number | null;
  overwriteChecked: boolean;
  font: string | null;
};

/** 画面に出すための今の状態 */
export type BookFilesState = {
  /** 保存先のファイル（手元のファイルに保存できるブラウザだけ）。null は新しいブックか、保存先のないブック */
  target: FileTarget | null;
  /** 開いているブックを、このページでダウンロードして保存したか（保存先のないブックでも「保存済み」を出す） */
  downloaded: boolean;
  /** 裏で手元のファイルに保存しているところか */
  saving: boolean;
};

/** 保存していない変更があるときの答え */
export type UnsavedChoice = "save" | "discard" | "cancel";

/** 開いたブック */
export type OpenedBook = { workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo };

/** 確かめの窓。paragraphs は段落ごとの文 */
export type ConfirmAsk = { title: string; paragraphs: string[]; confirmLabel: string; danger?: boolean };

/** 画面とのやり取り */
export type BookFilesUi = {
  engine(): BookEngine | null;
  book(): BookInfo;
  setBook(book: BookInfo): void;
  /** 何も入っていないブックか（保存するものがない） */
  isBlank(): boolean;
  /** 入力中のセルを確定する。型に合わなければ false */
  commitEdit(): Promise<boolean>;
  confirm(ask: ConfirmAsk): Promise<boolean>;
  /** 名前のないブックをダウンロードする前に名前を聞く。やめたら null */
  askBookName(): Promise<string | null>;
  /** 上の帯に進み具合を出す */
  headerProgress(label: string): { progress: Progress; done(): void };
  notice(text: string): void;
  error(text: string): void;
  fail(e: unknown): void;
  /** 「ダウンロード」の形式のメニューを出す（手元のファイルに保存できないブラウザの「名前を付けて保存」） */
  openDownloadMenu(): void;
  /** 開いているテーブル（CSV・TSV のダウンロードに使う） */
  activeTableId(): string | null;

  // ---- 開く ----
  /** 保存していない変更があるか */
  hasUnsaved(): boolean;
  /** 保存していない変更を「保存する／保存しない／キャンセル」のどれにするか聞く */
  askUnsaved(): Promise<UnsavedChoice>;
  /** 入力中のセルや開いている窓があるか（外で変わったファイルの読み直しを、終わるまで待つ） */
  isInteracting(): boolean;
  /** 表の真ん中に進み具合を出している（ほかの読み込みなどの途中）か */
  isBusy(): boolean;
  /** 表の真ん中の進み具合（null で消す） */
  setBusy(busy: { label: string; loaded: number; total: number } | null): void;
  /** ブックを切り替えている途中か（そのあいだは表への入力を受け付けない） */
  setSwitching(on: boolean): void;
  /** 10万字を超えるセルを切り詰めて開くか聞く */
  askTruncate(title: string, message: string, confirmLabel: string): Promise<boolean>;
  /** 開いたブックを表示する。keepView なら、開いていた表（名前で探す）・スクロールの位置・選んだセルをできるだけ残す（読み直し） */
  showBook(opened: OpenedBook, keepView?: boolean): void;
  /** CSV・Excel を開いたとき、表が描けるまでの時間を測り始める（startedAt は読み込みを始めた時刻） */
  measureLoad(tableId: string, startedAt: number): void;
  focusGrid(): void;
};

/** 今の画面の言語で書き出す Excel 形式の本文のフォント（engine/file/xlsx.ts の recommendedFont と同じ） */
export const recommendedFontName = () => (locale === "ja" ? "BIZ UDゴシック" : "Noto Sans Mono");
/** 元のファイルのフォントが、今の言語で書き出すフォントと同じか（同じなら「フォントを変えます」と知らせない） */
const isRecommendedFont = (name: string) =>
  locale === "ja" ? /^BIZ ?UD ?(ゴシック|Gothic)$/i.test(name.trim()) : /^Noto ?Sans ?Mono$/i.test(name.trim());

/** 終わったときの知らせに、Excel 形式に書き出すとき Excel の決まりに合わせて変えた名前の知らせを足す（なければそのまま） */
export function withRenamed(done: string, renamed: readonly RenamedName[]): string {
  if (renamed.length === 0) return done;
  const shown = renamed.slice(0, 3).map((r) => (r.kind === "sheet" ? msg.app.renamedSheet(r.from, r.to) : msg.app.renamedTable(r.from, r.to)));
  const more = renamed.length > 3 ? msg.app.renamedMore(renamed.length - 3) : "";
  return msg.app.sentences(done, msg.app.renamedNotice(shown.join(msg.app.listSeparator) + more));
}

/** CSV・TSV（区切りは計算エンジンがファイル名と中身から決める） */
function isCsvFile(file: File): boolean {
  return /\.(csv|tsv|txt)$/i.test(file.name) || file.type === "text/csv" || file.type === "text/tab-separated-values";
}

/** Excel 形式（.xlsx・.xlsm・.xls） */
function isExcelFile(file: File): boolean {
  return /\.(xlsx|xlsm|xls)$/i.test(file.name);
}

/** 専用ファイル（.frogel） */
function isFrogelFile(file: File): boolean {
  return /\.frogel$/i.test(file.name);
}

export class BookFiles {
  private state: BookFilesState = { target: null, downloaded: false, saving: false };
  private readonly listeners = new Set<() => void>();
  /** 裏で行っている保存 */
  private savingRun: Promise<boolean> | null = null;
  /** 保存中にもう一度頼まれた保存（今の保存が終わってから1回だけ） */
  private queuedSave: Promise<boolean> | null = null;
  /** 外で変わっていないか確かめているところか（重ねて確かめない） */
  private checkingOutside = false;
  /** 保存していない変更があって読み直さなかった、外の変更の時刻（同じ変更で何度も知らせない） */
  private outsideNoticed: number | null = null;

  constructor(
    readonly access: FileAccess,
    private readonly ui: BookFilesUi,
  ) {}

  // ---- 画面に出す状態（React の useSyncExternalStore から読む） ----

  getState = (): BookFilesState => this.state;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private update(patch: Partial<BookFilesState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  /** 手元のファイルに直接保存できるか（Chrome・Edge） */
  get canWriteInPlace(): boolean {
    return this.access.canWriteInPlace;
  }
  /** 裏で保存しているところか（そのあいだはファイルを開かない） */
  get isSaving(): boolean {
    return this.savingRun !== null;
  }

  /** 別のブックを開いた。保存先を覚え直す（手元のファイルに保存できないブラウザでは覚えない） */
  bookOpened(target: FileTarget | null): void {
    this.update({ target: this.access.canWriteInPlace ? target : null, downloaded: false });
  }

  // ---- 開く ----

  /** 「開く」。手元のファイルに保存できるなら、選ぶ画面からファイルの場所ごと受け取る（あとで上書きできるように） */
  chooseToOpen = async (): Promise<void> => {
    if (this.isSaving) {
      this.ui.error(msg.app.saving);
      return;
    }
    try {
      const picked = await this.access.pickToOpen();
      if (picked) await this.open(picked);
    } catch (e) {
      this.ui.fail(e);
    }
  };

  /**
   * インストールしたアプリで .frogel・CSV・TSV・Excel をダブルクリックして開いたファイルを受け取り始める（エンジンの準備ができてから1回だけ呼ぶ）。
   * manifest の launch_handler を navigate-new にしてあるので、ダブルクリックのたびに新しい窓で開く
   */
  listenLaunch(): void {
    this.access.onLaunch((file) => void this.open(file));
  }

  /** ドロップされたファイルを開く。「開く」から選んだときと同じく、新しいブックとして開く（開けないファイルは理由を出して断る） */
  openDropped = async (data: DataTransfer): Promise<void> => {
    const dropped = await this.access.fromDrop(data);
    if (dropped) await this.open(dropped);
  };

  /**
   * ファイルを新しいブックとして開く（「開く」・ドラッグ＆ドロップ・隠したファイル選択の欄）。
   * CSV・TSV の型は値から推測し、確かめる画面は出さない（違っていれば「列の設定」で直してもらう）
   */
  open = async ({ file, handle }: OpenedFile): Promise<void> => {
    const engine = this.ui.engine();
    if (!engine || this.ui.isBusy()) return;
    if (this.isSaving) {
      this.ui.error(msg.app.saving);
      return;
    }
    const excel = isExcelFile(file);
    const csv = !excel && isCsvFile(file);
    if (!csv && !excel && !isFrogelFile(file)) {
      this.ui.error(/\.xlsb$/i.test(file.name) ? msg.app.cannotOpenXlsb(file.name) : msg.app.cannotOpen(file.name));
      return;
    }
    if (!(await this.ui.commitEdit())) {
      this.ui.error(msg.app.invalidEditOpen);
      return;
    }
    this.ui.setSwitching(true);
    if (!(await this.confirmDiscard())) {
      this.ui.setSwitching(false);
      return;
    }
    await this.load(file, handle, csv ? "openCsv" : excel ? "openExcel" : null);
  };

  /**
   * ファイルを読んで表示する（開く・読み直し）。kind が null なら .frogel。
   * reload なら、開いていた表・スクロールの位置・選んだセルを残し、真ん中の進み具合は出さない（1手ずつ書き戻すマクロで、画面がちらつかないように）
   */
  private async load(file: File, handle: FileSystemFileHandle | null, kind: "openCsv" | "openExcel" | null, reload = false): Promise<void> {
    const engine = this.ui.engine();
    if (!engine) {
      this.ui.setSwitching(false);
      return;
    }
    // 開くときは open が先に切り替え中にしてある
    if (reload) this.ui.setSwitching(true);
    const startedAt = performance.now();
    const label = msg.app.opening(file.name);
    const header = reload ? this.ui.headerProgress(msg.app.reloading(file.name)) : null;
    if (!reload) this.ui.setBusy({ label, loaded: 0, total: 0 });
    try {
      const onProgress = header ? header.progress : (loaded: number, total: number) => this.ui.setBusy({ label, loaded, total });
      const request = { file, fileName: file.name };
      let r = kind
        ? await engine.request({ type: kind, ...request }, onProgress)
        : { notice: null, ...(await engine.request({ type: "openFile", ...request }, onProgress)) };
      // 10万字を超えるセルがあれば、切り詰めて開くか聞いてから開き直す（黙って削らない）
      if (kind && !r.ok && "needTruncate" in r && r.needTruncate) {
        this.ui.setBusy(null);
        if (!(await this.ui.askTruncate(msg.app.openTitle(file.name), r.message, msg.app.truncateOpen))) return;
        this.ui.setBusy({ label, loaded: 0, total: 0 });
        r = await engine.request({ type: kind, ...request, truncateLongText: true }, onProgress);
      }
      if (!r.ok) {
        this.ui.error(r.message);
        return;
      }
      this.ui.showBook(r, reload);
      // 手元のファイルに保存できるなら、開いたファイルを保存先として覚える（選ぶ画面を使わずに開いたときは、初めの保存で場所を選ぶ）
      this.bookOpened({
        handle,
        name: file.name,
        format: formatOfName(file.name),
        lastModified: handle ? file.lastModified : null,
        overwriteChecked: false,
        font: "font" in r && typeof r.font === "string" ? r.font : null,
      });
      // 読み込みを始めてから、表が描けるまでを測る
      if (kind && r.activeTableId) this.ui.measureLoad(r.activeTableId, startedAt);
      this.ui.notice(reload ? msg.app.reloadedOutside(file.name) : (r.notice ?? msg.app.opened(file.name)));
      if (!reload) this.ui.focusGrid();
    } catch (e) {
      this.ui.fail(e);
    } finally {
      this.ui.setSwitching(false);
      header?.done();
      if (!reload) this.ui.setBusy(null);
    }
  }

  // ---- 外で変わったファイルの読み直し ----

  /**
   * 開いている .frogel が外（マクロなど）で書き換えられていないか、1回確かめる。変わっていれば読み直す。
   * 保存していない変更があれば読み直さず、1回だけ知らせる（保存すると外の変更は消える。「保存」のときにも確かめる）。
   * 保存・読み込み・入力の途中なら、何もしない（次に確かめるときにまた見る）
   */
  checkOutside = async (): Promise<void> => {
    const target = this.state.target;
    if (!this.access.canWriteInPlace || !target?.handle || target.format !== "frogel" || target.lastModified === null) return;
    if (this.checkingOutside || this.isSaving || this.ui.isBusy() || this.ui.isInteracting()) return;
    this.checkingOutside = true;
    try {
      const file = await this.access.read(target.handle);
      // 確かめているあいだに、別のブックを開いたり保存したりしたら、やめる
      if (!file || file.lastModified === target.lastModified || this.state.target !== target || this.isSaving) return;
      // 同じ変更は1回だけ扱う（知らせたもの・読み直しに失敗したものを、確かめるたびに繰り返さない）
      if (this.outsideNoticed === file.lastModified) return;
      this.outsideNoticed = file.lastModified;
      if (this.ui.hasUnsaved()) {
        this.ui.notice(msg.app.changedOutsideUnsaved(file.name));
        return;
      }
      await this.load(file, target.handle, null, true);
    } catch (e) {
      this.ui.fail(e);
    } finally {
      this.checkingOutside = false;
    }
  };

  /**
   * 開いている .frogel の見張りを始める。intervalMs ごとに確かめ、タブが隠れているあいだは確かめない（戻ったときにすぐ確かめる）。
   * FileSystemObserver のあるブラウザでは、変わったときにもすぐ確かめる。止める関数を返す
   */
  watchOutside(intervalMs = 500): () => void {
    if (!this.access.canWriteInPlace) return () => undefined;
    const check = () => {
      if (document.visibilityState === "visible") void this.checkOutside();
    };
    const timer = setInterval(check, intervalMs);
    document.addEventListener("visibilitychange", check);
    const stopObserver = this.observe(check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      stopObserver();
    };
  }

  /** FileSystemObserver（Chrome の新しい版）で、開いているファイルの変更を受け取る。ないブラウザでは何もしない */
  private observe(onChange: () => void): () => void {
    type Observer = { observe(handle: FileSystemHandle): Promise<void>; disconnect(): void };
    const Ctor = (globalThis as unknown as { FileSystemObserver?: new (callback: () => void) => Observer }).FileSystemObserver;
    if (!Ctor) return () => undefined;
    const observer = new Ctor(onChange);
    let watched: FileSystemFileHandle | null = null;
    const follow = () => {
      const handle = this.state.target?.format === "frogel" ? (this.state.target.handle ?? null) : null;
      if (handle === watched) return;
      observer.disconnect();
      watched = handle;
      if (handle) void observer.observe(handle).catch(() => undefined);
    };
    follow();
    const off = this.subscribe(follow);
    return () => {
      off();
      observer.disconnect();
    };
  }

  /**
   * 保存していない変更があれば「保存する／保存しない／キャンセル」を聞く（ファイルを開く前・読み込み直す前）。
   * 続けてよければ true（保存できなかったときやキャンセルなら false）
   */
  confirmDiscard = async (): Promise<boolean> => {
    if (!this.ui.hasUnsaved()) return true;
    const choice = await this.ui.askUnsaved();
    if (choice === "cancel") return false;
    if (choice === "discard") return true;
    return this.save();
  };

  // ---- 保存 ----

  /** 保存する。手元のファイルに保存できるなら、開いたファイルに上書きする（新しいブックなら保存先を聞く）。保存できたら true */
  save = async (): Promise<boolean> => {
    if (!this.ui.engine()) return false;
    // 裏で保存しているあいだに頼まれたら、終わってから1回だけ続けて保存する（何回押しても1回）
    if (this.savingRun) {
      this.queuedSave ??= this.savingRun.then(() => {
        this.queuedSave = null;
        return this.save();
      });
      return this.queuedSave;
    }
    // 入力中のセルは先に確定する。型に合わなければ保存しない
    if (!(await this.ui.commitEdit())) {
      this.ui.error(msg.app.invalidEditSave);
      return false;
    }
    if (this.ui.isBlank()) {
      this.ui.notice(msg.app.labeled(msg.commands.save, nothingToSave()));
      return false;
    }
    if (!this.access.canWriteInPlace) return this.downloadBook();
    const target = this.state.target;
    // 開いたファイルに上書きする（.xls・.xlsm には書けないので、保存先を選んでもらう）
    if (target?.handle && target.format !== null && target.format !== "xls") return this.writeBook({ ...target, handle: target.handle, format: target.format }, false);
    return this.saveAsFile();
  };

  /** 「名前を付けて保存」。場所・名前・形式を選んで保存する。手元のファイルに保存できないブラウザでは、ダウンロードの形式を選ぶ */
  saveAs = async (): Promise<boolean> => {
    if (!this.ui.engine()) return false;
    if (!this.access.canWriteInPlace) {
      this.ui.openDownloadMenu();
      return false;
    }
    if (!(await this.ui.commitEdit())) {
      this.ui.error(msg.app.invalidEditSave);
      return false;
    }
    if (this.ui.isBlank()) {
      this.ui.notice(msg.app.labeled(msg.commands.saveAs, nothingToSave()));
      return false;
    }
    return this.saveAsFile();
  };

  /** 選んだ形式でファイルを作り、ダウンロードする。CSV・TSV は開いているテーブルだけ */
  download = async (format: FileFormat): Promise<void> => {
    const engine = this.ui.engine();
    if (!engine) return;
    if (!(await this.ui.commitEdit())) {
      this.ui.error(msg.app.invalidEditDownload);
      return;
    }
    const tableId = this.ui.activeTableId();
    const table = format === "csv" || format === "tsv";
    if (table && !tableId) {
      this.ui.error(msg.app.noTableFor(format.toUpperCase()));
      return;
    }
    // ブック全体のファイルは、ブックの名前がファイルの名前になる（CSV・TSV はテーブルの名前）
    if (!table && !(await this.ensureBookName())) return;
    // 表の真ん中には出さず、上の帯に「書き出し中… 45%」と出す（ブックのダウンロードは「保存中…」）
    const busyView = this.ui.headerProgress(table || format === "xlsx" ? msg.app.exportingProgress : msg.app.savingProgress);
    try {
      const onProgress = busyView.progress;
      let renamed: RenamedName[] = [];
      let r;
      if (table && tableId) {
        r = await engine.request({ type: "exportCsv", tableId, delimiter: format === "tsv" ? "\t" : "," }, onProgress);
      } else if (format === "xlsx") {
        r = await engine.request({ type: "exportXlsx" }, onProgress);
        if (r.ok) renamed = r.renamed;
      } else {
        r = await engine.request({ type: "saveFile" }, onProgress);
      }
      if (!r.ok) {
        this.ui.error(r.message);
        return;
      }
      this.access.download(r.file, r.fileName);
      this.ui.notice(withRenamed(msg.app.downloaded(r.fileName), renamed));
    } catch (e) {
      this.ui.fail(e);
    } finally {
      busyView.done();
    }
  };

  /**
   * ブックに名前が付いていなければ、ダウンロードの前に名前を聞いて付ける（ファイルの名前になり、上の帯にも出す）。
   * 名前を付けずにやめたら false
   */
  private async ensureBookName(): Promise<boolean> {
    const engine = this.ui.engine();
    if (!engine) return false;
    if (this.ui.book().named) return true;
    const name = await this.ui.askBookName();
    if (name === null) return false;
    const r = await engine.request({ type: "setBookName", name });
    this.ui.setBook(r.book);
    return r.book.named;
  }

  /**
   * 手元のファイルに保存できないブラウザ（Safari・Firefox）の保存：Frogel 形式（.frogel）のファイルをダウンロードする。
   * ダウンロードできたかはページからは分からないので、作って渡せたら保存済みにする（決めた作り。2026-12-11）。
   * 保存済みにしないと、ダウンロードできたあとも閉じるたびに聞き続けることになるため。
   * 代わりに、知らせでブラウザのダウンロードの一覧を確かめるよう伝える
   */
  private async downloadBook(): Promise<boolean> {
    const engine = this.ui.engine();
    if (!engine) return false;
    if (!(await this.ensureBookName())) return false;
    const busyView = this.ui.headerProgress(msg.app.savingProgress);
    try {
      const r = await engine.request({ type: "fileContent", format: "frogel" }, busyView.progress);
      if (!r.ok) {
        this.ui.error(r.message);
        return false;
      }
      this.access.download(r.file, r.fileName);
      const done = await engine.request({ type: "fileSaved", revision: r.revision, name: this.ui.book().name });
      this.ui.setBook(done.book);
      this.update({ downloaded: true });
      this.ui.notice(withRenamed(msg.app.savedByDownload(r.fileName), r.renamed));
      return true;
    } catch (e) {
      this.ui.fail(e);
      return false;
    } finally {
      busyView.done();
    }
  }

  /** 保存する場所・名前・形式を選んで、手元のファイルに保存する。初めは開いたときの形式（.xls・.xlsm なら .xlsx、新しいブックなら .frogel）を出す */
  private async saveAsFile(): Promise<boolean> {
    const access = this.access;
    if (!access.canWriteInPlace) return false;
    const current = this.state.target?.format ?? null;
    const preferred: FileFormat = current === null ? "frogel" : current === "xls" ? "xlsx" : current;
    let handle: FileSystemFileHandle | null;
    try {
      handle = await access.pickToSave(`${this.ui.book().name}.${preferred}`, preferred);
    } catch (e) {
      this.ui.fail(e);
      return false;
    }
    if (!handle) return false;
    const format = formatOfName(handle.name);
    if (format === null || format === "xls") {
      this.ui.error(msg.app.badExtension(handle.name));
      return false;
    }
    // CSV・TSV は値だけになるので、書く前に確かめる（開いたファイルへの初めての上書きと同じ説明）。やめたら書かず、保存先も変えない
    if (format === "csv" || format === "tsv") {
      const ok = await this.ui.confirm({ title: msg.app.saveTextTitle(handle.name), paragraphs: [msg.app.overwriteText(FORMAT_LABELS[format])], confirmLabel: msg.commands.save });
      if (!ok) return false;
    }
    return this.writeBook({ handle, name: handle.name, format, lastModified: null, overwriteChecked: true, font: this.state.target?.font ?? null }, true);
  }

  /**
   * 手元のファイルに保存する。isNew は「名前を付けて保存」で選んだばかりのファイル（確かめずに書く）。
   * 開いたファイルに初めて上書きするとき（Excel・CSV・TSV）と、開いたあとにほかで書き換えられていたときは、先に確かめる
   */
  private async writeBook(target: FileTarget & { handle: FileSystemFileHandle; format: FileFormat }, isNew: boolean): Promise<boolean> {
    const engine = this.ui.engine();
    const access = this.access;
    if (!engine || !access.canWriteInPlace) return false;
    const { handle, format } = target;
    if (!isNew && !target.overwriteChecked && format !== "frogel") {
      // 元のフォントが今の言語で書き出すフォントでなければ、変えることと、その理由を書く
      const otherFont = format === "xlsx" && target.font !== null && !isRecommendedFont(target.font) ? target.font : null;
      const ok = await this.ui.confirm({
        title: msg.app.overwriteTitle(target.name),
        paragraphs:
          format === "xlsx"
            ? [msg.app.overwriteXlsx, ...(otherFont ? [msg.app.overwriteFont(otherFont, recommendedFontName())] : [])]
            : [msg.app.overwriteText(FORMAT_LABELS[format])],
        confirmLabel: msg.app.overwrite,
      });
      if (!ok) return false;
    }
    if (!isNew && target.lastModified !== null) {
      const now = await access.lastModified(handle);
      if (now !== null && now !== target.lastModified) {
        const ok = await this.ui.confirm({
          title: msg.app.overwriteTitle(target.name),
          paragraphs: [msg.app.changedOutside],
          confirmLabel: msg.app.overwrite,
          danger: true,
        });
        if (!ok) return false;
      }
    }
    // 保存は裏で行う：表の真ん中には何も出さず、上の帯に「保存中… 45%」と出す（上書き保存も名前を付けて保存も）
    const busyView = this.ui.headerProgress(msg.app.savingProgress);
    const run = (async () => {
      try {
        // 保存する中身は、ここで頼んだ時点のもの（このあとの入力は次の保存に入る）
        const r = await engine.request({ type: "fileContent", format }, busyView.progress);
        if (!r.ok) {
          this.ui.error(r.message);
          return false;
        }
        const lastModified = await access.write(handle, r.file);
        const done = await engine.request({ type: "fileSaved", revision: r.revision, name: baseName(handle.name) });
        this.ui.setBook(done.book);
        // 続けて保存するときに、書き換えられたと見誤らないよう、すぐ覚え直す
        this.update({ target: { handle, name: handle.name, format, lastModified, overwriteChecked: true, font: format === "xlsx" ? recommendedFontName() : target.font } });
        this.ui.notice(withRenamed(msg.app.savedTo(handle.name), r.renamed));
        return true;
      } catch (e) {
        if (e instanceof FileWriteError) this.ui.error(e.message);
        else this.ui.fail(e);
        return false;
      } finally {
        busyView.done();
      }
    })();
    this.savingRun = run;
    this.update({ saving: true });
    try {
      return await run;
    } finally {
      this.savingRun = null;
      this.update({ saving: false });
    }
  }
}
