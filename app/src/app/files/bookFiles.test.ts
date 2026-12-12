import { describe, expect, it } from "vitest";
import { msg } from "../../shared/i18n";
import type { BookInfo, EngineRequestBody, FileFormat } from "../../shared/protocol";
import { BookFiles, type BookEngine, type BookFilesUi, type ConfirmAsk, type FileTarget, type OpenedBook, type UnsavedChoice } from "./bookFiles";
import type { DownloadOnlyFileAccess, LocalFileAccess, OpenedFile } from "./fileAccess";

// 保存・読み込みの入口（BookFiles）の手順。エンジン・ブラウザ・画面は偽物にする

/** 偽物のファイルの場所（名前だけ使う） */
const handle = (name: string) => ({ name, kind: "file" }) as unknown as FileSystemFileHandle;

/** 偽物のエンジン。頼まれたものを覚え、決まった答えを返す */
function fakeEngine(initial: BookInfo = { name: "Book", named: false }) {
  const requests: EngineRequestBody[] = [];
  let book = initial;
  let revision = 0;
  /** fileContent を待たせる（保存中にもう一度頼まれたときを試す） */
  let hold: Promise<void> | null = null;
  const engine: BookEngine = {
    request: (async (body: EngineRequestBody) => {
      requests.push(body);
      switch (body.type) {
        case "fileContent":
          if (hold) await hold;
          return { ok: true, file: new Blob(["x"]), fileName: `${book.name}.${body.format}`, revision: ++revision, renamed: [] };
        case "fileSaved":
          book = { name: body.name, named: true };
          return { ok: true, book, saved: true };
        case "setBookName":
          book = { name: body.name, named: true };
          return { book };
        case "exportXlsx":
          return { ok: true, file: new Blob(["x"]), fileName: `${book.name}.xlsx`, renamed: [] };
        case "openFile":
        case "openCsv":
        case "openExcel": {
          if (body.file.size === 0) return { ok: false, message: `「${body.fileName}」を開けませんでした` };
          if (body.type !== "openFile" && body.file.size > 100 && !body.truncateLongText) return { ok: false, message: "長い", needTruncate: true };
          book = { name: body.fileName.replace(/\.[^.]*$/, ""), named: true };
          const opened = { ok: true, workbook: { tables: [], constants: [], undoLabel: null, redoLabel: null, blank: false }, activeTableId: "t1", book, notice: null };
          return body.type === "openExcel" ? { ...opened, font: "游ゴシック" } : opened;
        }
        case "exportCsv":
          return { ok: true, file: new Blob(["x"]), fileName: `テーブル1.${body.delimiter === "\t" ? "tsv" : "csv"}` };
        default:
          throw new Error(`偽物のエンジンが知らない頼み：${body.type}`);
      }
    }) as BookEngine["request"],
  };
  return {
    engine,
    requests,
    types: () => requests.map((r) => r.type),
    holdContent(): () => void {
      let release!: () => void;
      hold = new Promise((r) => (release = r));
      return () => {
        hold = null;
        release();
      };
    },
  };
}

type Answers = {
  confirm?: boolean[];
  bookName?: (string | null)[];
  commitEdit?: boolean;
  blank?: boolean;
  activeTableId?: string | null;
  unsaved?: boolean;
  unsavedChoice?: UnsavedChoice;
  truncate?: boolean;
  busy?: boolean;
  interacting?: boolean;
};

