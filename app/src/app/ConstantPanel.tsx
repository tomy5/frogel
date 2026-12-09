// 右の「定数の設定」：名前・型・通貨・値・メモ・使っている計算列・削除。
// 定数はブックに1つずつの値で、どのテーブルの数式からも {名前} で使える。名前を変えると、使っている数式も書き換わる（エンジンで行う）。

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CONSTANT_TYPES, type ConstantChanges, type ConstantInfo, type ConstantType } from "../shared/protocol";
import { CURRENCIES, type CurrencyCode } from "../shared/schema";
import { typeIconLabel } from "../grid/typeIcons";
import type { ConfirmRequest } from "./Modal";
import { TypeIcon } from "./TypeIcon";

export type ConstantOps = {
  /** 失敗したら理由を返す */
  update(constantId: string, changes: ConstantChanges): Promise<string | null>;
  remove(constantId: string): void;
  confirm(request: ConfirmRequest): void;
};

/** 値の欄の見本（型ごと） */
const VALUE_HINTS: Record<ConstantType, string> = {
  number: "例：0.1",
  currency: "例：1000",
  date: "例：2026-12-09",
  datetime: "例：2026-12-09 09:30",
  text: "例：東京本社",
  boolean: "",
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
    input?.select();
  }, [focusRequest]);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing) return;
    e.preventDefault();
    onClose();
  };
  const used = constant.usedBy.length;
  return (
    <aside ref={ref} className="column-panel constant-panel" aria-label="定数の設定" data-testid="constant-panel" onKeyDown={onKeyDown}>
      <div className="panel-header">
        <h2>定数の設定</h2>
        <button type="button" className="btn icon" aria-label="定数の設定を閉じる" onClick={onClose}>
          ×
        </button>
      </div>
      <TextField
        key={`name-${constant.id}`}
        label="名前"
        field="name"
        value={constant.name}
        onCommit={(name) => ops.update(constant.id, { name })}
        note={
          <>
            数式では <code>{`{${constant.name}}`}</code> と書きます。名前を変えると、使っている数式も書き換わります。
          </>
        }
      />
      <TypeField constant={constant} ops={ops} />
      {constant.type === "currency" && (
        <section className="panel-section">
          <label className="field">
            <span>通貨</span>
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
            % で表示（0.1 → 10%。「10」と打つと 10%）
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
            値（TRUE）
          </label>
        </section>
      ) : (
        <TextField
          key={`value-${constant.id}-${constant.type}`}
          label="値"
          field="value"
          value={constant.value}
          placeholder={VALUE_HINTS[constant.type]}
          onCommit={(value) => ops.update(constant.id, { value })}
          note={constant.value !== "" && constant.display !== constant.value ? <>表示：{constant.display}</> : null}
        />
      )}
      <TextField
        key={`memo-${constant.id}`}
        label="メモ"
        field="memo"
        value={constant.memo}
        multiline
        placeholder="何の値か・いつ見直すか など"
        onCommit={(memo) => ops.update(constant.id, { memo })}
      />
      <section className="panel-section">
        <h3>使っている計算列</h3>
        {used === 0 ? (
          <p className="panel-note">まだどの数式でも使っていません。</p>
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
              title: "定数の削除",
              message: <p>定数「{constant.name}」を削除しますか？「元に戻す」で取り消せます。</p>,
              confirmLabel: "削除する",
              danger: true,
              onConfirm: () => ops.remove(constant.id),
            })
          }
        >
          この定数を削除
        </button>
        {used > 0 && <p className="panel-note">{used}つの計算列で使っているので削除できません。数式から外してから削除してください。</p>}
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
        <span>型</span>
        <div className="type-choices" role="radiogroup" aria-label="型" ref={ref} onKeyDown={onKeyDown}>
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
