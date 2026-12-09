import { useState } from "react";
import type { SortKey } from "../shared/sort";
import { Modal } from "./Modal";
import { ArrowDownIcon, ArrowUpIcon, CloseIcon, PlusIcon } from "./icons";
import { msg } from "../shared/i18n";

type Column = { id: string; name: string };
/** 窓の中の1行（uid は列を選び直しても変わらない、行の見分け） */
type Row = SortKey & { uid: number };
let nextUid = 0;

/**
 * 複数の列で並べ替える窓。1行が「列」と「昇順・降順」の組で、上の行から順に並べる
 * （1行目の列で並べ、同じ値の行は2行目の列で、…）。同じ列は1回だけ選べる
 */
export function SortDialog({
  columns,
  initial,
  onSort,
  onClose,
}: {
  columns: readonly Column[];
  initial: readonly SortKey[];
  onSort: (keys: SortKey[]) => void;
  onClose: () => void;
}) {
  const [keys, setKeys] = useState<Row[]>(() => initial.map((k) => ({ ...k, uid: nextUid++ })));
  const used = new Set(keys.map((k) => k.columnId));
  const unused = columns.filter((c) => !used.has(c.id));

  const update = (i: number, change: Partial<SortKey>) => setKeys((ks) => ks.map((k, j) => (j === i ? { ...k, ...change } : k)));
  const move = (i: number, by: number) =>
    setKeys((ks) => {
      const next = [...ks];
      const [key] = next.splice(i, 1);
      next.splice(i + by, 0, key!);
      return next;
    });

  return (
    <Modal
      title={msg.sortDialog.title}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {msg.common.cancel}
          </button>
          <button
            type="button"
            className="btn primary"
            data-testid="sort-dialog-apply"
            disabled={keys.length === 0}
            onClick={() => {
              onClose();
              onSort(keys.map(({ columnId, direction }) => ({ columnId, direction })));
            }}
          >
            {msg.sortDialog.run}
          </button>
        </>
      }
    >
      <p className="modal-lead">{msg.sortDialog.lead}</p>
      <ol className="sort-keys" data-testid="sort-keys">
        {keys.map((key, i) => (
          <li key={key.uid} className="sort-key">
            <span className="sort-key-label">{i === 0 ? msg.sortDialog.first : msg.sortDialog.then}</span>
            <select
              aria-label={msg.sortDialog.column(i + 1)}
              value={key.columnId}
              data-autofocus={i === 0 ? true : undefined}
              onChange={(e) => update(i, { columnId: e.target.value })}
            >
              {columns
                .filter((c) => c.id === key.columnId || !used.has(c.id))
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
            <select
              aria-label={msg.sortDialog.direction(i + 1)}
              value={key.direction}
              onChange={(e) => update(i, { direction: e.target.value as SortKey["direction"] })}
            >
              <option value="asc">{msg.sortDialog.asc}</option>
              <option value="desc">{msg.sortDialog.desc}</option>
            </select>
            <button type="button" className="btn icon small" aria-label={msg.sortDialog.up} title={msg.sortDialog.up} disabled={i === 0} onClick={() => move(i, -1)}>
              <ArrowUpIcon />
            </button>
            <button
              type="button"
              className="btn icon small"
              aria-label={msg.sortDialog.down}
              title={msg.sortDialog.down}
              disabled={i === keys.length - 1}
              onClick={() => move(i, 1)}
            >
              <ArrowDownIcon />
            </button>
            <button
              type="button"
              className="btn icon small"
              aria-label={msg.sortDialog.remove}
              title={msg.sortDialog.remove}
              disabled={keys.length === 1}
              onClick={() => setKeys((ks) => ks.filter((_, j) => j !== i))}
            >
              <CloseIcon />
            </button>
          </li>
        ))}
      </ol>
      <button
        type="button"
        className="btn small sort-key-add"
        disabled={unused.length === 0}
        title={unused.length === 0 ? msg.sortDialog.allUsed : undefined}
        onClick={() => setKeys((ks) => [...ks, { columnId: unused[0]!.id, direction: "asc", uid: nextUid++ }])}
      >
        <PlusIcon />
        {msg.sortDialog.add}
      </button>
    </Modal>
  );
}
