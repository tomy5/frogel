import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { flushSync } from "react-dom";
import type { ColumnChanges, FormulaPreview, TableInfo, TypeChangePreview } from "../shared/protocol";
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
import { renderFormulaHighlight } from "../grid/formulaHighlightDom";
import { IS_MAC } from "./shortcuts";
import { applyColumnPick, applySuggestion, argumentHint, columnPickRange, formulaSuggestions, type ArgumentHint, type ColumnPick, type ConstantHint, type FormulaSuggestions, type TableHint } from "../shared/formulaComplete";
import { typeIconLabel } from "../grid/typeIcons";
import { requestTypeChange, TypeChoices } from "./TypeIcon";
import { msg } from "../shared/i18n";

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
  "yyyy-MM-dd HH:mm:ss.SSS": "2026-12-05 09:30:15.250",
  "yyyy-MM": "2026-12",
  "yy-MM": "26-12",
  yyyy: "2026",
  yy: "26",
  "HH:mm:ss.SSS": "09:30:15.250",
  "HH:mm:ss": "09:30:15",
  "HH:mm": "09:30",
};

export type PanelOps = {
  /** 失敗したら理由を返す */
  update(columnId: string, changes: ColumnChanges): Promise<string | null>;
  previewTypeChange(columnId: string, type: ColumnType): Promise<TypeChangePreview>;
  changeType(columnId: string, type: ColumnType): void;
  countChoiceUse(columnId: string, optionId: number): Promise<number>;
  /** 数式を確かめる（結果の型と、置き換わる値の数。正しくなければ理由） */
  previewFormula(columnId: string, formula: string): Promise<FormulaPreview>;
  /** 数式を付ける・変える（null は数式をやめて今の値を残す）。失敗したら理由を返す */
  setFormula(columnId: string, formula: string | null): Promise<string | null>;
  /** 集計行の集計の式を確かめる・付ける（null は式をやめる）。失敗したら理由を返す */
  previewSummaryFormula(columnId: string, formula: string): Promise<FormulaPreview>;
  setSummaryFormula(columnId: string, formula: string | null): Promise<string | null>;
  /** 計算列の、計算できない行だけに絞り込む */
  filterFormulaErrors(columnId: string): void;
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
  /** 数が変わったら、今の列の数式の欄を出してフォーカスを移す（計算列を追加したとき・型のメニューで「数式」を選んだとき） */
  formulaRequest?: number;
  /**
   * n が変わったら、列 columnId の集計の式の欄を出してフォーカスを移す（集計行の一覧で「式で書く…」を選んだとき）。
   * 列を選び直すのと同時に頼むので、どの列かを一緒に渡す
   */
  summaryFormulaRequest?: { columnId: string; n: number } | null;
  /** ヘルプの「数式の書き方」を開く */
  onFormulaGuide?: () => void;
  /** 数式の欄で打っているあいだ、表の列を押したら呼ぶもの（列名を入れたら true）を表に渡す。欄から離れたら null */
  onColumnPicker?: (picker: ((col: number) => boolean) | null) => void;
  /** 数式の候補に出す定数 */
  constants?: readonly ConstantHint[];
  /** 数式の候補に出すテーブル（LOOKUP・EXISTS のため） */
  tables?: readonly TableHint[];
};

