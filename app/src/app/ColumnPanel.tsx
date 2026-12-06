import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { ColumnChanges, TableInfo, TypeChangePreview } from "../shared/protocol";
import {
  CHOICE_COLOR_ORDER,
  CHOICE_COLORS,
  COLUMN_TYPES,
  CURRENCIES,
  DATE_PATTERN_GROUPS,
  DATETIME_PATTERN_GROUPS,
  DEFAULT_FORMAT,
  MAX_CHOICES,
  TYPE_LABELS,
  type ChoiceColor,
  type ChoiceOption,
  type ColumnFormat,
  type ColumnMeta,
  type ColumnType,
  type CurrencyCode,
  type DatePattern,
  type DatetimePattern,
} from "../shared/schema";
import type { ConfirmRequest } from "./Modal";

const nf = new Intl.NumberFormat("ja-JP");

/** 形の見本（2026-12-05 09:30:15 を、その形で書いたもの） */
const DATE_EXAMPLES: Record<DatePattern, string> = {
  "yyyy-MM-dd": "2026-12-05",
  "yyyy-MM": "2026-12",
  "yy-MM": "26-12",
  yyyy: "2026",
  yy: "26",
};

const DATETIME_EXAMPLES: Record<DatetimePattern, string> = {
  "yyyy-MM-dd HH:mm": "2026-12-05 09:30",
  "yyyy-MM-dd HH:mm:ss": "2026-12-05 09:30:15",
  "yyyy-MM": "2026-12",
  "yy-MM": "26-12",
  yyyy: "2026",
  yy: "26",
  "HH:mm:ss": "09:30:15",
  "HH:mm": "09:30",
};

export type PanelOps = {
  /** 失敗したら理由を返す */
  update(columnId: string, changes: ColumnChanges): Promise<string | null>;
  previewTypeChange(columnId: string, type: ColumnType): Promise<TypeChangePreview>;
  changeType(columnId: string, type: ColumnType): void;
  countChoiceUse(columnId: string, optionId: number): Promise<number>;
  setFrozen(count: number): void;
  deleteColumn(columnId: string): void;
  confirm(request: ConfirmRequest): void;
};

type Props = {
  table: TableInfo;
  colIndex: number;
  ops: PanelOps;
  onClose: () => void;
  /** 数が変わったら、パネルの最初の入力欄へフォーカスを移す（キーボードで開いたとき） */
  focusRequest?: number;
};

/** 右の列の設定：名前・型・書式・選択肢・固定・削除 */
export function ColumnPanel({ table, colIndex, ops, onClose, focusRequest = 0 }: Props) {
  const column = table.columns[colIndex];
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focusRequest === 0) return;
    ref.current?.querySelector<HTMLElement>("input, select, button:not([aria-label='列の設定を閉じる'])")?.focus();
  }, [focusRequest]);
  /** Esc で閉じて表に戻る（入力欄が Esc を使ったときは閉じない） */
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing) return;
    e.preventDefault();
    onClose();
  };
  const header = (
    <div className="panel-header">
      <h2>列の設定</h2>
      <button type="button" className="btn icon" aria-label="列の設定を閉じる" onClick={onClose}>
        ×
      </button>
    </div>
  );
  if (!column) {
    // 右端のいつも空いている列
    return (
      <aside ref={ref} className="column-panel" aria-label="列の設定" onKeyDown={onKeyDown}>
        {header}
        <p className="panel-note">右端の空の列です。値を入力すると新しい列になり、入力した値から型が決まります。</p>
      </aside>
    );
  }
  const undecided = table.undecided.includes(column.id);
  return (
    <aside ref={ref} className="column-panel" aria-label="列の設定" onKeyDown={onKeyDown}>
      {header}
      <NameField key={`name-${column.id}`} column={column} ops={ops} />
      <TypeField column={column} undecided={undecided} ops={ops} />
      <FormatFields column={column} ops={ops} />
      {column.type === "choice" && <ChoiceEditor key={`choices-${column.id}`} column={column} ops={ops} />}
      <section className="panel-section">
        <h3>同じ値の表示</h3>
        <label className="check">
          <input
            type="checkbox"
            checked={!!column.hideRepeats}
            onChange={(e) => void ops.update(column.id, { hideRepeats: e.target.checked })}
          />
          上の行と同じ値を隠す
        </label>
        <p className="panel-note">
          見た目だけで、値はそのまま残ります。左にも隠す列があるときは、その列の値が変わった行で改めて表示します。
        </p>
      </section>
      <section className="panel-section">
        <h3>列の固定</h3>
        <p className="panel-note">
          {table.frozenColumns > 0 ? `左から${table.frozenColumns}列を固定しています` : "固定している列はありません"}
        </p>
        <div className="panel-row">
          <button type="button" className="btn" onClick={() => ops.setFrozen(colIndex + 1)}>
            この列まで固定
          </button>
          {table.frozenColumns > 0 && (
            <button type="button" className="btn" onClick={() => ops.setFrozen(0)}>
              固定を解除
            </button>
          )}
        </div>
      </section>
      <section className="panel-section">
        <button
          type="button"
          className="btn danger-outline"
          disabled={table.columns.length <= 1}
          title={table.columns.length <= 1 ? "最後の列は削除できません" : undefined}
          onClick={() =>
            ops.confirm({
              title: "列の削除",
              message: <p>列「{column.name}」を削除しますか？「元に戻す」で取り消せます。</p>,
              confirmLabel: "削除する",
              danger: true,
              onConfirm: () => ops.deleteColumn(column.id),
            })
          }
        >
          この列を削除
        </button>
      </section>
    </aside>
  );
}