/** 偽物の画面。出したもの（確かめ・知らせ・誤り）を覚え、聞かれたら answers の順に答える */
function fakeUi(engine: BookEngine, answers: Answers = {}) {
  const confirms: ConfirmAsk[] = [];
  const notices: string[] = [];
  const errors: string[] = [];
  let book: BookInfo = { name: "Book", named: false };
  let askedName = 0;
  let downloadMenu = 0;
  const shown: OpenedBook[] = [];
  const keptViews: boolean[] = [];
  const switching: boolean[] = [];
  const truncateAsks: string[] = [];
  const measured: string[] = [];
  let askedUnsaved = 0;
  const confirmAnswers = [...(answers.confirm ?? [])];
  const nameAnswers = [...(answers.bookName ?? [])];
  const ui: BookFilesUi = {
    engine: () => engine,
    book: () => book,
    setBook: (b) => (book = b),
    isBlank: () => answers.blank ?? false,
    commitEdit: async () => answers.commitEdit ?? true,
    confirm: async (ask) => {
      confirms.push(ask);
      return confirmAnswers.shift() ?? true;
    },
    askBookName: async () => {
      askedName++;
      return nameAnswers.shift() ?? null;
    },
    headerProgress: () => ({ progress: () => {}, done: () => {} }),
    notice: (t) => notices.push(t),
    error: (t) => errors.push(t),
    fail: (e) => errors.push(String(e)),
    openDownloadMenu: () => downloadMenu++,
    activeTableId: () => (answers.activeTableId === undefined ? "t1" : answers.activeTableId),
    hasUnsaved: () => answers.unsaved ?? false,
    askUnsaved: async () => {
      askedUnsaved++;
      return answers.unsavedChoice ?? "cancel";
    },
    isBusy: () => answers.busy ?? false,
    isInteracting: () => answers.interacting ?? false,
    setBusy: () => {},
    setSwitching: (on) => switching.push(on),
    askTruncate: async (title) => {
      truncateAsks.push(title);
      return answers.truncate ?? false;
    },
    showBook: (b, keepView) => {
      shown.push(b);
      keptViews.push(keepView ?? false);
    },
    measureLoad: (tableId) => measured.push(tableId),
    focusGrid: () => {},
  };
  return {
    ui,
    confirms,
    notices,
    errors,
    book: () => book,
    setBook: (b: BookInfo) => (book = b),
    askedName: () => askedName,
    downloadMenu: () => downloadMenu,
    shown,
    keptViews,
    switching,
    truncateAsks,
    measured,
    askedUnsaved: () => askedUnsaved,
  };
}

/** 偽物の Chrome・Edge（手元のファイルに書ける） */
function fakeLocal(options: { saveAs?: (string | null)[]; modified?: number | null; current?: File | null } = {}) {
  const written: string[] = [];
  const downloads: string[] = [];
  const picks: { suggestedName: string; preferred: FileFormat }[] = [];
  const saveAs = [...(options.saveAs ?? [])];
  const access: LocalFileAccess = {
    canWriteInPlace: true,
    pickToOpen: async (): Promise<OpenedFile | null> => null,
    fromDrop: async () => null,
    onLaunch: () => {},
    download: (_data, name) => downloads.push(name),
    pickToSave: async (suggestedName, preferred) => {
      picks.push({ suggestedName, preferred });
      const name = saveAs.shift();
      return name ? handle(name) : null;
    },
    write: async (h) => {
      written.push(h.name);
      return 1000 + written.length;
    },
    lastModified: async () => (options.modified === undefined ? null : options.modified),
    read: async () => options.current ?? null,
  };
  return { access, written, downloads, picks };
}

/** 偽物の Safari・Firefox（保存はダウンロード） */
function fakeDownloadOnly() {
  const downloads: string[] = [];
  const access: DownloadOnlyFileAccess = {
    canWriteInPlace: false,
    pickToOpen: async () => null,
    fromDrop: async () => null,
    onLaunch: () => {},
    download: (_data, name) => downloads.push(name),
  };
  return { access, downloads };
}

const opened = (name: string, format: FileTarget["format"], extra: Partial<FileTarget> = {}): FileTarget => ({
  handle: handle(name),
  name,
  format,
  lastModified: 500,
  overwriteChecked: false,
  font: null,
  ...extra,
});

