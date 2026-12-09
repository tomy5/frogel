// 列の絞り込みの条件を決める欄。列の見出しの下に出す。
//
// 型ごとの条件：
// - テキスト：値を選ぶ（違う値が多すぎるときは出さない）・含む・含まない・等しい
// - 選択肢・真偽値：値を選ぶ
// - 数値・通貨・日付・日時：範囲（以上・以下）
// - すべての型：空のセル・空でないセル
// - 計算列：計算できない行
// 「絞り込む」（Enter）で決め、「条件を消す」でこの列の条件だけを消す。Esc で閉じる。

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ColumnMeta } from "../shared/schema";
import type { FilterCondition, FilterValuesResult } from "../shared/protocol";

const nf = new Intl.NumberFormat("ja-JP");

type Kind = FilterCondition["kind"];

const KIND_LABELS: Record<Kind, string> = {
  values: "値を選ぶ",
  contains: "含む",
  notContains: "含まない",
  equals: "等しい",
  range: "範囲",
  empty: "空のセル",
  notEmpty: "空でないセル",
  formulaErrors: "計算できない行",
};

/** 型ごとに使える条件（values は値の一覧が出せるときだけ）。計算列には「計算できない行」も足す */
function kindsFor(column: ColumnMeta, valuesAvailable: boolean): Kind[] {
  const kinds = kindsForType(column.type, valuesAvailable);
  return column.formula !== undefined ? [...kinds, "formulaErrors"] : kinds;
}

function kindsForType(type: ColumnMeta["type"], valuesAvailable: boolean): Kind[] {
  switch (type) {
    case "text":
      return [...(valuesAvailable ? (["values"] as const) : []), "contains", "notContains", "equals", "empty", "notEmpty"];
    case "choice":
    case "boolean":
      return ["values", "empty", "notEmpty"];
    default:
      return ["range", "empty", "notEmpty"];
  }
}

/** 範囲の入力の例 */
function rangeExample(type: ColumnMeta["type"]): string {
  switch (type) {
    case "date":
      return "例：2026-12-06";
    case "datetime":
      return "例：2026-12-06 9:00";
    case "currency":
      return "例：1000";
    default:
      return "例：100";
  }
}

const EMPTY_KEY = "\u0000空のセル";

type Props = {
  column: ColumnMeta;
  /** この列の今の条件（なければ null） */
  current: FilterCondition | null;
  /** 欄を出す位置（画面上の、列の見出しの左下） */
  anchor: { left: number; top: number };
  loadValues: () => Promise<FilterValuesResult>;
  /** 条件を決める（null ならこの列の条件を消す）。うまくいかなければ理由を返す */
  apply: (condition: FilterCondition | null) => Promise<string | null>;
  onClose: () => void;
};

