import { useState } from "react";
import { Modal } from "./Modal";
import { msg } from "../shared/i18n";

/** 保存していない変更があるときに、続ける前に保存するかを聞く（保存する／保存しない／キャンセル） */
export function UnsavedDialog({
  bookName,
  onSave,
  onDiscard,
  onCancel,
}: {
  /** 名前のないブック（新しいブック）は null */
  bookName: string | null;
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      title={msg.unsaved.title}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn danger-outline modal-left" onClick={onDiscard}>
            {msg.unsaved.discard}
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            {msg.unsaved.cancel}
          </button>
          <button type="button" className="btn primary" data-autofocus onClick={onSave}>
            {msg.unsaved.save}
          </button>
        </>
      }
    >
      <p>{msg.unsaved.message(bookName)}</p>
    </Modal>
  );
}

/** ブックの名前の長さの上限（エンジンの MAX_BOOK_NAME と同じ） */
const MAX_BOOK_NAME = 100;

/** 名前のないブック（新しいブック）をダウンロードする前に、名前を聞く。名前がファイルの名前になる */
export function BookNameDialog({ onDownload, onCancel }: { onDownload: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState(false);
  const submit = () => {
    if (name.trim() === "") {
      setError(true);
      return;
    }
    onDownload(name.trim());
  };
  return (
    <Modal
      title={msg.bookNameDialog.title}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn" onClick={onCancel}>
            {msg.bookNameDialog.cancel}
          </button>
          <button type="button" className="btn primary" onClick={submit}>
            {msg.bookNameDialog.download}
          </button>
        </>
      }
    >
      <p>{msg.bookNameDialog.message}</p>
      <form
        className="field"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="field">
          <span>{msg.bookNameDialog.label}</span>
          <input
            data-autofocus
            aria-invalid={error}
            aria-describedby={error ? "book-name-error" : undefined}
            maxLength={MAX_BOOK_NAME}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(false);
            }}
          />
        </label>
        {error && (
          <p id="book-name-error" className="field-error" role="alert">
            {msg.bookNameDialog.empty}
          </p>
        )}
      </form>
    </Modal>
  );
}