describe("BookFiles：Safari・Firefox の保存（ダウンロード）", () => {
  it("名前のないブックは、先に名前を聞く。やめたらダウンロードしない。名前を入れたら、その名前でダウンロードし、保存済みにする", async () => {
    const e = fakeEngine();
    const f = fakeDownloadOnly();
    const u = fakeUi(e.engine, { bookName: [null, "12月の見積"] });
    const files = new BookFiles(f.access, u.ui);

    expect(await files.save()).toBe(false);
    expect(u.askedName()).toBe(1);
    expect(f.downloads).toEqual([]);
    expect(files.getState().downloaded).toBe(false);

    expect(await files.save()).toBe(true);
    expect(f.downloads).toEqual(["12月の見積.frogel"]);
    expect(u.book()).toEqual({ name: "12月の見積", named: true });
    expect(files.getState().downloaded).toBe(true);
    expect(u.notices.at(-1)).toBe("「12月の見積.frogel」をダウンロードしました。ブラウザのダウンロードの一覧で、保存できたかを確かめてください");

    // 名前が付いたので、次は聞かない
    expect(await files.save()).toBe(true);
    expect(u.askedName()).toBe(2);
  });

  it("「名前を付けて保存」は、ダウンロードの形式のメニューを出す", async () => {
    const e = fakeEngine();
    const u = fakeUi(e.engine);
    const files = new BookFiles(fakeDownloadOnly().access, u.ui);
    expect(await files.saveAs()).toBe(false);
    expect(u.downloadMenu()).toBe(1);
  });

  it("Excel 形式のダウンロードも名前を聞く。CSV・TSV はテーブルの名前なので聞かない。開いているテーブルがなければ断る", async () => {
    const e = fakeEngine();
    const f = fakeDownloadOnly();
    const u = fakeUi(e.engine, { bookName: ["売上"] });
    const files = new BookFiles(f.access, u.ui);
    await files.download("csv");
    expect(u.askedName()).toBe(0);
    await files.download("xlsx");
    expect(u.askedName()).toBe(1);
    expect(f.downloads).toEqual(["テーブル1.csv", "売上.xlsx"]);

    const none = fakeUi(e.engine, { activeTableId: null });
    await new BookFiles(f.access, none.ui).download("tsv");
    expect(none.errors).toEqual(["TSV にするテーブルがありません。左の一覧でテーブルを選んでください"]);
  });
});