function NameField({ column, ops }: { column: ColumnMeta; ops: PanelOps }) {
  const [value, setValue] = useState(column.name);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setValue(column.name), [column.name]);

  const commit = async () => {
    if (value === column.name) return;
    const message = await ops.update(column.id, { name: value });
    setError(message);
    if (message) setValue(column.name);
  };

  return (
    <section className="panel-section">
      <label className="field">
        <span>列名</span>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") setValue(column.name);
          }}
        />
      </label>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** 型を決めていない列のときに、型の選択に出す値 */
const AUTO = "auto";

function TypeField({ column, undecided, ops }: { column: ColumnMeta; undecided: boolean; ops: PanelOps }) {
  const [checking, setChecking] = useState(false);

  const change = async (type: ColumnType) => {
    setChecking(true);
    try {
      const preview = await ops.previewTypeChange(column.id, type);
      if (preview.failures === 0 && preview.timesDropped === 0) {
        ops.changeType(column.id, type);
        return;
      }
      if (preview.failures === 0) {
        // 日時を日付にする：時刻は消えるが、日付は残る
        ops.confirm({
          title: "型の変更",
          message: (
            <p>
              {nf.format(preview.timesDropped)}行の値の時刻が消え、日付だけが残ります。「元に戻す」で取り消せます。
            </p>
          ),
          confirmLabel: `${TYPE_LABELS[type]}に変更する`,
          danger: true,
          onConfirm: () => ops.changeType(column.id, type),
        });
        return;
      }
      ops.confirm({
        title: "型の変更",
        message: (
          <>
            <p>
              {nf.format(preview.failures)}行の値が{TYPE_LABELS[type]}として読めないため、空値になります。
              「元に戻す」で取り消せます。
            </p>
            <p className="examples">
              例：{preview.examples.map((e) => `${nf.format(e.row)}行目「${e.value}」`).join("、")}
            </p>
          </>
        ),
        confirmLabel: `${TYPE_LABELS[type]}に変更する`,
        danger: true,
        onConfirm: () => ops.changeType(column.id, type),
      });
    } finally {
      setChecking(false);
    }
  };

  return (
    <section className="panel-section">
      <label className="field">
        <span>型</span>
        <select
          value={undecided ? AUTO : column.type}
          disabled={checking}
          onChange={(e) => e.target.value !== AUTO && void change(e.target.value as ColumnType)}
        >
          {undecided && <option value={AUTO}>自動（最初の値で決める）</option>}
          {COLUMN_TYPES.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABELS[t]}
            </option>
          ))}
        </select>
      </label>
      {column.autoType && (
        <p className="panel-note">
          {undecided
            ? "最初に入力した値から型を決めます。決めたあとは、ここで変えられます。"
            : "入力した値から型を決めました。列の値をすべて消すと、次の入力で決め直します。"}
        </p>
      )}
    </section>
  );
}

