import { Modal } from "./Modal";
import { msg } from "../shared/i18n";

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