describe("BookFiles：Chrome・Edge の保存（手元のファイル）", () => {
  it("新しいブックは保存先を聞き（初めは Book.frogel）、2回目からはそのファイルに上書きする", async () => {
    const e = fakeEngine();
    const f = fakeLocal({ saveAs: ["見積.frogel"] });
    const u = fakeUi(e.engine);
    const files = new BookFiles(f.access, u.ui);

    expect(await files.save()).toBe(true);
    expect(f.picks).toEqual([{ suggestedName: "Book.frogel", preferred: "frogel" }]);
    expect(f.written).toEqual(["見積.frogel"]);
    expect(files.getState().target).toMatchObject({ name: "見積.frogel", format: "frogel", overwriteChecked: true, lastModified: 1001 });
    expect(u.book()).toEqual({ name: "見積", named: true });
    expect(u.notices.at(-1)).toBe("「見積.frogel」に保存しました");

    expect(await files.save()).toBe(true);
    expect(f.picks).toHaveLength(1);
    expect(f.written).toEqual(["見積.frogel", "見積.frogel"]);
    expect(u.confirms).toEqual([]);
  });

  it("開いた Excel のファイルに初めて上書きするときは、消えるものとフォントを変えることを書いて確かめる。やめたら書かない。一度上書きしたら次は聞かない", async () => {
    const e = fakeEngine();
    const f = fakeLocal();
    const u = fakeUi(e.engine, { confirm: [false, true] });
    const files = new BookFiles(f.access, u.ui);
    files.bookOpened(opened("売上.xlsx", "xlsx", { font: "游ゴシック", lastModified: null }));

    expect(await files.save()).toBe(false);
    expect(f.written).toEqual([]);
    expect(u.confirms[0]!.title).toBe("「売上.xlsx」に上書き保存");
    expect(u.confirms[0]!.paragraphs).toHaveLength(2);
    expect(u.confirms[0]!.paragraphs[1]).toContain("元の「游ゴシック」から BIZ UDゴシック に変えます");

    expect(await files.save()).toBe(true);
    expect(f.written).toEqual(["売上.xlsx"]);
    expect(files.getState().target).toMatchObject({ overwriteChecked: true, font: "BIZ UDゴシック" });
    expect(await files.save()).toBe(true);
    expect(u.confirms).toHaveLength(2);
  });

  it("名前を付けて保存で CSV・TSV を選んだら、書く前に値だけになることを確かめる。やめたら書かず、保存先も変えない。保存したら次の上書きでは聞かない", async () => {
    const e = fakeEngine();
    const f = fakeLocal({ saveAs: ["売上.csv", "売上.tsv"] });
    const u = fakeUi(e.engine, { confirm: [false, true] });
    const files = new BookFiles(f.access, u.ui);
    files.bookOpened(opened("見積.frogel", "frogel"));

    expect(await files.saveAs()).toBe(false);
    expect(u.confirms[0]).toMatchObject({ title: "「売上.csv」に保存", confirmLabel: "保存" });
    expect(u.confirms[0]!.paragraphs[0]).toContain("CSV には値だけを書きます");
    expect(f.written).toEqual([]);
    expect(files.getState().target).toMatchObject({ name: "見積.frogel", format: "frogel" });

    expect(await files.saveAs()).toBe(true);
    expect(u.confirms[1]!.paragraphs[0]).toContain("TSV には値だけを書きます");
    expect(f.written).toEqual(["売上.tsv"]);
    expect(files.getState().target).toMatchObject({ name: "売上.tsv", format: "tsv", overwriteChecked: true });

    expect(await files.save()).toBe(true);
    expect(u.confirms).toHaveLength(2);
    expect(f.written).toEqual(["売上.tsv", "売上.tsv"]);
  });

  it("名前を付けて保存で .frogel・Excel 形式を選んだときは、確かめずに書く", async () => {
    const e = fakeEngine();
    const f = fakeLocal({ saveAs: ["見積.frogel", "見積.xlsx"] });
    const u = fakeUi(e.engine);
    const files = new BookFiles(f.access, u.ui);
    expect(await files.saveAs()).toBe(true);
    expect(await files.saveAs()).toBe(true);
    expect(u.confirms).toEqual([]);
    expect(f.written).toEqual(["見積.frogel", "見積.xlsx"]);
  });

  it("CSV に初めて上書きするときは、値だけになることを確かめる。元のフォントが BIZ UDゴシックなら、Excel でもフォントのことは書かない", async () => {
    const e = fakeEngine();
    const csv = fakeUi(e.engine);
    const files = new BookFiles(fakeLocal().access, csv.ui);
    files.bookOpened(opened("売上.csv", "csv", { lastModified: null }));
    await files.save();
    expect(csv.confirms[0]!.paragraphs[0]).toContain("CSV には値だけを書きます");

    const xlsx = fakeUi(e.engine);
    const files2 = new BookFiles(fakeLocal().access, xlsx.ui);
    files2.bookOpened(opened("売上.xlsx", "xlsx", { font: "BIZ UDゴシック", lastModified: null }));
    await files2.save();
    expect(xlsx.confirms[0]!.paragraphs).toHaveLength(1);
  });

  it("開いたあとにほかで書き換えられていたら、上書きしてよいか確かめる", async () => {
    const e = fakeEngine();
    const f = fakeLocal({ modified: 999 });
    const u = fakeUi(e.engine, { confirm: [false] });
    const files = new BookFiles(f.access, u.ui);
    files.bookOpened(opened("見積.frogel", "frogel", { lastModified: 500 }));
    expect(await files.save()).toBe(false);
    expect(u.confirms).toEqual([expect.objectContaining({ danger: true, paragraphs: [expect.stringContaining("ほかのアプリなどで書き換えられています")] })]);
    expect(f.written).toEqual([]);
  });

  it(".xls には書けないので、保存先を選んでもらう（初めは .xlsx）。.xls を選んだら理由を出して断る", async () => {
    const e = fakeEngine({ name: "古い表", named: true });
    const f = fakeLocal({ saveAs: ["古い表.xls"] });
    const u = fakeUi(e.engine);
    u.setBook({ name: "古い表", named: true });
    const files = new BookFiles(f.access, u.ui);
    files.bookOpened(opened("古い表.xls", "xls"));
    expect(await files.save()).toBe(false);
    expect(f.picks).toEqual([{ suggestedName: "古い表.xlsx", preferred: "xlsx" }]);
    expect(u.errors).toEqual(["「古い表.xls」には保存できません。ファイル名の最後を .frogel・.xlsx・.csv・.tsv のどれかにしてください"]);
  });

  it("保存中にもう一度頼まれたら、何回頼まれても、終わってから1回だけ続けて保存する。保存中は saving", async () => {
    const e = fakeEngine();
    const f = fakeLocal();
    const u = fakeUi(e.engine);
    const files = new BookFiles(f.access, u.ui);
    files.bookOpened(opened("見積.frogel", "frogel", { lastModified: null }));
    const release = e.holdContent();
    const first = files.save();
    await Promise.resolve();
    expect(files.isSaving).toBe(true);
    expect(files.getState().saving).toBe(true);
    const second = files.save();
    const third = files.save();
    release();
    expect(await Promise.all([first, second, third])).toEqual([true, true, true]);
    expect(f.written).toEqual(["見積.frogel", "見積.frogel"]);
    expect(files.isSaving).toBe(false);
    expect(files.getState().saving).toBe(false);
  });

  it("何も入っていないブックは保存しない。入力中のセルが型に合わなければ保存しない", async () => {
    const e = fakeEngine();
    const blank = fakeUi(e.engine, { blank: true });
    const f = fakeLocal({ saveAs: ["a.frogel"] });
    expect(await new BookFiles(f.access, blank.ui).save()).toBe(false);
    expect(blank.notices[0]).toContain("保存");
    const invalid = fakeUi(e.engine, { commitEdit: false });
    expect(await new BookFiles(f.access, invalid.ui).save()).toBe(false);
    expect(invalid.errors[0]).toContain("入力中のセルの値が型に合わない");
    expect(f.written).toEqual([]);
  });

  it("Safari・Firefox では、開いたファイルを保存先として覚えない", () => {
    const files = new BookFiles(fakeDownloadOnly().access, fakeUi(fakeEngine().engine).ui);
    files.bookOpened(opened("見積.frogel", "frogel"));
    expect(files.getState().target).toBeNull();
  });
});