export function FilterPopover({ column, current, anchor, loadValues, apply, onClose }: Props) {
  const [values, setValues] = useState<FilterValuesResult | null>(null);
  const listable = column.type === "text" || column.type === "choice" || column.type === "boolean";
  const kinds = kindsFor(column, column.type !== "text" || values === null || values.ok);
  const [kind, setKind] = useState<Kind>(current?.kind ?? (listable ? "values" : "range"));
  const [text, setText] = useState(current && "text" in current ? current.text : "");
  const [min, setMin] = useState(current?.kind === "range" ? current.min : "");
  const [max, setMax] = useState(current?.kind === "range" ? current.max : "");
  /** 値を選ぶ：選んでいる値（空のセルは EMPTY_KEY）。null なら「すべて」（一覧が届いたら全部を選ぶ） */
  const [checked, setChecked] = useState<Set<string> | null>(
    current?.kind === "values" ? new Set([...current.values, ...(current.empty ? [EMPTY_KEY] : [])]) : null,
  );
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(anchor);

  useEffect(() => {
    if (!listable) return;
    let alive = true;
    loadValues().then(
      (r) => alive && setValues(r),
      () => alive && setValues({ ok: false }),
    );
    return () => {
      alive = false;
    };
  }, [listable, loadValues]);

  // 値の一覧が出せないテキストの列（違う値が多すぎる）は、「含む」にする
  useEffect(() => {
    if (values && !values.ok && kind === "values" && column.type === "text") setKind("contains");
  }, [values, kind, column.type]);

  // 画面からはみ出さないよう、左右と上下を収める
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const left = Math.max(8, Math.min(anchor.left, window.innerWidth - box.width - 8));
    const top = Math.max(8, Math.min(anchor.top, window.innerHeight - box.height - 8));
    setPosition({ left, top });
  }, [anchor, kind, values]);

  // 初めは条件の入力欄（なければ条件の選び方）にフォーカスする
  useEffect(() => {
    const first = ref.current?.querySelector<HTMLElement>("[data-autofocus]") ?? ref.current?.querySelector<HTMLElement>("select");
    first?.focus();
    if (first instanceof HTMLInputElement) first.select();
  }, [kind]);

  // 外を押したら閉じる
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [onClose]);

  const list = values?.ok ? values : null;
  const allKeys = useMemo(
    () => (list ? [...list.values.map((v) => v.value), ...(list.empty > 0 ? [EMPTY_KEY] : [])] : []),
    [list],
  );
  const selected = checked ?? new Set(allKeys);
  const shown = useMemo(() => {
    if (!list) return [];
    const q = search.trim().toLowerCase();
    const rows = list.values.map((v) => ({ key: v.value, label: v.value === "" ? "（空の文字）" : v.value, count: v.count }));
    if (list.empty > 0) rows.push({ key: EMPTY_KEY, label: "（空のセル）", count: list.empty });
    return q === "" ? rows : rows.filter((r) => r.label.toLowerCase().includes(q));
  }, [list, search]);

  const toggle = (key: string) => {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setChecked(next);
  };
  /** 見えている値（一覧の中を探しているときは、その結果）を、すべて選ぶか外す */
  const setAll = (on: boolean) => {
    const next = new Set(selected);
    for (const r of shown) {
      if (on) next.add(r.key);
      else next.delete(r.key);
    }
    setChecked(next);
  };

  const condition = (): FilterCondition | string => {
    switch (kind) {
      case "values": {
        if (!list) return "値の一覧を読み込んでいます";
        const picked = list.values.map((v) => v.value).filter((v) => selected.has(v));
        return { kind, values: picked, empty: selected.has(EMPTY_KEY) };
      }
      case "contains":
      case "notContains":
      case "equals":
        return { kind, text };
      case "range":
        return { kind, min, max };
      case "empty":
      case "notEmpty":
      case "formulaErrors":
        return { kind };
    }
  };

  const submit = async (next: FilterCondition | null) => {
    if (applying) return;
    setApplying(true);
    setError(null);
    const problem = await apply(next);
    setApplying(false);
    if (problem) setError(problem);
    else onClose();
  };

  const onApply = () => {
    const c = condition();
    if (typeof c === "string") setError(c);
    else void submit(c);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      onApply();
    }
  };

  return (
    <div
      ref={ref}
      className="filter-popover"
      role="dialog"
      aria-label={`「${column.name}」で絞り込む`}
      data-testid="filter-popover"
      style={{ left: position.left, top: position.top }}
      onKeyDown={onKeyDown}
    >
      <div className="filter-title">「{column.name}」で絞り込む</div>
      <label className="filter-row">
        <span className="filter-label">条件</span>
        <select value={kind} data-testid="filter-kind" onChange={(e) => setKind(e.target.value as Kind)}>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {KIND_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      {kind === "values" &&
        (list ? (
          <div className="filter-values">
            {list.values.length + (list.empty > 0 ? 1 : 0) > 8 && (
              <input
                type="search"
                className="filter-search"
                placeholder="一覧の中を探す"
                value={search}
                data-testid="filter-search"
                onChange={(e) => setSearch(e.target.value)}
              />
            )}
            <div className="filter-all">
              <button type="button" className="link-button" onClick={() => setAll(true)}>
                すべて選ぶ
              </button>
              <button type="button" className="link-button" onClick={() => setAll(false)}>
                すべて外す
              </button>
            </div>
            <ul className="filter-list" data-testid="filter-values">
              {shown.map((r) => (
                <li key={r.key}>
                  <label>
                    <input type="checkbox" checked={selected.has(r.key)} onChange={() => toggle(r.key)} />
                    <span className={`filter-value${r.key === EMPTY_KEY || r.key === "" ? " muted" : ""}`}>{r.label}</span>
                    <span className="filter-count">{nf.format(r.count)}</span>
                  </label>
                </li>
              ))}
              {shown.length === 0 && <li className="filter-none">当てはまる値がありません</li>}
            </ul>
          </div>
        ) : (
          <p className="filter-note">値の一覧を読み込んでいます…</p>
        ))}
      {(kind === "contains" || kind === "notContains" || kind === "equals") && (
        <>
          <input
            type="text"
            className="filter-input"
            value={text}
            placeholder="絞り込む文字"
            data-autofocus
            data-testid="filter-text"
            onChange={(e) => setText(e.target.value)}
          />
          <p className="filter-note">大文字と小文字、全角と半角は区別しません{kind === "notContains" ? "。空のセルも見せます" : ""}</p>
        </>
      )}
      {kind === "range" && (
        <>
          <label className="filter-row">
            <input
              type="text"
              className="filter-input"
              value={min}
              placeholder={rangeExample(column.type)}
              data-autofocus
              data-testid="filter-min"
              onChange={(e) => setMin(e.target.value)}
            />
            <span className="filter-label">以上</span>
          </label>
          <label className="filter-row">
            <input
              type="text"
              className="filter-input"
              value={max}
              placeholder={rangeExample(column.type)}
              data-testid="filter-max"
              onChange={(e) => setMax(e.target.value)}
            />
            <span className="filter-label">以下</span>
          </label>
          <p className="filter-note">片方だけでも絞り込めます。空のセルは見せません</p>
        </>
      )}
      {values && !values.ok && column.type === "text" && (
        <p className="filter-note">違う値が多すぎるため、値の一覧は出せません。文字で絞り込んでください</p>
      )}
      {error && (
        <p className="filter-error" role="alert" data-testid="filter-error">
          {error}
        </p>
      )}
      <div className="filter-actions">
        {current && (
          <button type="button" className="btn" data-testid="filter-remove" disabled={applying} onClick={() => void submit(null)}>
            条件を消す
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="btn" onClick={onClose}>
          キャンセル
        </button>
        <button type="button" className="btn primary" data-testid="filter-apply" disabled={applying} onClick={onApply}>
          {applying ? "絞り込んでいます…" : "絞り込む"}
        </button>
      </div>
    </div>
  );
}
