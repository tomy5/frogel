import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent } from "react";
import type { TableInfo } from "../shared/protocol";
import { MAX_TEXT_LENGTH, TEXT_COUNT_SHOWN_FROM, TEXT_COUNT_WARN_FROM, graphemeCount } from "../shared/textLimit";
import type { CommitResult } from "../grid/CellEditor";
import { IS_MAC } from "./shortcuts";

/** 書き込む先のセル。columnId が null なら右端の空の列、row が行数と同じなら一番下の空の行 */
type Target = { tableId: string; row: number; columnId: string | null };

export type TextPanelHandle = {
  /** 書きかけの文章があれば確定する。型に合わないなどで確定できなければ false（理由はパネルに出す） */
  commit(): Promise<boolean>;
};

type Props = {
  table: TableInfo;
  /** 選んでいるセル（右端の空の列は columns.length、一番下の空の行は rowCount） */
  row: number;
  col: number;
  /** 表の行番号（絞り込み中は絞り込む前の番号） */
  rowLabel: (row: number) => string;
  loadText: (tableId: string, row: number, columnId: string) => Promise<string>;
  save: (target: Target, text: string) => Promise<CommitResult>;
  /** 入力中の Alt+Enter などで、パネルで書き続ける文字。n が変わるたびに、選んでいるセルの編集として始める */
  draft: { text: string; caret: number; n: number } | null;
  /** 数が変わったら、文章の欄にフォーカスを移す（改行を含むセルで Enter・F2 を押したとき） */
  focusRequest: number;
  /** 確定・取り消しのあと、表にフォーカスを戻す */
  onDone: () => void;
  onClose: () => void;
};

/** 長い値は、打つのが止まってから数える（セルの入力欄と同じ） */
const COUNT_LATER_FROM = 20_000;
const COUNT_DELAY_MS = 150;

