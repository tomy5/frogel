import { useRef, useState, type FormEvent } from "react";
import type { SavedBook } from "../shared/protocol";
import { ContextMenu } from "./ContextMenu";
import { TrashIcon } from "./icons";
import { Modal } from "./Modal";

const dateFormat = new Intl.DateTimeFormat("ja-JP", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

/** 新しいブックを初めて保存するときと「名前を付けて保存」で、名前を聞く。onSave は使えない名前なら理由を返す */
export function SaveAsDialog({
  title = "ブックを保存",
  lead = "このブラウザの中に、名前を付けて保存します。あとで「開く」から開けます。",
  initialName,
  onSave,
  onCancel,
}: {
  title?: string;
  lead?: string | undefined;
  initialName: string;
  onSave: (name: string) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const reason = await onSave(name);
    setSaving(false);
    setProblem(reason);
  };

  return (
    <Modal
      title={title}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn" onClick={onCancel}>
            キャンセル
          </button>
          <button type="submit" form="save-as-form" className="btn primary" disabled={saving}>
            保存
          </button>
        </>
      }
    >
      <form id="save-as-form" onSubmit={(e) => void submit(e)}>
        <p className="modal-lead">{lead}</p>
        <label className="field">
          <span>ブックの名前</span>
          <input
            value={name}
            data-autofocus
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {problem && (
          <p className="field-error" role="alert">
            {problem}
          </p>
        )}
      </form>
    </Modal>
  );
}

/** 保存していない変更があるときに、続ける前に保存するかを聞く（保存する／保存しない／キャンセル） */
export function UnsavedDialog({
  bookName,
  onSave,
  onDiscard,
  onCancel,
}: {
  bookName: string;
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      title="保存していない変更があります"
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn danger-outline modal-left" onClick={onDiscard}>
            保存しない
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            キャンセル
          </button>
          <button type="button" className="btn primary" data-autofocus onClick={onSave}>
            保存する
          </button>
        </>
      }
    >
      <p>「{bookName}」への変更を保存しますか？保存しないと、変更は消えます。</p>
    </Modal>
  );
}

type BookOps = {
  open(book: SavedBook): void;
  /** ファイル（.sheetless・CSV）を選んで開く */
  chooseFile(): void;
  /** 失敗したら理由を返す */
  rename(book: SavedBook, name: string): Promise<string | null>;
  remove(book: SavedBook): Promise<string | null>;
};

/** 保存してあるブックの一覧。押すと開く。右クリック（Shift+F10）で名前の変更・削除。ファイルからも開ける */
const OPEN_BOOK_DELETE = "開いているブックは削除できません。別のブックを開くか、新しいブックにしてから削除してください";