function FormatFields({ column, ops }: { column: ColumnMeta; ops: PanelOps }) {
  const f = column.format;
  const set = (changes: Partial<ColumnFormat>) => void ops.update(column.id, { format: { ...f, ...changes } });
  const decimalsSelect = (autoLabel: string, max: number) => (
    <label className="field">
      <span>小数の桁数</span>
      <select
        value={f.decimals === null ? "" : String(f.decimals)}
        onChange={(e) => set({ decimals: e.target.value === "" ? null : Number(e.target.value) })}
      >
        <option value="">{autoLabel}</option>
        {Array.from({ length: max + 1 }, (_, i) => (
          <option key={i} value={i}>
            {i}桁
          </option>
        ))}
      </select>
    </label>
  );

  switch (column.type) {
    case "number":
      return (
        <section className="panel-section">
          <h3>表示の形式</h3>
          {decimalsSelect("自動（いちばん長い桁に合わせる）", 6)}
          <label className="check">
            <input type="checkbox" checked={f.thousands} onChange={(e) => set({ thousands: e.target.checked })} />
            3桁ごとに区切る（1,234）
          </label>
        </section>
      );
    case "currency":
      return (
        <section className="panel-section">
          <h3>表示の形式</h3>
          <label className="field">
            <span>通貨</span>
            <select value={f.currency} onChange={(e) => set({ currency: e.target.value as CurrencyCode })}>
              {(Object.keys(CURRENCIES) as CurrencyCode[]).map((code) => (
                <option key={code} value={code}>
                  {CURRENCIES[code].label}
                </option>
              ))}
            </select>
          </label>
          {decimalsSelect(`通貨に合わせる（${CURRENCIES[f.currency].decimals}桁）`, 4)}
        </section>
      );
    case "date":
      return (
        <section className="panel-section">
          <h3>表示の形式</h3>
          <label className="field">
            <span>日付の形</span>
            <select value={f.datePattern} onChange={(e) => set({ datePattern: e.target.value as DatePattern })}>
              {DATE_PATTERN_GROUPS.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.patterns.map((p) => (
                    <option key={p} value={p}>
                      {DATE_EXAMPLES[p]}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        </section>
      );
    case "datetime":
      return (
        <section className="panel-section">
          <h3>表示の形式</h3>
          <label className="field">
            <span>日時の形</span>
            <select
              value={f.datetimePattern ?? DEFAULT_FORMAT.datetimePattern}
              onChange={(e) => set({ datetimePattern: e.target.value as DatetimePattern })}
            >
              {DATETIME_PATTERN_GROUPS.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.patterns.map((p) => (
                    <option key={p} value={p}>
                      {DATETIME_EXAMPLES[p]}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        </section>
      );
    default:
      return null;
  }
}

function ChoiceEditor({ column, ops }: { column: ColumnMeta; ops: PanelOps }) {
  const [error, setError] = useState<string | null>(null);
  const save = async (options: ChoiceOption[]) => setError(await ops.update(column.id, { options }));

  const add = () => {
    const id = column.options.reduce((m, o) => Math.max(m, o.id), 0) + 1;
    let n = column.options.length + 1;
    while (column.options.some((o) => o.label === `選択肢${n}`)) n++;
    const color = CHOICE_COLOR_ORDER[column.options.length % CHOICE_COLOR_ORDER.length]!;
    void save([...column.options, { id, label: `選択肢${n}`, color }]);
  };

  const remove = async (option: ChoiceOption) => {
    const count = await ops.countChoiceUse(column.id, option.id);
    const next = column.options.filter((o) => o.id !== option.id);
    if (count === 0) {
      void save(next);
      return;
    }
    ops.confirm({
      title: "選択肢の削除",
      message: (
        <p>
          「{option.label}」は{nf.format(count)}行で使われています。削除すると、それらのセルは空値になります。
          「元に戻す」で取り消せます。
        </p>
      ),
      confirmLabel: "削除する",
      danger: true,
      onConfirm: () => void save(next),
    });
  };

  return (
    <section className="panel-section">
      <h3>選択肢</h3>
      <ul className="choice-editor">
        {column.options.map((o) => (
          <ChoiceRow
            key={o.id}
            option={o}
            onChange={(changed) => void save(column.options.map((x) => (x.id === o.id ? changed : x)))}
            onRemove={() => void remove(o)}
          />
        ))}
      </ul>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="btn" disabled={column.options.length >= MAX_CHOICES} onClick={add}>
        選択肢を追加
      </button>
    </section>
  );
}

function ChoiceRow({
  option,
  onChange,
  onRemove,
}: {
  option: ChoiceOption;
  onChange: (o: ChoiceOption) => void;
  onRemove: () => void;
}) {
  const [label, setLabel] = useState(option.label);
  useEffect(() => setLabel(option.label), [option.label]);
  const colors = CHOICE_COLORS[option.color];
  return (
    <li className="choice-row">
      <select
        aria-label={`「${option.label}」の色`}
        className="color-select"
        value={option.color}
        style={{ background: colors.background, color: colors.text }}
        onChange={(e) => onChange({ ...option, color: e.target.value as ChoiceColor })}
      >
        {CHOICE_COLOR_ORDER.map((c) => (
          <option key={c} value={c}>
            {CHOICE_COLORS[c].label}
          </option>
        ))}
      </select>
      <input
        aria-label="選択肢の名前"
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        onBlur={() => {
          if (label !== option.label) onChange({ ...option, label });
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") setLabel(option.label);
        }}
      />
      <button type="button" className="btn icon" aria-label={`「${option.label}」を削除`} onClick={onRemove}>
        ×
      </button>
    </li>
  );
}