const file = (name: string, size = 10) => new File(["x".repeat(size)], name);

describe("BookFiles：開く", () => {
  it("開いたブックを表示し、Chrome・Edge なら開いたファイルを保存先として覚える（Excel は本文のフォントも）。CSV・Excel は表が描けるまでを測る", async () => {
    const e = fakeEngine();
    const u = fakeUi(e.engine);
    const files = new BookFiles(fakeLocal().access, u.ui);
    await files.open({ file: file("売上.xlsx"), handle: handle("売上.xlsx") });
    expect(u.shown).toHaveLength(1);
    expect(files.getState().target).toMatchObject({ name: "売上.xlsx", format: "xlsx", overwriteChecked: false, font: "游ゴシック" });
    expect(u.measured).toEqual(["t1"]);
    expect(u.notices.at(-1)).toBe("「売上.xlsx」を開きました");
    // 切り替えのあいだだけ表への入力を止める
    expect(u.switching).toEqual([true, false]);

    await files.open({ file: file("見積.frogel"), handle: null });
    expect(u.measured).toEqual(["t1"]);
    expect(files.getState().target).toMatchObject({ name: "見積.frogel", handle: null, lastModified: null });
  });

  it("開けない種類のファイルは理由を出して断る（.xlsb は別の案内）", async () => {
    const e = fakeEngine();
    const u = fakeUi(e.engine);
    const files = new BookFiles(fakeLocal().access, u.ui);
    await files.open({ file: file("メモ.docx"), handle: null });
    await files.open({ file: file("売上.xlsb"), handle: null });
    expect(u.errors).toHaveLength(2);
    expect(u.errors[0]).toContain("「メモ.docx」は開けません");
    expect(u.errors[1]).not.toBe(u.errors[0]);
    expect(e.requests).toEqual([]);
  });

  it("保存していない変更があれば聞く。キャンセルなら開かない。保存中は開かない", async () => {
    const e = fakeEngine();
    const u = fakeUi(e.engine, { unsaved: true, unsavedChoice: "cancel" });
    const files = new BookFiles(fakeLocal().access, u.ui);
    await files.open({ file: file("売上.csv"), handle: null });
    expect(u.askedUnsaved()).toBe(1);
    expect(u.shown).toEqual([]);
    expect(u.switching).toEqual([true, false]);

    const discard = fakeUi(e.engine, { unsaved: true, unsavedChoice: "discard" });
    await new BookFiles(fakeLocal().access, discard.ui).open({ file: file("売上.csv"), handle: null });
    expect(discard.shown).toHaveLength(1);

    const saving = fakeUi(e.engine);
    const f = fakeLocal();
    const files2 = new BookFiles(f.access, saving.ui);
    files2.bookOpened(opened("見積.frogel", "frogel", { lastModified: null }));
    const release = e.holdContent();
    const save = files2.save();
    await Promise.resolve();
    await files2.open({ file: file("売上.csv"), handle: null });
    await files2.chooseToOpen();
    expect(saving.errors).toEqual([msg.app.saving, msg.app.saving]);
    expect(saving.shown).toEqual([]);
    release();
    await save;
  });

  it("10万字を超えるセルがあれば、切り詰めて開くか聞く。やめたら開かない。切り詰めるなら開き直す", async () => {
    const e = fakeEngine();
    const no = fakeUi(e.engine, { truncate: false });
    await new BookFiles(fakeLocal().access, no.ui).open({ file: file("長文.csv", 200), handle: null });
    expect(no.truncateAsks).toEqual([msg.app.openTitle("長文.csv")]);
    expect(no.shown).toEqual([]);

    const yes = fakeUi(e.engine, { truncate: true });
    await new BookFiles(fakeLocal().access, yes.ui).open({ file: file("長文.csv", 200), handle: null });
    expect(yes.shown).toHaveLength(1);
    expect(e.requests.filter((r) => r.type === "openCsv").map((r) => r.type === "openCsv" && r.truncateLongText)).toEqual([undefined, undefined, true]);
  });

  it("読めなかったファイルは、エンジンの理由を出し、今のブックのまま", async () => {
    const e = fakeEngine();
    const u = fakeUi(e.engine);
    const files = new BookFiles(fakeLocal().access, u.ui);
    await files.open({ file: file("壊れた.frogel", 0), handle: null });
    expect(u.errors).toEqual(["「壊れた.frogel」を開けませんでした"]);
    expect(u.shown).toEqual([]);
  });

  it("「開く」とドロップは、FileAccess から受け取ったファイルを開く", async () => {
    const e = fakeEngine();
    const u = fakeUi(e.engine);
    const f = fakeLocal();
    f.access.pickToOpen = async () => ({ file: file("a.csv"), handle: handle("a.csv") });
    f.access.fromDrop = async () => ({ file: file("b.tsv"), handle: null });
    const files = new BookFiles(f.access, u.ui);
    await files.chooseToOpen();
    await files.openDropped({} as DataTransfer);
    expect(u.notices).toEqual(["「a.csv」を開きました", "「b.tsv」を開きました"]);
  });

  it("インストールしたアプリでダブルクリックして開いたファイル（launchQueue）は、受け取り始めてから開き、保存先として覚える", async () => {
    const e = fakeEngine();
    const u = fakeUi(e.engine);
    const f = fakeLocal();
    let launch: ((file: OpenedFile) => void) | null = null;
    f.access.onLaunch = (open) => (launch = open);
    const files = new BookFiles(f.access, u.ui);
    expect(launch).toBeNull();
    files.listenLaunch();
    launch!({ file: file("見積.frogel"), handle: handle("見積.frogel") });
    await expect.poll(() => u.notices).toEqual(["「見積.frogel」を開きました"]);
    expect(files.getState().target).toMatchObject({ name: "見積.frogel", format: "frogel" });
  });

  it("CSV・TSV・Excel もダブルクリックで開ける。.xlsm は .xls と同じく上書きせず、保存先を選んでもらう（初めは .xlsx）", async () => {
    for (const [name, format] of [
      ["売上.csv", "csv"],
      ["売上.tsv", "tsv"],
      ["売上.xlsx", "xlsx"],
      ["マクロ.xlsm", "xls"],
      ["古い表.xls", "xls"],
    ] as const) {
      const e = fakeEngine();
      const u = fakeUi(e.engine);
      const f = fakeLocal({ saveAs: [] });
      let launch: ((file: OpenedFile) => void) | null = null;
      f.access.onLaunch = (open) => (launch = open);
      const files = new BookFiles(f.access, u.ui);
      files.listenLaunch();
      launch!({ file: file(name), handle: handle(name) });
      await expect.poll(() => u.notices).toEqual([`「${name}」を開きました`]);
      expect(files.getState().target, name).toMatchObject({ name, format });
    }
    const e = fakeEngine({ name: "マクロ", named: true });
    const f = fakeLocal({ saveAs: [] });
    const u = fakeUi(e.engine);
    u.setBook({ name: "マクロ", named: true });
    const files = new BookFiles(f.access, u.ui);
    files.bookOpened(opened("マクロ.xlsm", "xls"));
    expect(await files.save()).toBe(false);
    expect(f.picks).toEqual([{ suggestedName: "マクロ.xlsx", preferred: "xlsx" }]);
  });
});

