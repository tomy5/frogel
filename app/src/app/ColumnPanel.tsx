import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { ColumnChanges, TableInfo, TypeChangePreview } from "../shared/protocol";
import {
  CHOICE_COLOR_ORDER,
  CHOICE_COLORS,
  CURRENCIES,
  DATE_PATTERN_GROUPS,
  DATETIME_PATTERN_GROUPS,
  DEFAULT_FORMAT,
  MAX_CHOICES,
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
import { requestTypeChange, TypeChoices } from "./TypeIcon";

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
          見た目だけで、値はそのまま残ります。この列の値だけで決め、左右の列には左右されません。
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

function TypeField({ column, undecided, ops }: { column: ColumnMeta; undecided: boolean; ops: PanelOps }) {
  const [checking, setChecking] = useState(false);

  const change = async (type: ColumnType) => {
    setChecking(true);
    try {
      await requestTypeChange(column, type, ops);
    } finally {
      setChecking(false);
    }
  };

  return (
    <section className="panel-section">
      <div className="field">
        <span>型</span>
        <TypeChoices column={column} undecided={undecided} disabled={checking} onChoose={(type) => void change(type)} />
      </div>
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

/** 色の見本の並び（4列×2段）。矢印キーで動く */
const PICKER_COLUMNS = 4;

/**
 * 選択肢の色を、色の見本だけで選ぶ小さな窓。色の名前は画面に出さず、読み上げの名前にだけ持つ。
 * 押すか Enter・スペースで選び、Esc か外を押すと何も変えずに閉じる
 */
function ColorPicker({
  label,
  value,
  anchor,
  opener,
  onChoose,
  onClose,
}: {
  label: string;
  value: ChoiceColor;
  anchor: { left: number; top: number };
  opener: RefObject<HTMLButtonElement | null>;
  onChoose: (color: ChoiceColor) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const swatches = useRef<(HTMLButtonElement | null)[]>([]);
  const [position, setPosition] = useState(anchor);
  const [focused, setFocused] = useState(Math.max(0, CHOICE_COLOR_ORDER.indexOf(value)));

  // 画面からはみ出さない位置に置き、今の色にフォーカスを置く
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (box) {
      setPosition({
        left: Math.max(8, Math.min(anchor.left, window.innerWidth - box.width - 8)),
        top: box.height + anchor.top + 8 > window.innerHeight ? Math.max(8, anchor.top - box.height - 40) : anchor.top,
      });
    }
  }, [anchor]);
  useEffect(() => swatches.current[focused]?.focus(), [focused]);

  // 外を押したら閉じる（色のボタンを押したときは、ボタンの側で閉じる）
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target) || opener.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [onClose, opener]);

  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const last = CHOICE_COLOR_ORDER.length - 1;
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -PICKER_COLUMNS, ArrowDown: PICKER_COLUMNS };
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key in step) {
      e.preventDefault();
      setFocused((i) => Math.max(0, Math.min(last, i + step[e.key]!)));
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      setFocused(e.key === "Home" ? 0 : last);
    } else if (e.key === "Tab") {
      // 窓の中は矢印で動くので、Tab では窓を閉じて色のボタンに戻る
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      ref={ref}
      className="color-picker"
      role="dialog"
      aria-label={`「${label}」の色`}
      data-testid="color-picker"
      style={{ left: position.left, top: position.top }}
      onKeyDown={move}
    >
      <div role="radiogroup" aria-label={`「${label}」の色`} className="color-picker-grid">
        {CHOICE_COLOR_ORDER.map((c, i) => {
          const colors = CHOICE_COLORS[c];
          const selected = c === value;
          return (
            <button
              key={c}
              ref={(el) => {
                swatches.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={colors.label}
              tabIndex={i === focused ? 0 : -1}
              className="color-swatch"
              style={{ background: `var(--choice-${c}-bg)`, borderColor: `var(--choice-${c}-text)`, color: `var(--choice-${c}-text)` }}
              onClick={() => onChoose(c)}
            >
              {selected && (
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              )}
            </button>
          );
        })}
      </div>
    </div>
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
  const button = useRef<HTMLButtonElement>(null);
  const [pickerAt, setPickerAt] = useState<{ left: number; top: number } | null>(null);
  const closePicker = () => {
    setPickerAt(null);
    button.current?.focus();
  };
  return (
    <li className="choice-row">
      <button
        ref={button}
        type="button"
        className="color-swatch-button"
        aria-label={`「${option.label}」の色：${colors.label}`}
        aria-haspopup="dialog"
        aria-expanded={pickerAt !== null}
        style={{ background: `var(--choice-${option.color}-bg)`, borderColor: `var(--choice-${option.color}-text)` }}
        onClick={() => {
          if (pickerAt) return closePicker();
          const box = button.current!.getBoundingClientRect();
          setPickerAt({ left: box.left, top: box.bottom + 4 });
        }}
      />
      {pickerAt && (
        <ColorPicker
          label={option.label}
          value={option.color}
          anchor={pickerAt}
          opener={button}
          onChoose={(color) => {
            closePicker();
            if (color !== option.color) onChange({ ...option, color });
          }}
          onClose={closePicker}
        />
      )}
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
