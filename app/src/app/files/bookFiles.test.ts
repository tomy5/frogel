import { describe, expect, it } from "vitest";
import type { BookInfo, EngineRequestBody, FileFormat } from "../../shared/protocol";
import { BookFiles, type BookEngine, type BookFilesUi, type ConfirmAsk, type FileTarget } from "./bookFiles";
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

type Answers = { confirm?: boolean[]; bookName?: (string | null)[]; commitEdit?: boolean; blank?: boolean; activeTableId?: string | null };

/** 偽物の画面。出したもの（確かめ・知らせ・誤り）を覚え、聞かれたら answers の順に答える */
function fakeUi(engine: BookEngine, answers: Answers = {}) {
  const confirms: ConfirmAsk[] = [];
  const notices: string[] = [];
  const errors: string[] = [];
  let book: BookInfo = { name: "Book", named: false };
  let askedName = 0;
  let downloadMenu = 0;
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
  };
}

/** 偽物の Chrome・Edge（手元のファイルに書ける） */
function fakeLocal(options: { saveAs?: (string | null)[]; modified?: number | null } = {}) {
  const written: string[] = [];
  const downloads: string[] = [];
  const picks: { suggestedName: string; preferred: FileFormat }[] = [];
  const saveAs = [...(options.saveAs ?? [])];
  const access: LocalFileAccess = {
    canWriteInPlace: true,
    pickToOpen: async (): Promise<OpenedFile | null> => null,
    fromDrop: async () => null,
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
    expect(f.downloads).toEqual(["12月の見積.ishk"]);
    expect(u.book()).toEqual({ name: "12月の見積", named: true });
    expect(files.getState().downloaded).toBe(true);
    expect(u.notices.at(-1)).toBe("「12月の見積.ishk」をダウンロードしました");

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
  it("新しいブックは保存先を聞き（初めは Book.ishk）、2回目からはそのファイルに上書きする", async () => {
    const e = fakeEngine();
    const f = fakeLocal({ saveAs: ["見積.ishk"] });
    const u = fakeUi(e.engine);
    const files = new BookFiles(f.access, u.ui);

    expect(await files.save()).toBe(true);
    expect(f.picks).toEqual([{ suggestedName: "Book.ishk", preferred: "ishk" }]);
    expect(f.written).toEqual(["見積.ishk"]);
    expect(files.getState().target).toMatchObject({ name: "見積.ishk", format: "ishk", overwriteChecked: true, lastModified: 1001 });
    expect(u.book()).toEqual({ name: "見積", named: true });
    expect(u.notices.at(-1)).toBe("「見積.ishk」に保存しました");

    expect(await files.save()).toBe(true);
    expect(f.picks).toHaveLength(1);
    expect(f.written).toEqual(["見積.ishk", "見積.ishk"]);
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
    files.bookOpened(opened("見積.ishk", "ishk", { lastModified: 500 }));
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
    expect(u.errors).toEqual(["「古い表.xls」には保存できません。ファイル名の最後を .ishk・.xlsx・.csv・.tsv のどれかにしてください"]);
  });

  it("保存中にもう一度頼まれたら、何回頼まれても、終わってから1回だけ続けて保存する。保存中は saving", async () => {
    const e = fakeEngine();
    const f = fakeLocal();
    const u = fakeUi(e.engine);
    const files = new BookFiles(f.access, u.ui);
    files.bookOpened(opened("見積.ishk", "ishk", { lastModified: null }));
    const release = e.holdContent();
    const first = files.save();
    await Promise.resolve();
    expect(files.isSaving).toBe(true);
    expect(files.getState().saving).toBe(true);
    const second = files.save();
    const third = files.save();
    release();
    expect(await Promise.all([first, second, third])).toEqual([true, true, true]);
    expect(f.written).toEqual(["見積.ishk", "見積.ishk"]);
    expect(files.isSaving).toBe(false);
    expect(files.getState().saving).toBe(false);
  });

  it("何も入っていないブックは保存しない。入力中のセルが型に合わなければ保存しない", async () => {
    const e = fakeEngine();
    const blank = fakeUi(e.engine, { blank: true });
    const f = fakeLocal({ saveAs: ["a.ishk"] });
    expect(await new BookFiles(f.access, blank.ui).save()).toBe(false);
    expect(blank.notices[0]).toContain("保存");
    const invalid = fakeUi(e.engine, { commitEdit: false });
    expect(await new BookFiles(f.access, invalid.ui).save()).toBe(false);
    expect(invalid.errors[0]).toContain("入力中のセルの値が型に合わない");
    expect(f.written).toEqual([]);
  });

  it("Safari・Firefox では、開いたファイルを保存先として覚えない", () => {
    const files = new BookFiles(fakeDownloadOnly().access, fakeUi(fakeEngine().engine).ui);
    files.bookOpened(opened("見積.ishk", "ishk"));
    expect(files.getState().target).toBeNull();
  });
});
