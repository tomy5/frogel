import { useRef, useState, type MouseEvent as ReactMouseEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { Command } from "./commands";
import { SHORTCUTS, formatShortcut } from "./shortcuts";
import { msg } from "../shared/i18n";

/**
 * リボンのボタン1つ分の定義。リボンとクイックアクセスツールバーの両方が、同じ定義からボタンを作る
 * （名前・使えるか・ショートカットキーは「操作を探す」と同じ操作 command から取る）
 */
export type RibbonItem = {
  command: Command;
  icon: (p: { size?: number }) => ReactNode;
  /** ボタンの名前（なければ操作の名前） */
  label?: string;
  /** 名前から推測できない説明（押せるときにマウスを当てると出す） */
  title?: string | undefined;
  /** 押したままの状態を示すトグル */
  pressed?: boolean;
  onClick?: () => void;
};

/** 右クリック（かメニューキー・Shift+F10）で、クイックアクセスツールバーのメニューを出す。from はどこのボタンか */
export type QuickAccessMenuOpener = (id: string, x: number, y: number, from: "ribbon" | "quick") => void;

const run = (item: RibbonItem) => (item.onClick ? item.onClick() : void item.command.run());

/** メニューキー・Shift+F10 で、ボタンの下にメニューを出す */
function menuKey(e: ReactKeyboardEvent<HTMLButtonElement>, open: (x: number, y: number) => void): void {
  if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
  e.preventDefault();
  const r = e.currentTarget.getBoundingClientRect();
  open(r.left + 8, r.bottom);
}

/**
 * リボンのボタン。アイコンを上に、名前を下に出す。
 * マウスを当てたときは、押せないときはその理由、押せるときは名前から推測できない説明（title）だけを出す。
 * 名前で分かるボタンには説明を付けず、ショートカットキーがあればキーだけを出す（情報を増やしすぎないように。2026-12-08 に開発者が決めた）。
 * 右クリックで、クイックアクセスツールバーに足す・外すメニューを出す（押せないボタンでも出せるよう、右クリックはリボンの欄で受け取る）
 */
export function RibbonCommand({ id, item, onMenu }: { id: string; item: RibbonItem; onMenu: QuickAccessMenuOpener }) {
  const { command, icon, label = command.label, title, pressed } = item;
  const key = command.shortcut ? formatShortcut(SHORTCUTS[command.shortcut]) : null;
  const text = command.disabledReason ?? title ?? null;
  const tooltip = text !== null ? `${text}${key ? `（${key}）` : ""}` : (key ?? undefined);
  return (
    <button
      type="button"
      className={`ribbon-button${pressed ? " pressed" : ""}`}
      data-command-id={id}
      title={tooltip}
      disabled={!!command.disabledReason}
      aria-pressed={pressed}
      onClick={() => run(item)}
      onKeyDown={(e) => menuKey(e, (x, y) => onMenu(id, x, y, "ribbon"))}
    >
      {icon({ size: 22 })}
      <span className="ribbon-label">{label}</span>
    </button>
  );
}

/**
 * 押せないボタン（disabled）の上の右クリックは、ボタンに届かないことがあるので、リボンの欄で受け取って、押した位置のボタンを探す
 */
export function ribbonContextMenu(e: ReactMouseEvent<HTMLElement>, onMenu: QuickAccessMenuOpener, from: "ribbon" | "quick"): void {
  const buttons = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-command-id]")];
  const hit = buttons.find((b) => {
    const r = b.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom;
  });
  if (!hit) return;
  e.preventDefault();
  onMenu(hit.dataset.commandId!, e.clientX, e.clientY, from);
}

/**
 * クイックアクセスツールバー。リボンの下に、選んだ操作をアイコンだけの小さなボタンで並べる。
 * アイコンだけなので、マウスを当てると名前（と押せない理由・説明・ショートカットキー）を出す。
 * ボタンはドラッグで並べ替えられる（右クリックの「左へ移動」「右へ移動」でも）
 */
export function QuickAccessBar({
  ids,
  items,
  onMenu,
  onMove,
}: {
  ids: readonly string[];
  items: Readonly<Record<string, RibbonItem>>;
  onMenu: QuickAccessMenuOpener;
  /** id を to 番目へ動かす */
  onMove: (id: string, to: number) => void;
}) {
  const shown = ids.filter((id) => items[id]);
  const [drop, setDrop] = useState<{ id: string; gap: number | null } | null>(null);
  const suppressClick = useRef(false);
  if (shown.length === 0) return null;

  const startDrag = (e: ReactPointerEvent<HTMLButtonElement>, id: string) => {
    if (e.button !== 0 || shown.length < 2) return;
    const bar = e.currentTarget.parentElement!;
    const startX = e.clientX;
    const from = shown.indexOf(id);
    let gap: number | null = null;
    /** 何番目のボタンの左に入るか（0〜ボタンの数） */
    const gapAt = (x: number) => {
      const buttons = [...bar.querySelectorAll<HTMLElement>("[data-command-id]")];
      const index = buttons.findIndex((el) => {
        const r = el.getBoundingClientRect();
        return x < r.left + r.width / 2;
      });
      return index < 0 ? buttons.length : index;
    };
    const move = (ev: PointerEvent) => {
      if (gap === null && Math.abs(ev.clientX - startX) < 4) return;
      gap = gapAt(ev.clientX);
      // 元の場所の左右（動かしても並びが変わらない所）には線を出さない
      setDrop({ id, gap: gap === from || gap === from + 1 ? null : gap });
    };
    const end = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setDrop(null);
      if (gap === null) return;
      // ドラッグのあとの click では、操作をしない
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false));
      if (ev.type === "pointercancel") return;
      const to = gap > from ? gap - 1 : gap;
      if (to !== from) onMove(id, to);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  return (
    <div className="quick-access" role="toolbar" aria-label={msg.shell.quickAccess} onContextMenu={(e) => ribbonContextMenu(e, onMenu, "quick")}>
      {shown.map((id, i) => {
        const item = items[id]!;
        const { command, icon, label = command.label, title, pressed } = item;
        const key = command.shortcut ? formatShortcut(SHORTCUTS[command.shortcut]) : null;
        const text = command.disabledReason ?? title ?? null;
        // アイコンだけなので名前を出す（押せないときは理由、名前から分からない説明があれば説明も）
        const tooltip = `${label}${text !== null ? `：${text}` : ""}${key ? `（${key}）` : ""}`;
        const dropClass =
          drop?.gap === i ? " drop-before" : drop?.gap === shown.length && i === shown.length - 1 ? " drop-after" : "";
        return (
          <button
            key={id}
            type="button"
            className={`quick-access-button${pressed ? " pressed" : ""}${drop?.id === id ? " dragging" : ""}${dropClass}`}
            data-command-id={id}
            aria-label={label}
            title={tooltip}
            disabled={!!command.disabledReason}
            aria-pressed={pressed}
            onPointerDown={(e) => startDrag(e, id)}
            onClick={() => {
              if (!suppressClick.current) run(item);
            }}
            onKeyDown={(e) => menuKey(e, (x, y) => onMenu(id, x, y, "quick"))}
          >
            {icon({ size: 16 })}
          </button>
        );
      })}
    </div>
  );
}
