import { useEffect, useId, useMemo, useRef, useState } from "react";
import { searchCommands, type Command } from "./commands";
import { formatShortcut, SHORTCUTS } from "./shortcuts";
import { msg } from "../shared/i18n";

export type { Command };

/**
 * 操作を名前で探して実行する画面（⌘K / Ctrl+K）。打つと絞り込み、↑↓で選び、Enter で実行、Esc で閉じる。
 * ショートカットキーのない操作も含め、すべての操作をキーボードだけで行えるようにする
 */
export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const titleId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const shown = useMemo(() => searchCommands(commands, query), [commands, query]);
  const enabled = shown.filter((c) => !c.disabledReason);
  const current = enabled[Math.min(active, enabled.length - 1)] ?? null;

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    if (!current) return;
    listRef.current?.querySelector(`[data-command="${current.id}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const run = (command: Command) => {
    onClose();
    // 画面を閉じてから実行する（実行した操作がフォーカスを移せるように）
    setTimeout(() => void command.run());
  };

  return (
    <div className="modal-backdrop palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal palette" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className="visually-hidden">
          {msg.palette.title}
        </h2>
        <input
          className="palette-input"
          role="combobox"
          aria-label={msg.palette.title}
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={current ? `${listId}-${current.id}` : undefined}
          placeholder={msg.palette.placeholder}
          value={query}
          autoFocus
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (enabled.length === 0) return;
              const index = current ? enabled.indexOf(current) : 0;
              setActive((index + (e.key === "ArrowDown" ? 1 : -1) + enabled.length) % enabled.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (current) run(current);
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            }
          }}
        />
        <ul ref={listRef} id={listId} className="palette-list" role="listbox" aria-label={msg.palette.list}>
          {shown.length === 0 && <li className="palette-empty">{msg.palette.none(query)}</li>}
          {shown.map((c) => {
            const disabled = !!c.disabledReason;
            return (
              <li
                key={c.id}
                id={`${listId}-${c.id}`}
                data-command={c.id}
                role="option"
                aria-selected={c === current}
                aria-disabled={disabled || undefined}
                title={c.disabledReason ?? c.description}
                className={`palette-item${c === current ? " active" : ""}${disabled ? " disabled" : ""}`}
                onMouseMove={() => !disabled && setActive(enabled.indexOf(c))}
                onClick={() => !disabled && run(c)}
              >
                <span className="palette-group">{c.group}</span>
                <span className="palette-label">{c.label}</span>
                {c.shortcut && <kbd className="palette-shortcut">{formatShortcut(SHORTCUTS[c.shortcut])}</kbd>}
              </li>
            );
          })}
        </ul>
        <p className="palette-hint">{msg.palette.hint}</p>
      </div>
    </div>
  );
}
