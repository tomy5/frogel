import { useState } from "react";
import type { SortKey } from "../shared/sort";
import { Modal } from "./Modal";
import { ArrowDownIcon, ArrowUpIcon, CloseIcon, PlusIcon } from "./icons";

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
      title="複数の列で並べ替え"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            やめる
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
            並べ替える
          </button>
        </>
      }
    >
      <p className="modal-lead">上の列から順に並べます。同じ値の行は、その下の列で並べます（昇順は小さい順・古い順・あいうえお順。空のセルはいつも一番下）。</p>
      <ol className="sort-keys" data-testid="sort-keys">
        {keys.map((key, i) => (
          <li key={key.uid} className="sort-key">
            <span className="sort-key-label">{i === 0 ? "最初に" : "次に"}</span>
            <select
              aria-label={`${i + 1}番目に並べる列`}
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
              aria-label={`${i + 1}番目の列の向き`}
              value={key.direction}
              onChange={(e) => update(i, { direction: e.target.value as SortKey["direction"] })}
            >
              <option value="asc">昇順</option>
              <option value="desc">降順</option>
            </select>
            <button type="button" className="btn icon small" aria-label="上へ" title="上へ" disabled={i === 0} onClick={() => move(i, -1)}>
              <ArrowUpIcon />
            </button>
            <button
              type="button"
              className="btn icon small"
              aria-label="下へ"
              title="下へ"
              disabled={i === keys.length - 1}
              onClick={() => move(i, 1)}
            >
              <ArrowDownIcon />
            </button>
            <button
              type="button"
              className="btn icon small"
              aria-label="この列を外す"
              title="この列を外す"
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
        title={unused.length === 0 ? "すべての列を選んでいます" : undefined}
        onClick={() => setKeys((ks) => [...ks, { columnId: unused[0]!.id, direction: "asc", uid: nextUid++ }])}
      >
        <PlusIcon />
        並べる列を足す
      </button>
    </Modal>
  );
}