/** 右の列の設定：名前・型・書式・選択肢・固定・削除 */
export function ColumnPanel({ table, colIndex, ops, onClose, focusRequest = 0, formulaRequest = 0, summaryFormulaRequest = null, onFormulaGuide, onColumnPicker, constants = [], tables = [] }: Props) {
  const column = table.columns[colIndex];
  const ref = useRef<HTMLElement>(null);
  /** 数式の欄を出している（まだ計算列でない）列の id */
  const [formulaFor, setFormulaFor] = useState<string | null>(null);
  const [formulaFocus, setFormulaFocus] = useState(0);
  useEffect(() => {
    if (formulaRequest === 0 || !column) return;
    setFormulaFor(column.id);
    setFormulaFocus((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 頼まれたときの列だけを見る
  }, [formulaRequest]);
  /** 集計の式の欄を出している（まだ式のない）列の id */
  const [summaryFor, setSummaryFor] = useState<string | null>(null);
  const [summaryFocus, setSummaryFocus] = useState(0);
  useEffect(() => {
    if (!summaryFormulaRequest) return;
    setSummaryFor(summaryFormulaRequest.columnId);
    setSummaryFocus((n) => n + 1);
  }, [summaryFormulaRequest]);
  useEffect(() => {
    if (focusRequest === 0) return;
    ref.current?.querySelector<HTMLElement>("input, select, button:not([data-panel-close])")?.focus();
  }, [focusRequest]);
  /** Esc で閉じて表に戻る（入力欄が Esc を使ったときは閉じない） */
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing) return;
    e.preventDefault();
    onClose();
  };
  const header = (
    <div className="panel-header">
      <h2>{msg.columnPanel.title}</h2>
      <button type="button" className="btn icon" aria-label={msg.columnPanel.close} data-panel-close onClick={onClose}>
        ×
      </button>
    </div>
  );
  if (!column) {
    // 右端のいつも空いている列
    return (
      <aside ref={ref} className="column-panel" aria-label={msg.columnPanel.title} onKeyDown={onKeyDown}>
        {header}
        <p className="panel-note">{msg.columnPanel.blankColumn}</p>
      </aside>
    );
  }
  const undecided = table.undecided.includes(column.id);
  const showFormula = column.formula !== undefined || formulaFor === column.id;
  return (
    <aside ref={ref} className="column-panel" aria-label={msg.columnPanel.title} onKeyDown={onKeyDown}>
      {header}
      <NameField key={`name-${column.id}`} column={column} ops={ops} />
      <TypeField
        column={column}
        undecided={undecided}
        ops={ops}
        onFormula={() => {
          setFormulaFor(column.id);
          setFormulaFocus((n) => n + 1);
        }}
      />
      {showFormula && (
        <FormulaField
          key={`formula-${column.id}`}
          column={column}
          columns={table.columns.filter((c) => c.id !== column.id).map((c) => c.name)}
          tableColumns={table.columns}
          constants={constants}
          tables={tables}
          errorCount={table.formulaErrors?.[column.id] ?? 0}
          ops={ops}
          focusRequest={formulaFocus}
          onCancel={() => setFormulaFor(null)}
          {...(onFormulaGuide && { onGuide: onFormulaGuide })}
          {...(onColumnPicker && { onColumnPicker })}
        />
      )}
      <FormatFields column={column} ops={ops} />
      {(column.summaryFormula !== undefined || summaryFor === column.id) && (
        <FormulaField
          key={`summary-formula-${column.id}`}
          kind="summary"
          column={column}
          columns={table.columns.map((c) => c.name)}
          tableColumns={table.columns}
          constants={constants}
          tables={tables}
          errorCount={0}
          ops={ops}
          focusRequest={summaryFocus}
          onCancel={() => setSummaryFor(null)}
          {...(onFormulaGuide && { onGuide: onFormulaGuide })}
          {...(onColumnPicker && { onColumnPicker })}
        />
      )}
      {column.type === "choice" && <ChoiceEditor key={`choices-${column.id}`} column={column} ops={ops} />}
      <section className="panel-section">
        <h3>{msg.columnPanel.repeats}</h3>
        <label className="check">
          <input
            type="checkbox"
            checked={!!column.hideRepeats}
            onChange={(e) => void ops.update(column.id, { hideRepeats: e.target.checked })}
          />
          {msg.columnPanel.hideRepeats}
        </label>
        <p className="panel-note">
          {msg.columnPanel.repeatsNote}
        </p>
      </section>
      <section className="panel-section">
        <h3>{msg.columnPanel.freeze}</h3>
        <p className="panel-note">
          {table.frozenColumns > 0 ? msg.columnPanel.frozen(table.frozenColumns) : msg.columnPanel.notFrozen}
        </p>
        <div className="panel-row">
          <button type="button" className="btn" onClick={() => ops.setFrozen(colIndex + 1)}>
            {msg.columnPanel.freezeHere}
          </button>
          {table.frozenColumns > 0 && (
            <button type="button" className="btn" onClick={() => ops.setFrozen(0)}>
              {msg.columnPanel.unfreeze}
            </button>
          )}
        </div>
      </section>
      <section className="panel-section">
        <button
          type="button"
          className="btn danger-outline"
          disabled={table.columns.length <= 1}
          title={table.columns.length <= 1 ? msg.columnPanel.lastColumn : undefined}
          onClick={() =>
            ops.confirm({
              title: msg.columnPanel.deleteTitle,
              message: <p>{msg.columnPanel.deleteMessage(column.name)}</p>,
              confirmLabel: msg.columnPanel.deleteConfirm,
              danger: true,
              onConfirm: () => ops.deleteColumn(column.id),
            })
          }
        >
          {msg.columnPanel.delete}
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
        <span>{msg.columnPanel.name}</span>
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

function TypeField({ column, undecided, ops, onFormula }: { column: ColumnMeta; undecided: boolean; ops: PanelOps; onFormula: () => void }) {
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
        <span>{msg.columnPanel.type}</span>
        <TypeChoices column={column} undecided={undecided} disabled={checking} onChoose={(type) => void change(type)} onFormula={onFormula} />
      </div>
      {column.formula !== undefined && (
        <p className="panel-note">
          {msg.columnPanel.formulaType(typeIconLabel(column.type, column.format.currency))}
        </p>
      )}
      {column.autoType && column.formula === undefined && (
        <p className="panel-note">
          {undecided
            ? msg.columnPanel.autoUndecided
            : msg.columnPanel.autoDecided}
        </p>
      )}
    </section>
  );
}

/** 数式の表示のときに、先頭に薄く出す「=」と、入力の目安 */
const formulaExample = (): string => msg.columnPanel.formulaExample;

/**
 * 数式の欄。打つたびに確かめて、結果の型か、正しくない理由を出す。Enter か「適用」で付ける
 * （まだ計算列でない列で値があれば、置き換わる数を出して確かめる）。Shift+Enter で改行
 */
function FormulaField({
  kind = "column",
  column,
  columns,
  tableColumns,
  constants,
  tables,
  errorCount,
  ops,
  focusRequest,
  onCancel,
  onGuide,
  onColumnPicker,
}: {
  /** column：計算列の数式。summary：集計行の集計の式 */
  kind?: "column" | "summary";
  column: ColumnMeta;
  /** 候補に出す列名（計算列の数式では、この列は除く） */
  columns: string[];
  /** テーブルの列（表で押した列の名前を引く） */
  tableColumns: readonly ColumnMeta[];
  constants: readonly ConstantHint[];
  /** 候補に出すテーブル（LOOKUP・EXISTS のため） */
  tables: readonly TableHint[];
  onColumnPicker?: (picker: ((col: number) => boolean) | null) => void;
  errorCount: number;
  ops: PanelOps;
  focusRequest: number;
  onCancel: () => void;
  onGuide?: () => void;
}) {
  const summary = kind === "summary";
  const saved = (summary ? column.summaryFormula : column.formula) ?? "";
  /** 式がもう付いているか */
  const has = summary ? column.summaryFormula !== undefined : column.formula !== undefined;
  const preview_ = (text: string) => (summary ? ops.previewSummaryFormula(column.id, text) : ops.previewFormula(column.id, text));
  const set_ = (text: string | null) => (summary ? ops.setSummaryFormula(column.id, text) : ops.setFormula(column.id, text));
  const [text, setText] = useState(saved);
  const [preview, setPreview] = useState<FormulaPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const highlight = useRef<HTMLDivElement>(null);
  /** 列名・関数名の候補（index は選んでいるもの） */
  const [suggest, setSuggest] = useState<{ at: FormulaSuggestions; index: number } | null>(null);
  const [focused, setFocused] = useState(false);
  /** カーソルのある関数の括弧の中なら、その関数の書き方（今打っている引数に印） */
  const [hint, setHint] = useState<ArgumentHint | null>(null);
  /** カーソルの位置の言葉から候補を出し直す */
  const refreshSuggestions = (value = input.current?.value ?? "", caret = input.current?.selectionStart ?? 0) => {
    const at = formulaSuggestions(value, caret, columns, constants, tables);
    setSuggest(at ? { at, index: 0 } : null);
    setHint(argumentHint(value, caret));
  };
  const acceptSuggestion = (index: number) => {
    const ta = input.current;
    const item = suggest?.at.items[index];
    if (!ta || !suggest || !item) return;
    const next = applySuggestion(text, suggest.at, item);
    // 欄の中身をすぐ書き換えてからカーソルを置く（あとの描画を待つと、そのあいだに打った文字の途中にカーソルが戻ってしまう）
    flushSync(() => setText(next.text));
    ta.setSelectionRange(next.caret, next.caret);
    refreshSuggestions(next.text, next.caret);
  };
  /** 表を押して入れた列名（続けて押したら置き換える） */
  const lastPick = useRef<ColumnPick | null>(null);
  /**
   * 打っている途中に表の列を押したとき：値を置ける位置ならその列名を入れて true（選んだセルは動かさない）。
   * 置けない位置なら、書きかけを捨てて false（Excel と同じく、欄から抜けて押したセルを選ぶ）
   */
  const pickColumn = (col: number): boolean => {
    const ta = input.current;
    if (!ta) return false;
    const at = columnPickRange(ta.value, ta.selectionStart, ta.selectionEnd, lastPick.current);
    if (!at) {
      setText(saved);
      return false;
    }
    const target = tableColumns[col];
    if (target?.id === column.id && !summary) {
      setError(msg.columnPanel.selfReference);
      return true;
    }
    if (!target) return true;
    const next = applyColumnPick(ta.value, at, target.name);
    flushSync(() => setText(next.text));
    ta.setSelectionRange(next.caret, next.caret);
    lastPick.current = next.pick;
    setSuggest(null);
    return true;
  };
  const pickRef = useRef(pickColumn);
  pickRef.current = pickColumn;
  const pickerRef = useRef((col: number) => pickRef.current(col));
  useEffect(() => () => onColumnPicker?.(null), [onColumnPicker]);
  // 打った行数に合わせて欄を伸ばす（パネルの高さの半分まで。それより長ければ欄の中でスクロール）。
  // 角を引っ張って広げたときは、その高さより縮めない
  const autoHeight = useRef<number | null>(null);
  useLayoutEffect(() => {
    const ta = input.current;
    if (!ta) return;
    const current = ta.offsetHeight;
    const manual = autoHeight.current !== null && current !== autoHeight.current;
    ta.style.height = "auto";
    const border = ta.offsetHeight - ta.clientHeight;
    const max = Math.max(ta.offsetHeight, Math.floor((ta.closest("aside")?.clientHeight ?? window.innerHeight) / 2));
    let next = Math.min(Math.max(ta.offsetHeight, ta.scrollHeight + border), max);
    if (manual) next = Math.max(next, current);
    ta.style.height = `${next}px`;
    autoHeight.current = next;
  }, [text]);
  // 元に戻すなどで数式が変わったら、欄も合わせる
  useEffect(() => setText(saved), [saved]);
  useEffect(() => {
    if (focusRequest > 0) input.current?.focus();
  }, [focusRequest]);
  // 打つのが止まってから確かめる
  useEffect(() => {
    setError(null);
    if (text.trim() === "") {
      setPreview(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      void preview_(text).then((p) => live && setPreview(p));
    }, 150);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 式と列が変わったときだけ確かめる
  }, [text, column.id, column.type]);

  const changed = text.trim().replace(/^[=＝]\s*/, "") !== saved;

  const apply = async () => {
    if (!changed) return;
    if (text.trim() === "") {
      setError(summary ? msg.columnPanel.enterSummary(summaryExample(column.name)) : msg.columnPanel.enterFormula(formulaExample()));
      return;
    }
    const p = await preview_(text);
    setPreview(p);
    if (!p.ok) return;
    const run = async () => setError(await set_(text));
    if (!summary && column.formula === undefined && p.replaced > 0) {
      ops.confirm({
        title: msg.columnPanel.makeCalculated,
        message: (
          <>
            <p>
              {msg.columnPanel.replaceMessage(column.name, nf.format(p.replaced))}
            </p>
            <p>{msg.columnPanel.undoable}</p>
          </>
        ),
        confirmLabel: msg.columnPanel.replace,
        danger: true,
        onConfirm: () => void run(),
      });
      return;
    }
    await run();
  };

  const status =
    error !== null ? (
      <p className="field-error" role="alert">
        {error}
      </p>
    ) : preview && !preview.ok ? (
      <p className="field-error" role="alert" data-testid="formula-error">
        {preview.message}
        {preview.at !== null && msg.columnPanel.atChar(nf.format(preview.at + 1))}
      </p>
    ) : preview?.ok ? (
      <p className="panel-note" data-testid="formula-type">
        {msg.columnPanel.resultType(preview.typeLabel)}
      </p>
    ) : null;

  return (
    <section className="panel-section" data-testid={summary ? "summary-formula-field" : "formula-field"}>
      <label className="field">
        <span>{summary ? msg.columnPanel.summaryFormula : msg.columnPanel.formula}</span>
        <div className="formula-input">
          <span className="formula-equals" aria-hidden="true">
            =
          </span>
          <textarea
            ref={input}
            className="highlighted"
            value={text}
            rows={3}
            onScroll={(e) => {
              if (highlight.current) highlight.current.scrollTop = e.currentTarget.scrollTop;
            }}
            spellCheck={false}
            aria-label={summary ? msg.columnPanel.summaryFormula : msg.columnPanel.formula}
            placeholder={summary ? summaryExample(column.name) : formulaExample()}
            aria-autocomplete="list"
            onChange={(e) => {
              setText(e.target.value);
              refreshSuggestions(e.target.value, e.target.selectionStart);
            }}
            onFocus={() => {
              setFocused(true);
              refreshSuggestions();
              onColumnPicker?.(pickerRef.current);
            }}
            onBlur={() => {
              setFocused(false);
              setSuggest(null);
              onColumnPicker?.(null);
            }}
            onKeyUp={(e) => {
              if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) refreshSuggestions();
            }}
            onMouseUp={() => refreshSuggestions()}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              // 候補が出ているときは、↑↓で選び、Enter・Tab で入れ、Esc で閉じる
              if (suggest && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
                const count = suggest.at.items.length;
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  setSuggest({ ...suggest, index: (suggest.index + (e.key === "ArrowDown" ? 1 : -1) + count) % count });
                  return;
                }
                if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault();
                  acceptSuggestion(suggest.index);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setSuggest(null);
                  return;
                }
              }
              // ⌘Enter（Windows は Ctrl+Enter）で確定。Enter は改行（前の行の字下げを引き継ぐ）、Tab・Shift+Tab は字下げ
              if (e.key === "Enter" && (IS_MAC ? e.metaKey : e.ctrlKey)) {
                e.preventDefault();
                void apply();
              } else if (e.key === "Enter" && !e.altKey && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();
                const ta = e.currentTarget;
                const lineStart = ta.value.lastIndexOf("\n", ta.selectionStart - 1) + 1;
                const indent = /^[ \t]*/.exec(ta.value.slice(lineStart, ta.selectionStart))![0];
                insertText(ta, `\n${indent}`);
              } else if (e.key === "Tab" && !e.altKey && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();
                indentLines(e.currentTarget, e.shiftKey);
              } else if (e.key === "Escape" && changed) {
                // 書きかけを捨てる（もう一度 Esc でパネルを閉じる）
                e.preventDefault();
                setText(saved);
              }
            }}
          />
          <FormulaHighlight text={text} ref={highlight} />
          {focused && (suggest || hint) && (
            <div className="formula-assist" onMouseDown={(e) => e.preventDefault()}>
              {hint && <FormulaHint hint={hint} />}
              {suggest && (
              <div className="formula-suggestions" role="listbox" aria-label={msg.columnPanel.formulaSuggestions}>
                {suggest.at.items.map((item, i) => (
                  <div
                    key={item.label}
                    className="formula-suggestion"
                    role="option"
                    aria-selected={i === suggest.index}
                    onClick={() => acceptSuggestion(i)}
                  >
                    <span className="formula-suggestion-name">{item.label}</span>
                    <span className="formula-suggestion-detail">{item.detail}</span>
                  </div>
                ))}
              </div>
              )}
            </div>
          )}
        </div>
      </label>
      {status}
      <p className="panel-note">
        {summary
          ? msg.columnPanel.summaryNote
          : msg.columnPanel.formulaNote}
        {msg.columnPanel.keysNote(IS_MAC ? "⌘Enter" : "Ctrl+Enter")}
        {onGuide && (
          <>
            {" "}
            <button type="button" className="link-button" onClick={onGuide}>
              {msg.columnPanel.guide}
            </button>
          </>
        )}
      </p>
      <div className="panel-row">
        <button type="button" className="btn primary" disabled={!changed} onClick={() => void apply()}>
          {summary || has ? msg.columnPanel.apply : msg.columnPanel.makeCalculated}
        </button>
        {!has ? (
          <button type="button" className="btn" onClick={onCancel}>
            {msg.columnPanel.cancel}
          </button>
        ) : (
          <button
            type="button"
            className="btn"
            title={summary ? msg.columnPanel.clearSummaryTitle : msg.columnPanel.clearFormulaTitle}
            onClick={() =>
              void set_(null).then((problem) => {
                setError(problem);
                // 集計の式をやめたら欄も閉じる
                if (problem === null && summary) onCancel();
              })
            }
          >
            {summary ? msg.columnPanel.clearSummary : msg.columnPanel.clearFormula}
          </button>
        )}
      </div>
      {errorCount > 0 && (
        <p className="panel-note formula-error-count" data-testid="formula-error-count">
          {msg.columnPanel.errorCount(nf.format(errorCount))}{" "}
          <button type="button" className="link-button" data-testid="filter-formula-errors" onClick={() => ops.filterFormulaErrors(column.id)}>
            {msg.columnPanel.showErrors}
          </button>
        </p>
      )}
    </section>
  );
}

