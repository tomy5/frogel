import { useEffect, useId, useRef, type ReactNode } from "react";

type ModalProps = {
  title: string;
  children: ReactNode;
  footer: ReactNode;
  onClose: () => void;
  wide?: boolean;
};

/** 画面の前面に出す確認の枠。Esc で閉じる */
export function Modal({ title, children, footer, onClose, wide = false }: ModalProps) {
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
    <div className="modal-backdrop">
      <div ref={ref} className={`modal${wide ? " wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className="modal-title">
          {title}
        </h2>
        <div className="modal-body">{children}</div>
        <div className="modal-footer">{footer}</div>
      </div>
    </div>
  );
}

export type ConfirmRequest = {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  /** 「やめる」と決めるボタンのあいだに置く、もう1つの選び方（例：「BIZ UDゴシックに変えて保存」） */
  alternative?: { label: string; onSelect: () => void };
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
            やめる
          </button>
          {request.alternative && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                onClose();
                request.alternative!.onSelect();
              }}
            >
              {request.alternative.label}
            </button>
          )}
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
