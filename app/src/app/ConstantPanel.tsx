// 右の「定数の設定」：名前・型・通貨・値・メモ・使っている計算列・削除。
// 定数はブックに1つずつの値で、どのテーブルの数式からも {名前} で使える。名前を変えると、使っている数式も書き換わる（エンジンで行う）。

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CONSTANT_TYPES, type ConstantChanges, type ConstantInfo, type ConstantType } from "../shared/protocol";
import { CURRENCIES, type CurrencyCode } from "../shared/schema";
import { typeIconLabel } from "../grid/typeIcons";
import type { ConfirmRequest } from "./Modal";
import { TypeIcon } from "./TypeIcon";
import { msg } from "../shared/i18n";

export type ConstantOps = {
  /** 失敗したら理由を返す */
  update(constantId: string, changes: ConstantChanges): Promise<string | null>;
  remove(constantId: string): void;
  confirm(request: ConfirmRequest): void;
};


export function ConstantPanel({
  constant,
  ops,
  onClose,
  focusRequest = 0,
}: {
  constant: ConstantInfo;
  ops: ConstantOps;
  onClose: () => void;
  /** 数が変わったら、名前の欄へフォーカスを移す（定数を追加したとき） */
  focusRequest?: number;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focusRequest === 0) return;
    const input = ref.current?.querySelector<HTMLInputElement>("input[data-field=name]");
    input?.focus();
    // カーソルは名前の右端（列名・テーブル名の入力欄と同じ。全部は選ばない）
    const end = input?.value.length ?? 0;
    input?.setSelectionRange(end, end);
  }, [focusRequest]);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing) return;
    e.preventDefault();
    onClose();
  };
  const used = constant.usedBy.length;
  return (
    <aside ref={ref} className="column-panel constant-panel" aria-label={msg.constant.panel} data-testid="constant-panel" onKeyDown={onKeyDown}>
      <div className="panel-header">
        <h2>{msg.constant.panel}</h2>
        <button type="button" className="btn icon" aria-label={msg.constant.close} onClick={onClose}>
          ×
        </button>
      </div>
      <TextField
        key={`name-${constant.id}`}
        label={msg.constant.name}
        field="name"
        value={constant.name}
        onCommit={(name) => ops.update(constant.id, { name })}
        note={
          <>
            {msg.constant.nameNoteBefore}
            <code>{`{${constant.name}}`}</code>
            {msg.constant.nameNoteAfter}
          </>
        }
      />
      <TypeField constant={constant} ops={ops} />
      {constant.type === "currency" && (
        <section className="panel-section">
          <label className="field">
            <span>{msg.constant.currency}</span>
            <select
              value={constant.currency}
              onChange={(e) => void ops.update(constant.id, { currency: e.target.value as CurrencyCode })}
            >
              {(Object.keys(CURRENCIES) as CurrencyCode[]).map((code) => (
                <option key={code} value={code}>
                  {CURRENCIES[code].label}
                </option>
              ))}
            </select>
          </label>
        </section>
      )}
      {constant.type === "number" && (
        <section className="panel-section">
          <label className="check">
            <input
              type="checkbox"
              data-field="percent"
              checked={constant.percent}
              onChange={(e) => void ops.update(constant.id, { percent: e.target.checked })}
            />
            {msg.constant.percent}
          </label>
        </section>
      )}
      {constant.type === "boolean" ? (
        <section className="panel-section">
          <label className="check">
            <input
              type="checkbox"
              data-field="value"
              checked={constant.value !== "" && constant.value !== "FALSE"}
              onChange={(e) => void ops.update(constant.id, { value: e.target.checked ? "TRUE" : "FALSE" })}
            />
            {msg.constant.booleanValue}
          </label>
        </section>
      ) : (
        <TextField
          key={`value-${constant.id}-${constant.type}`}
          label={msg.constant.value}
          field="value"
          value={constant.value}
          placeholder={msg.constant.hints[constant.type]}
          onCommit={(value) => ops.update(constant.id, { value })}
          note={constant.value !== "" && constant.display !== constant.value ? msg.constant.display(constant.display) : null}
        />
      )}
      <TextField
        key={`memo-${constant.id}`}
        label={msg.constant.memo}
        field="memo"
        value={constant.memo}
        multiline
        placeholder={msg.constant.memoPlaceholder}
        onCommit={(memo) => ops.update(constant.id, { memo })}
      />
      <section className="panel-section">
        <h3>{msg.constant.usedBy}</h3>
        {used === 0 ? (
          <p className="panel-note">{msg.constant.unused}</p>
        ) : (
          <ul className="constant-users" data-testid="constant-users">
            {constant.usedBy.map((u) => (
              <li key={u}>{u}</li>
            ))}
          </ul>
        )}
      </section>
      <section className="panel-section">
        <button
          type="button"
          className="btn danger-outline"
          disabled={used > 0}
          onClick={() =>
            ops.confirm({
              title: msg.constant.deleteTitle,
              message: <p>{msg.constant.deleteMessage(constant.name)}</p>,
              confirmLabel: msg.constant.deleteConfirm,
              danger: true,
              onConfirm: () => ops.remove(constant.id),
            })
          }
        >
          {msg.constant.delete}
        </button>
        {used > 0 && <p className="panel-note">{msg.constant.inUse(used)}</p>}
      </section>
    </aside>
  );
}

/** 文字の欄：離れたとき・Enter で確定し、Esc で戻す。だめなら理由を出して元の値に戻す */
function TextField({
  label,
  field,
  value,
  placeholder,
  multiline = false,
  note,
  onCommit,
}: {
  label: string;
  field: string;
  value: string;
  placeholder?: string;
  multiline?: boolean;
  note?: ReactNode;
  onCommit: (value: string) => Promise<string | null>;
}) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setDraft(value), [value]);
  const commit = async () => {
    if (draft === value) return;
    const message = await onCommit(draft);
    setError(message);
    if (message) setDraft(value);
  };
  const common = {
    value: draft,
    placeholder,
    "data-field": field,
    onBlur: () => void commit(),
  };
  return (
    <section className="panel-section">
      <label className="field">
        <span>{label}</span>
        {multiline ? (
          <textarea
            {...common}
            rows={3}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && draft !== value) {
                e.preventDefault();
                setDraft(value);
              }
            }}
          />
        ) : (
          <input
            {...common}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape" && draft !== value) {
                e.preventDefault();
                setDraft(value);
              }
            }}
          />
        )}
      </label>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {note && !error && <p className="panel-note">{note}</p>}
    </section>
  );
}

function TypeField({ constant, ops }: { constant: ConstantInfo; ops: ConstantOps }) {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [constant.id]);
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const buttons = [...(ref.current?.querySelectorAll<HTMLElement>("[role=radio]") ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    buttons[(at + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
  };
  return (
    <section className="panel-section">
      <div className="field">
        <span>{msg.constant.type}</span>
        <div className="type-choices" role="radiogroup" aria-label={msg.constant.type} ref={ref} onKeyDown={onKeyDown}>
          {CONSTANT_TYPES.map((type) => (
            <button
              key={type}
              type="button"
              role="radio"
              aria-checked={type === constant.type}
              className={`type-choice${type === constant.type ? " current" : ""}`}
              tabIndex={type === constant.type ? 0 : -1}
              onClick={async () => {
                if (type === constant.type) return;
                setError(await ops.update(constant.id, { type }));
              }}
            >
              <TypeIcon kind={type} currency={constant.currency} />
              <span>{typeIconLabel(type, constant.currency)}</span>
            </button>
          ))}
        </div>
      </div>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