/** 関数の括弧の中で出す、引数の説明（今打っている引数を太字に） */
function FormulaHint({ hint }: { hint: ArgumentHint }) {
  return (
    <div className="formula-hint" data-testid="formula-hint">
      <code>
        {hint.parts.map((p, i) => (p.active ? <strong key={i}>{p.text}</strong> : <span key={i}>{p.text}</span>))}
      </code>
      <span className="formula-hint-description">{hint.description}</span>
    </div>
  );
}

/** 集計の式の例（入力欄の薄い字） */
function summaryExample(name: string): string {
  return `SUM([${name.replaceAll("]", "]]")}])`;
}

/** 字下げ1つ分 */
const INDENT = "    ";

/** カーソルの位置に文字を入れる（入力欄の「元に戻す」で戻せるように、ブラウザの入力として入れる） */
function insertText(ta: HTMLTextAreaElement, text: string): void {
  if (!document.execCommand("insertText", false, text)) {
    ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, "end");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

/**
 * Tab：選んでいる範囲が1行の中ならカーソルの位置に空白4つを入れ、複数行なら各行の先頭に空白4つを足す。
 * Shift+Tab：カーソルのある行（選んでいる各行）の先頭の空白を4つまで取る
 */
function indentLines(ta: HTMLTextAreaElement, outdent: boolean): void {
  const { value, selectionStart: start, selectionEnd: end } = ta;
  const multi = value.slice(start, end).includes("\n");
  if (!outdent && !multi) {
    insertText(ta, INDENT);
    return;
  }
  const from = value.lastIndexOf("\n", start - 1) + 1;
  // 選んだ範囲が行の先頭で終わっていれば、その行は含めない
  const lastEnd = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const toBreak = value.indexOf("\n", lastEnd);
  const to = toBreak === -1 ? value.length : toBreak;
  const lines = value.slice(from, to).split("\n");
  let removedFirst = 0;
  let removedAll = 0;
  const next = lines.map((line, i) => {
    if (!outdent) return INDENT + line;
    const n = /^ {0,4}/.exec(line)![0].length || (line.startsWith("\t") ? 1 : 0);
    if (i === 0) removedFirst = n;
    removedAll += n;
    return line.slice(n);
  });
  const block = next.join("\n");
  if (block === value.slice(from, to)) return;
  ta.setSelectionRange(from, to);
  insertText(ta, block);
  // 選んでいた範囲（カーソル）を、字下げを足した・取ったあとの位置に戻す
  const added = outdent ? -removedFirst : INDENT.length;
  const newStart = Math.max(from, start + added);
  const newEnd = multi ? from + block.length - (to - lastEnd) + (end - lastEnd) : Math.max(from, end + (outdent ? -removedAll : INDENT.length));
  ta.setSelectionRange(newStart, Math.max(newStart, newEnd));
}

/** 数式の欄の上に重ねる、色を付けた文字（欄の文字は透明にしてある）。空白には印を重ねる */
function FormulaHighlight({ text, ref }: { text: string; ref: RefObject<HTMLDivElement | null> }) {
  useLayoutEffect(() => {
    if (ref.current) renderFormulaHighlight(ref.current, text);
  }, [text, ref]);
  return <div className="formula-highlight" aria-hidden="true" ref={ref} data-testid="formula-highlight" />;
}

function FormatFields({ column, ops }: { column: ColumnMeta; ops: PanelOps }) {
  const f = column.format;
  const set = (changes: Partial<ColumnFormat>) => void ops.update(column.id, { format: { ...f, ...changes } });
  const decimalsSelect = (autoLabel: string, max: number) => (
    <label className="field">
      <span>{msg.columnPanel.decimals}</span>
      <select
        value={f.decimals === null ? "" : String(f.decimals)}
        onChange={(e) => set({ decimals: e.target.value === "" ? null : Number(e.target.value) })}
      >
        <option value="">{autoLabel}</option>
        {Array.from({ length: max + 1 }, (_, i) => (
          <option key={i} value={i}>
            {msg.columnPanel.digits(i)}
          </option>
        ))}
      </select>
    </label>
  );

  switch (column.type) {
    case "number":
      return (
        <section className="panel-section">
          <h3>{msg.columnPanel.format}</h3>
          {decimalsSelect(msg.columnPanel.decimalsAuto, 6)}
          <label className="check">
            <input type="checkbox" checked={f.thousands} onChange={(e) => set({ thousands: e.target.checked })} />
            {msg.columnPanel.thousands}
          </label>
          <label className="check">
            <input type="checkbox" data-testid="percent-format" checked={!!f.percent} onChange={(e) => set({ percent: e.target.checked })} />
            {msg.columnPanel.percent}
          </label>
          {f.percent && (
            <>
              <label className="check">
                <input type="checkbox" data-testid="percent-bar" checked={!!f.bar} onChange={(e) => set({ bar: e.target.checked })} />
                {msg.columnPanel.bar}
              </label>
              <p className="panel-note">
                {msg.columnPanel.percentNote}
              </p>
            </>
          )}
          {!f.percent && (
            <>
              <label className="check">
                <input type="checkbox" data-testid="exponent-format" checked={!!f.exponent} onChange={(e) => set({ exponent: e.target.checked })} />
                {msg.columnPanel.exponent}
              </label>
              <p className="panel-note">{msg.columnPanel.exponentNote}</p>
            </>
          )}
        </section>
      );
    case "currency":
      return (
        <section className="panel-section">
          <h3>{msg.columnPanel.format}</h3>
          {column.formula !== undefined ? (
            <p className="panel-note">{msg.columnPanel.currencyFromFormula(CURRENCIES[f.currency].label)}</p>
          ) : (
            <label className="field">
              <span>{msg.columnPanel.currency}</span>
              <select value={f.currency} onChange={(e) => set({ currency: e.target.value as CurrencyCode })}>
                {(Object.keys(CURRENCIES) as CurrencyCode[]).map((code) => (
                  <option key={code} value={code}>
                    {CURRENCIES[code].label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {decimalsSelect(msg.columnPanel.decimalsCurrency(CURRENCIES[f.currency].decimals), 4)}
        </section>
      );
    case "date":
      return (
        <section className="panel-section">
          <h3>{msg.columnPanel.format}</h3>
          <label className="field">
            <span>{msg.columnPanel.datePattern}</span>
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
          <h3>{msg.columnPanel.format}</h3>
          <label className="field">
            <span>{msg.columnPanel.datetimePattern}</span>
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
    while (column.options.some((o) => o.label === msg.columnPanel.newChoice(n))) n++;
    const color = CHOICE_COLOR_ORDER[column.options.length % CHOICE_COLOR_ORDER.length]!;
    void save([...column.options, { id, label: msg.columnPanel.newChoice(n), color }]);
  };

  const remove = async (option: ChoiceOption) => {
    const count = await ops.countChoiceUse(column.id, option.id);
    const next = column.options.filter((o) => o.id !== option.id);
    if (count === 0) {
      void save(next);
      return;
    }
    ops.confirm({
      title: msg.columnPanel.deleteChoiceTitle,
      message: (
        <p>
          {msg.columnPanel.deleteChoiceMessage(option.label, nf.format(count))}
        </p>
      ),
      confirmLabel: msg.columnPanel.deleteConfirm,
      danger: true,
      onConfirm: () => void save(next),
    });
  };

  return (
    <section className="panel-section">
      <h3>{msg.columnPanel.choices}</h3>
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
        {msg.columnPanel.addChoice}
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
      aria-label={msg.columnPanel.colorOf(label)}
      data-testid="color-picker"
      style={{ left: position.left, top: position.top }}
      onKeyDown={move}
    >
      <div role="radiogroup" aria-label={msg.columnPanel.colorOf(label)} className="color-picker-grid">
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
        aria-label={msg.columnPanel.colorIs(option.label, colors.label)}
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
        aria-label={msg.columnPanel.choiceName}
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
      <button type="button" className="btn icon" aria-label={msg.columnPanel.removeChoice(option.label)} onClick={onRemove}>
        ×
      </button>
    </li>
  );
}
