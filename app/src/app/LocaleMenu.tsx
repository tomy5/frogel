import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { msg, type Locale } from "../shared/i18n";
import { ChevronDownIcon, GlobeIcon } from "./icons";

/**
 * 上の帯の右端の言語の一覧。押すとメニューを出し、選ぶと onChoose を呼ぶ。
 * ブラウザ標準の選択欄（select）は、どれも選ばずに閉じたことをページが知れない（外側のクリックは閉じるのに使われて届かない）ので、
 * 自前のメニューにしてある。選んだとき・外側を押したとき・Esc で閉じたときは、どれも onDone で表にフォーカスを戻す。
 * ボタンの上で ↓・Enter・Space を押すと今の言語の項目へ移り、↑↓ で選ぶ。Tab で離れたときは閉じるだけ
 */
export function LocaleMenu({
  current,
  choices,
  onChoose,
  onDone,
}: {
  current: Locale;
  choices: readonly { id: Locale; name: string }[];
  onChoose: (locale: Locale) => void;
  /** 選ばずに閉じたとき（外側を押した・Esc・ボタンをもう一度押した）。表にフォーカスを戻す */
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const [position, setPosition] = useState({ right: 0, top: 0 });
  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const box = button.current.getBoundingClientRect();
    // 上の帯の右端にあるので、メニューの右端をボタンの右端にそろえる
    setPosition({ right: document.documentElement.clientWidth - box.right, top: box.bottom + 2 });
    // 開いたら今の言語の項目へ移る
    const items = itemList();
    (items.find((b) => b.getAttribute("aria-checked") === "true") ?? items[0])?.focus();
  }, [open]);

  const itemList = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]") ?? [])];
  const focusItem = (index: number) => {
    const list = itemList();
    list[(index + list.length) % list.length]?.focus();
  };

  const dismiss = () => {
    setOpen(false);
    onDone();
  };

  // 外側を押したら閉じて表へ戻る。押した先がボタンや入力欄ならそちらにフォーカスを移したままにし、
  // 何もない所なら（ブラウザがフォーカスを外して body に移すので、押し終えたあとで）表へ戻す
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapper.current?.contains(e.target as Node)) return;
      setOpen(false);
      window.setTimeout(() => {
        const active = document.activeElement;
        if (!active || active === document.body || wrapper.current?.contains(active)) onDone();
      });
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  const choose = (id: Locale) => {
    setOpen(false);
    onChoose(id);
  };

  const onMenuKeyDown = (e: KeyboardEvent) => {
    const list = itemList();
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
        dismiss();
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const currentName = choices.find((c) => c.id === current)?.name ?? current;
  return (
    <div
      ref={wrapper}
      className="locale-menu"
      onBlur={(e) => {
        // Tab などでメニューの外へ移ったら閉じる（フォーカスは移った先のまま）
        if (open && !wrapper.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        className={`locale-button${open ? " pressed" : ""}`}
        title={msg.language.title}
        aria-label={`${msg.language.label}: ${currentName}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-testid="locale-button"
        onClick={() => (open ? dismiss() : setOpen(true))}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            setOpen(true);
          } else if (e.key === "Escape") {
            e.preventDefault();
            dismiss();
          }
        }}
      >
        <GlobeIcon size={16} />
        <span>{currentName}</span>
        <ChevronDownIcon size={14} />
      </button>
      {open && (
        <div
          ref={menu}
          id={menuId}
          className="locale-dropdown"
          style={position}
          role="menu"
          aria-label={msg.language.label}
          onKeyDown={onMenuKeyDown}
        >
          {choices.map((c) => (
            <button
              key={c.id}
              type="button"
              role="menuitemradio"
              aria-checked={c.id === current}
              className="locale-item"
              tabIndex={-1}
              onClick={() => choose(c.id)}
            >
              {c.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
