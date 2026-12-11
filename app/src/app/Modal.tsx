import { useEffect, useId, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { msg } from "../shared/i18n";

type ModalProps = {
  title: string;
  children: ReactNode;
  footer: ReactNode;
  onClose: () => void;
  wide?: boolean;
  /**
   * 枠の外（暗くした所）を押しても閉じる。読むだけの枠（ヘルプ）で使う。確かめる枠・入力する枠では使わない
   * （押し損ねて取りやめになったり、選んだ条件や打った名前が消えたりしないように）
   */
  closeOnOutside?: boolean;
};

/** 画面の前面に出す確認の枠。Esc で閉じる */
export function Modal({ title, children, footer, onClose, wide = false, closeOnOutside = false }: ModalProps) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>("[data-autofocus], button.primary, select, input, button");
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      previous?.focus?.();
    };
  }, []);

  return (
    <div
      className="modal-backdrop"
      // 押したときに外かで決める（枠の中で文字を選び、外で離したときに閉じないように）
      onMouseDown={closeOnOutside ? (e) => e.target === e.currentTarget && onClose() : undefined}
    >
      <div ref={ref} className={`modal${wide ? " wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className="modal-title">
          {title}
        </h2>
        <div className="modal-body">{children}</div>
        <div className="modal-footer" onKeyDown={moveAmongButtons}>
          {footer}
        </div>
      </div>
    </div>
  );
}

/** 下のボタン（「やめる」「削除する」など）のあいだを ←→ で移る。端では止まる */
function moveAmongButtons(e: ReactKeyboardEvent<HTMLDivElement>) {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  if (e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
  const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (index < 0) return;
  e.preventDefault();
  buttons[index + (e.key === "ArrowLeft" ? -1 : 1)]?.focus();
}

export type ConfirmRequest = {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  /** 「やめる」・Esc で閉じたとき */
  onCancel?: () => void;
};

export function ConfirmDialog({ request, onClose }: { request: ConfirmRequest; onClose: () => void }) {
  const cancel = () => {
    onClose();
    request.onCancel?.();
  };
  return (
    <Modal
      title={request.title}
      onClose={cancel}
      footer={
        <>
          <button type="button" className="btn" onClick={cancel}>
            {msg.common.cancel}
          </button>
          <button
            type="button"
            className={`btn primary${request.danger ? " danger" : ""}`}
            data-autofocus
            onClick={() => {
              onClose();
              request.onConfirm();
            }}
          >
            {request.confirmLabel}
          </button>
        </>
      }
    >
      {request.message}
    </Modal>
  );
}