/** 右のパネル：選んでいるセルの全文を出し、テキストの列なら改行を含めて読み書きする */
export const TextPanel = forwardRef<TextPanelHandle, Props>(function TextPanel(
  { table, row, col, rowLabel, loadText, save, draft, focusRequest, onDone, onClose },
  ref,
) {
  const column = table.columns[col];
  const ghost = col >= table.columns.length;
  /** 書けるのはテキストの列（右端の空の列も、入力した値から型が決まるので書ける） */
  const editable = ghost || column?.type === "text";
  const [value, setValue] = useState("");
  const [dirty, setDirtyState] = useState(false);
  // 確定は blur からも呼ばれる。Esc で取り消して表へフォーカスを戻すときなど、描き直す前に blur が来るので、今の状態は ref で見る
  const dirtyRef = useRef(false);
  const setDirty = (next: boolean) => {
    dirtyRef.current = next;
    setDirtyState(next);
  };
  const [error, setError] = useState<string | null>(null);
  const [count, setCount] = useState(0);
  /** 今出している値のセル（書きかけのあいだは、ほかのセルを選んでもこのセルのまま） */
  const [target, setTargetState] = useState<Target | null>(null);
  const targetRef = useRef<Target | null>(null);
  const setTarget = (next: Target) => {
    targetRef.current = next;
    setTargetState(next);
  };
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const saving = useRef<Promise<boolean> | null>(null);
  const loadSeq = useRef(0);

  const current: Target = { tableId: table.id, row, columnId: ghost ? null : (column?.id ?? null) };

  // 選んでいるセルが変わったら（書きかけでなければ）、そのセルの値を読む。表が変わったとき（入力・元に戻すなど）も読み直す
  useEffect(() => {
    if (dirty) return;
    const seq = ++loadSeq.current;
    const columnId = ghost ? null : (column?.id ?? null);
    setTarget({ tableId: table.id, row, columnId });
    setError(null);
    if (columnId === null || row >= table.rowCount) {
      setValue("");
      return;
    }
    loadText(table.id, row, columnId).then(
      (text) => seq === loadSeq.current && setValue(text),
      (e: unknown) => seq === loadSeq.current && setError(e instanceof Error ? e.message : String(e)),
    );
  }, [table, row, column?.id, ghost, dirty, loadText]);

  // セルの入力中に Alt+Enter を押したとき：打っていた文字の続きから書く
  useEffect(() => {
    if (!draft) return;
    loadSeq.current++;
    setTarget({ tableId: table.id, row, columnId: ghost ? null : (column?.id ?? null) });
    setValue(draft.text);
    setDirty(true);
    setError(null);
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(draft.caret, draft.caret);
    });
    // draft.n が変わったときだけ始める
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.n]);

  useEffect(() => {
    if (focusRequest === 0) return;
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    });
  }, [focusRequest]);

  // 1,000字を超えたら文字数を出す
  useEffect(() => {
    if (value.length <= TEXT_COUNT_SHOWN_FROM) {
      setCount(0);
      return;
    }
    if (value.length <= COUNT_LATER_FROM) {
      setCount(graphemeCount(value));
      return;
    }
    const timer = setTimeout(() => setCount(graphemeCount(value)), COUNT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [value]);

  const commit = useCallback(async (): Promise<boolean> => {
    if (saving.current) return saving.current;
    const target = targetRef.current;
    if (!dirtyRef.current || !target || !textareaRef.current) return true;
    const text = textareaRef.current.value;
    saving.current = (async () => {
      try {
        const result = await save(target, text);
        if (!result.ok) {
          setError(result.message);
          return false;
        }
        // 確定を待つあいだに書き足した分があれば、書きかけのまま残す
        if (textareaRef.current?.value === text) setDirty(false);
        setError(null);
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return false;
      } finally {
        saving.current = null;
      }
    })();
    return saving.current;
  }, [save]);

  useImperativeHandle(ref, () => ({ commit }), [commit]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && (IS_MAC ? e.metaKey : e.ctrlKey)) {
      e.preventDefault();
      void commit().then((ok) => ok && onDone());
    } else if (e.key === "Escape") {
      // 書きかけを捨てて、セルの今の値に戻す
      e.preventDefault();
      setDirty(false);
      setError(null);
      onDone();
    }
  };

  const shown = target ?? current;
  const shownColumn = shown.columnId === null ? null : table.columns.find((c) => c.id === shown.columnId);
  const label = shown.row >= table.rowCount ? "新しい行" : rowLabel(shown.row);
  const place = `${label === "" ? "" : `${label === "新しい行" ? label : `${label}行目`}・`}${shownColumn ? shownColumn.name : "新しい列"}`;
  const over = count > MAX_TEXT_LENGTH;

  return (
    <aside className="side-panel text-panel" aria-label="全文">
      <div className="panel-header">
        <h2>全文</h2>
        <button type="button" className="btn icon" aria-label="全文のパネルを閉じる" onClick={onClose}>
          ×
        </button>
      </div>
      <p className="text-panel-place" data-testid="text-panel-place">
        {place}
        {dirty && <span className="text-panel-dirty">（書きかけ）</span>}
      </p>
      <textarea
        ref={textareaRef}
        className="text-panel-input"
        data-testid="text-panel-input"
        aria-label="セルの全文"
        spellCheck={false}
        readOnly={!editable && !dirty}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setDirty(true);
          setError(null);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => void commit()}
      />
      {error && (
        <p className="text-panel-error" role="alert">
          {error}
        </p>
      )}
      <div className="text-panel-footer">
        <span className="panel-note">
          {editable || dirty
            ? `${IS_MAC ? "⌘Enter" : "Ctrl+Enter"} かパネルの外を押すと確定、Esc で取り消し`
            : "テキストの列だけ、ここで書けます"}
        </span>
        {count > TEXT_COUNT_SHOWN_FROM && (
          <span
            className={`text-panel-count${over ? " over" : count > TEXT_COUNT_WARN_FROM ? " warn" : ""}`}
            data-testid="text-panel-count"
          >
            {count.toLocaleString("ja-JP")} / {MAX_TEXT_LENGTH.toLocaleString("ja-JP")}
          </span>
        )}
      </div>
    </aside>
  );
});