export function OpenBookDialog({
  books,
  currentId,
  ops,
  onClose,
}: {
  books: SavedBook[] | null;
  currentId: string | null;
  ops: BookOps;
  onClose: () => void;
}) {
  const [menu, setMenu] = useState<{ book: SavedBook; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<SavedBook | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** Esc で名前の変更をやめた（入力欄が消えるときの確定を無視する） */
  const renameCancelled = useRef(false);

  const run = async (task: Promise<string | null>) => setProblem(await task);

  return (
    <Modal
      title="ブックを開く"
      wide
      onClose={() => {
        // Esc：メニュー・名前の変更・削除の確認が出ていれば、先にそれをやめる
        if (menu) setMenu(null);
        else if (renaming) {
          renameCancelled.current = true;
          setRenaming(null);
        } else if (deleting) setDeleting(null);
        else onClose();
      }}
      footer={
        <>
          <button type="button" className="btn" onClick={ops.chooseFile}>
            ファイルから開く…
          </button>
          <span className="modal-note">Sheetless のファイル（.sheetless）と CSV を開けます。名前の変更は右クリックから</span>
          <button type="button" className="btn" onClick={onClose}>
            閉じる
          </button>
        </>
      }
    >
      {books === null ? (
        <p className="modal-lead">読み込んでいます…</p>
      ) : books.length === 0 ? (
        <p className="modal-lead">保存してあるブックはありません。「保存」を押すと、ここに並びます。</p>
      ) : (
        <ul className="book-list" aria-label="保存してあるブック">
          {books.map((b) => (
            <li key={b.id}>
              {renaming === b.id ? (
                <BookNameInput
                  name={b.name}
                  onDone={(name) => {
                    setRenaming(null);
                    if (name !== null && !renameCancelled.current) void run(ops.rename(b, name));
                  }}
                />
              ) : deleting?.id === b.id ? (
                <div className="book-delete" role="group" aria-label="ブックの削除">
                  <span>「{b.name}」を削除しますか？元に戻せません。</span>
                  <button type="button" className="btn" onClick={() => setDeleting(null)}>
                    やめる
                  </button>
                  <button
                    type="button"
                    className="btn primary danger"
                    autoFocus
                    onClick={() => {
                      setDeleting(null);
                      void run(ops.remove(b));
                    }}
                  >
                    削除する
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="book-item"
                  onClick={() => ops.open(b)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu({ book: b, x: e.clientX, y: e.clientY });
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
                    e.preventDefault();
                    const box = e.currentTarget.getBoundingClientRect();
                    setMenu({ book: b, x: box.left + 16, y: box.bottom });
                  }}
                >
                  <span className="book-name">
                    {b.name}
                    {b.id === currentId && <span className="book-current">（開いています）</span>}
                  </span>
                  <span className="book-saved">{dateFormat.format(b.savedAt)}</span>
                </button>
              )}
              {renaming !== b.id && deleting?.id !== b.id && (
                <button
                  type="button"
                  className="book-delete-button"
                  aria-label={`「${b.name}」を削除`}
                  title="削除"
                  onClick={() => {
                    // 開いているブックは消せない。確かめる前に、理由と代わりの方法を出す
                    if (b.id === currentId) setProblem(OPEN_BOOK_DELETE);
                    else setDeleting(b);
                  }}
                >
                  <TrashIcon />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label="ブックのメニュー"
          items={[
            {
              kind: "item",
              label: "名前を変更",
              onSelect: () => {
                renameCancelled.current = false;
                setRenaming(menu.book.id);
              },
            },
            { kind: "separator" },
            {
              kind: "item",
              label: "ブックを削除",
              danger: true,
              onSelect: () => (menu.book.id === currentId ? setProblem(OPEN_BOOK_DELETE) : setDeleting(menu.book)),
            },
          ]}
          onClose={() => setMenu(null)}
        />
      )}
    </Modal>
  );
}

/** 一覧の中でブックの名前を変える入力欄。Enter か外を押すと確定、Esc でやめる */
function BookNameInput({ name, onDone }: { name: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(name);
  const [done, setDone] = useState(false);
  const finish = (result: string | null) => {
    if (done) return;
    setDone(true);
    onDone(result === null || result.trim() === "" || result === name ? null : result);
  };
  return (
    <input
      className="book-name-input"
      aria-label="ブックの名前の変更"
      value={value}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(value)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") finish(value);
        // Esc は一覧の画面（Modal）が受け取り、名前の変更をやめる
      }}
    />
  );
}

export type FileFormatChoice = "sheetless" | "csv";

/**
 * 「ファイルに保存」で、ファイルの形式を選ぶ。
 * Sheetless のファイルはブック全体を型・書式ごと、CSV は開いているテーブルだけを値だけで保存する
 */
export function SaveFileDialog({
  bookName,
  tableName,
  onSave,
  onCancel,
}: {
  bookName: string;
  /** 開いているテーブル。ないときは CSV を選べない */
  tableName: string | null;
  onSave: (format: FileFormatChoice) => void;
  onCancel: () => void;
}) {
  const [format, setFormat] = useState<FileFormatChoice>("sheetless");
  const option = (value: FileFormatChoice, title: string, detail: string, disabled = false) => (
    <label className={`format-option${format === value ? " selected" : ""}${disabled ? " disabled" : ""}`}>
      <input
        type="radio"
        name="file-format"
        value={value}
        checked={format === value}
        disabled={disabled}
        data-autofocus={format === value ? true : undefined}
        onChange={() => setFormat(value)}
      />
      <span>
        <span className="format-title">{title}</span>
        <span className="format-detail">{detail}</span>
      </span>
    </label>
  );
  return (
    <Modal
      title="ファイルに保存"
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn" onClick={onCancel}>
            キャンセル
          </button>
          <button type="submit" form="save-file-form" className="btn primary">
            保存
          </button>
        </>
      }
    >
      <form
        id="save-file-form"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(format);
        }}
      >
        <fieldset className="format-options">
          <legend className="modal-lead">ファイルの形式を選んでください。ファイルはダウンロードされます。</legend>
          {option(
            "sheetless",
            `Sheetless のファイル（${bookName}.sheetless）`,
            "ブック全体（すべてのテーブル）を、型と書式ごと保存します。あとで「開く」から開き直せます",
          )}
          {option(
            "csv",
            tableName ? `CSV（${tableName}.csv）` : "CSV（.csv）",
            tableName
              ? `開いているテーブル「${tableName}」だけを、値だけで保存します。ほかのソフトに渡すとき向けです。型・書式・ほかのテーブルは入りません`
              : "CSV にするテーブルがありません。左の一覧でテーブルを選んでください",
            tableName === null,
          )}
        </fieldset>
      </form>
    </Modal>
  );
}
