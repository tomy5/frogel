import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { msg } from "../shared/i18n";

export type DownloadFormat = "frogel" | "xlsx" | "csv" | "tsv";

type Option = { format: DownloadFormat; title: string; detail: string; disabled: boolean };

/**
 * リボンの「ダウンロード」。マウスを当てるかフォーカスを移すと、形式（Frogel・Excel・CSV・TSV）のメニューを出す
 * （Google スプレッドシートの「ダウンロード」のように）。選ぶとすぐダウンロードする。
 * ボタンの上で ↓・Enter・Space を押すとメニューの最初の項目へ移り、↑↓ で選び、Esc でボタンへ戻る
 */
export function DownloadMenu({
  icon,
  title,
  disabledReason,
  bookName,
  tableName,
  openNow,
  onOpened,
  onChoose,
}: {
  icon: ReactNode;
  /** ボタンの説明（ショートカットキー付き） */
  title: string;
  /** 使えない理由。あればボタンを押せなくする */
  disabledReason: string | null;
  /** ブックの名前。名前のないブック（新しいブック）は null */
  bookName: string | null;
  /** 開いているテーブル。ないときは CSV・TSV を選べない */
  tableName: string | null;
  /** true ならメニューを開いて最初の項目へ移り、onOpened を呼ぶ（ショートカットキーから。タブを切り替えた直後でもよい） */
  openNow: boolean;
  onOpened: () => void;
  onChoose: (format: DownloadFormat) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  /** Esc でボタンへ戻るときは、フォーカスでまた開かないようにする */
  const quietFocus = useRef(false);
  const menuId = useId();
  // リボンは横にスクロールする（はみ出しを切る）ので、メニューは画面に対する位置で、ボタンのすぐ下に出す
  const [position, setPosition] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const box = button.current.getBoundingClientRect();
    setPosition({ left: box.left, top: box.bottom + 2 });
  }, [open]);

  const noTable = tableName === null ? msg.download.noTable : null;
  const options: Option[] = [
    {
      format: "frogel",
      title: msg.download.frogelTitle,
      detail: msg.download.frogelDetail(bookName),
      disabled: false,
    },
    {
      format: "xlsx",
      title: msg.download.xlsxTitle,
      detail: msg.download.xlsxDetail(bookName),
      disabled: false,
    },
    {
      format: "csv",
      title: msg.download.csvTitle,
      detail: noTable ?? msg.download.csvDetail(tableName ?? ""),
      disabled: noTable !== null,
    },
    {
      format: "tsv",
      title: msg.download.tsvTitle,
      detail: noTable ?? msg.download.tsvDetail(tableName ?? ""),
      disabled: noTable !== null,
    },
  ];

  const disabled = disabledReason !== null;
  const show = () => {
    window.clearTimeout(closeTimer.current);
    if (!disabled) setOpen(true);
  };
  const items = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)") ?? [])];
  const focusItem = (index: number) => {
    const list = items();
    list[(index + list.length) % list.length]?.focus();
  };
  /** メニューを開いて最初の項目へ移る。開いたあと（描いた直後）に移すので、続けて押したキーもメニューが受け取る */
  const pendingFocus = useRef(false);
  const openAndFocus = () => {
    if (disabled) return;
    window.clearTimeout(closeTimer.current);
    if (open && menu.current) {
      focusItem(0);
      return;
    }
    pendingFocus.current = true;
    setOpen(true);
  };
  useLayoutEffect(() => {
    if (!open || !pendingFocus.current) return;
    pendingFocus.current = false;
    focusItem(0);
  });

  const backToButton = () => {
    setOpen(false);
    quietFocus.current = true;
    button.current?.focus();
    quietFocus.current = false;
  };

  // ショートカットキーから開く
  useEffect(() => {
    if (!openNow) return;
    onOpened();
    openAndFocus();
  }, [openNow]);

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const choose = (format: DownloadFormat) => {
    setOpen(false);
    onChoose(format);
  };

  const onMenuKeyDown = (e: KeyboardEvent) => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    switch (e.key) {
      case "ArrowDown":
        focusItem(i + 1);
        break;
      case "ArrowUp":
        focusItem(i < 0 ? -1 : i - 1);
        break;
      case "Home":
        focusItem(0);
        break;
      case "End":
        focusItem(-1);
        break;
      case "Escape":
        backToButton();
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      ref={wrapper}
      className="ribbon-menu"
      onMouseEnter={show}
      onMouseLeave={() => {
        // 少し待ってから閉じる（ボタンからメニューへマウスを動かすあいだに閉じないように）
        window.clearTimeout(closeTimer.current);
        closeTimer.current = window.setTimeout(() => {
          if (!wrapper.current?.contains(document.activeElement)) setOpen(false);
        }, 200);
      }}
      onBlur={(e) => {
        if (!wrapper.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        className={`ribbon-button${open ? " pressed" : ""}`}
        title={disabled ? `${disabledReason}` : title}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onFocus={() => !quietFocus.current && show()}
        onClick={openAndFocus}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openAndFocus();
          } else if (e.key === "Escape" && open) {
            e.preventDefault();
            setOpen(false);
          }
        }}
      >
        {icon}
        <span className="ribbon-label">{msg.download.button}</span>
      </button>
      {open && (
        <div
          ref={menu}
          id={menuId}
          className="ribbon-dropdown"
          style={position}
          role="menu"
          aria-label={msg.download.formats}
          onKeyDown={onMenuKeyDown}
        >
          {options.map((o) => (
            <button
              key={o.format}
              type="button"
              role="menuitem"
              className="dropdown-item"
              disabled={o.disabled}
              tabIndex={-1}
              onClick={() => choose(o.format)}
            >
              <span className="dropdown-title">{o.title}</span>
              <span className="dropdown-detail">{o.detail}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