describe("BookFiles：外で書き換えられた .frogel の読み直し", () => {
  /** 外で書き換えたあとのファイル（中身は偽物のエンジンが開けるように1バイト以上） */
  const changed = (name: string, lastModified: number) => new File(["x"], name, { lastModified });

  it("最終更新の時刻が変わっていたら、表示を残して読み直し、知らせる。保存先の時刻も覚え直す", async () => {
    const e = fakeEngine();
    const f = fakeLocal({ current: changed("売上.frogel", 900) });
    const u = fakeUi(e.engine);
    const files = new BookFiles(f.access, u.ui);
    files.bookOpened(opened("売上.frogel", "frogel"));
    await files.checkOutside();
    expect(e.types()).toEqual(["openFile"]);
    expect(u.keptViews).toEqual([true]);
    expect(u.notices).toEqual([msg.app.reloadedOutside("売上.frogel")]);
    expect(files.getState().target).toMatchObject({ name: "売上.frogel", lastModified: 900 });
    // 同じ時刻のままなら、もう読み直さない
    await files.checkOutside();
    expect(e.types()).toEqual(["openFile"]);
  });

  it("時刻が同じなら何もしない", async () => {
    const e = fakeEngine();
    const f = fakeLocal({ current: changed("売上.frogel", 500) });
    const u = fakeUi(e.engine);
    const files = new BookFiles(f.access, u.ui);
    files.bookOpened(opened("売上.frogel", "frogel"));
    await files.checkOutside();
    expect(e.types()).toEqual([]);
    expect(u.notices).toEqual([]);
  });

  it("保存していない変更があれば読み直さず、同じ変更については1回だけ知らせる", async () => {
    const e = fakeEngine();
    const f = fakeLocal({ current: changed("売上.frogel", 900) });
    const u = fakeUi(e.engine, { unsaved: true });
    const files = new BookFiles(f.access, u.ui);
    files.bookOpened(opened("売上.frogel", "frogel"));
    await files.checkOutside();
    await files.checkOutside();
    expect(e.types()).toEqual([]);
    expect(u.notices).toEqual([msg.app.changedOutsideUnsaved("売上.frogel")]);
    expect(files.getState().target?.lastModified).toBe(500);
  });

  it("入力中・読み込み中は確かめない（次に確かめるときに読み直す）", async () => {
    const e = fakeEngine();
    const f = fakeLocal({ current: changed("売上.frogel", 900) });
    const answers = { interacting: true, busy: false };
    const u = fakeUi(e.engine, answers);
    const files = new BookFiles(f.access, u.ui);
    files.bookOpened(opened("売上.frogel", "frogel"));
    await files.checkOutside();
    expect(e.types()).toEqual([]);
    answers.interacting = false;
    answers.busy = true;
    await files.checkOutside();
    expect(e.types()).toEqual([]);
    answers.busy = false;
    await files.checkOutside();
    expect(e.types()).toEqual(["openFile"]);
  });

  it("見張るのは .frogel だけ（Excel・CSV は読み直さない）", async () => {
    const e = fakeEngine();
    const f = fakeLocal({ current: changed("売上.xlsx", 900) });
    const u = fakeUi(e.engine);
    const files = new BookFiles(f.access, u.ui);
    files.bookOpened(opened("売上.xlsx", "xlsx"));
    await files.checkOutside();
    expect(e.types()).toEqual([]);
  });

  it("自分で保存したあとは、保存で変わった時刻を覚え直しているので読み直さない", async () => {
    const e = fakeEngine();
    const f = fakeLocal({ modified: 500, current: changed("売上.frogel", 1001) });
    const u = fakeUi(e.engine);
    const files = new BookFiles(f.access, u.ui);
    files.bookOpened(opened("売上.frogel", "frogel"));
    expect(await files.save()).toBe(true);
    await files.checkOutside();
    expect(e.types()).toEqual(["fileContent", "fileSaved"]);
  });

  it("読み直しに失敗したら理由を出し、同じ変更では繰り返さない", async () => {
    const e = fakeEngine();
    const f = fakeLocal({ current: new File([], "売上.frogel", { lastModified: 900 }) });
    const u = fakeUi(e.engine);
    const files = new BookFiles(f.access, u.ui);
    files.bookOpened(opened("売上.frogel", "frogel"));
    await files.checkOutside();
    await files.checkOutside();
    expect(e.types()).toEqual(["openFile"]);
    expect(u.errors).toEqual(["「売上.frogel」を開けませんでした"]);
  });
});
