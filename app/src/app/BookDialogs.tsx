import { Modal } from "./Modal";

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
