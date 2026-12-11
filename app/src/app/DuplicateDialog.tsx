import { useEffect, useState } from "react";
import { Modal } from "./Modal";
import { msg } from "../shared/i18n";

type Column = { id: string; name: string };
/** 重複の数（消す前に見せる）。数えられなければ理由 */
export type DuplicateCount = { duplicates: number; remaining: number } | { message: string };

/**
 * 重複を削除する窓。比べる列を選ぶ（初めはすべての入力の列）。選んだ列の値がすべて同じ行を重複とみなし、
 * 今の並びで一番上の行を残して消す。列を選び直すたびに、消す行の数と残る行の数を数え直して見せる（消す前に件数を見せる）。
 * テーブル全体を比べる（絞り込みによらない）。計算列は入力の列から決まるので、比べる列に出さない
 */
export function DuplicateDialog({
  columns,
  filtered,
  count,
  onRemove,
  onClose,
}: {
  /** 比べられる列（入力の列だけ） */
  columns: readonly Column[];
  /** 絞り込み中か（テーブル全体を比べることを知らせる） */
  filtered: boolean;
  count: (columnIds: string[]) => Promise<DuplicateCount>;
  onRemove: (columnIds: string[]) => void;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(columns.map((c) => c.id)));
  const [result, setResult] = useState<DuplicateCount | null>(null);
  const ids = columns.filter((c) => chosen.has(c.id)).map((c) => c.id);
  const key = ids.join("\u0000");

  useEffect(() => {
    if (ids.length === 0) {
      setResult(null);
      return;
    }
    let live = true;
    setResult(null);
    void count(ids).then((r) => {
      if (live) setResult(r);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const toggle = (id: string) =>
    setChosen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const all = ids.length === columns.length;
  const ready = result !== null && "duplicates" in result && result.duplicates > 0;

  return (
    <Modal
      title={msg.duplicateDialog.title}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {msg.common.cancel}
          </button>
          <button
            type="button"
            className="btn primary"
            data-testid="duplicate-dialog-apply"
            disabled={!ready}
            onClick={() => {
              onClose();
              onRemove(ids);
            }}
          >
            {msg.duplicateDialog.run}
          </button>
        </>
      }
    >
      <p className="modal-lead">{msg.duplicateDialog.lead}</p>
      {filtered && <p className="modal-lead">{msg.duplicateDialog.wholeTable}</p>}
      <fieldset className="duplicate-columns">
        <legend>{msg.duplicateDialog.columns}</legend>
        <label className="duplicate-column">
          <input type="checkbox" data-testid="duplicate-all" checked={all} onChange={() => setChosen(all ? new Set() : new Set(columns.map((c) => c.id)))} />
          {msg.duplicateDialog.all}
        </label>
        {columns.map((c) => (
          <label key={c.id} className="duplicate-column">
            <input type="checkbox" checked={chosen.has(c.id)} onChange={() => toggle(c.id)} />
            {c.name}
          </label>
        ))}
      </fieldset>
      <p className="duplicate-count" data-testid="duplicate-count" role="status">
        {ids.length === 0
          ? msg.duplicateDialog.chooseColumns
          : result === null
            ? msg.duplicateDialog.counting
            : "message" in result
              ? result.message
              : result.duplicates === 0
                ? msg.duplicateDialog.none
                : msg.duplicateDialog.count(result.duplicates.toLocaleString("ja-JP"), result.remaining.toLocaleString("ja-JP"))}
      </p>
    </Modal>
  );
}
