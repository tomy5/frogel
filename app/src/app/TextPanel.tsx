import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { TableInfo } from "../shared/protocol";
import { MAX_TEXT_LENGTH, TEXT_COUNT_SHOWN_FROM, TEXT_COUNT_WARN_FROM, graphemeCount } from "../shared/textLimit";
import type { CommitResult } from "../grid/CellEditor";
import { IS_MAC } from "./shortcuts";
import { msg } from "../shared/i18n";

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
  loadText: (tableId: string, row: number, columnId: string) => Promise<string>;
  save: (target: Target, text: string) => Promise<CommitResult>;
  /** 入力中の Alt+Enter などで、パネルで書き続ける文字。n が変わるたびに、選んでいるセルの編集として始める */
  draft: { text: string; caret: number; n: number } | null;
  /** 数が変わったら、文章の欄にフォーカスを移す（改行を含むセルで Enter・F2 を押したとき） */
  focusRequest: number;
  /** 確定・取り消しのあと、表にフォーカスを戻す */
  onDone: () => void;
  onClose: () => void;
  /** パネルの幅（px）。左の境界線を引っ張ると変わる */
  width: number;
  onResize: (width: number) => void;
};

/** パネルの幅の範囲。表は少なくとも TABLE_MIN_WIDTH は残す */
export const TEXT_PANEL_MIN_WIDTH = 240;
const TABLE_MIN_WIDTH = 320;
export const TEXT_PANEL_DEFAULT_WIDTH = 360;
export function clampPanelWidth(width: number): number {
  return Math.round(Math.max(TEXT_PANEL_MIN_WIDTH, Math.min(width, window.innerWidth - TABLE_MIN_WIDTH)));
}

/** 長い値は、打つのが止まってから数える（セルの入力欄と同じ） */
const COUNT_LATER_FROM = 20_000;
const COUNT_DELAY_MS = 150;

/** 右のパネル：選んでいるセルの全文を出し、テキストの列なら改行を含めて読み書きする */
export const TextPanel = forwardRef<TextPanelHandle, Props>(function TextPanel(
  { table, row, col, loadText, save, draft, focusRequest, onDone, onClose, width, onResize },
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
  const targetRef = useRef<Target | null>(null);
  const setTarget = (next: Target) => {
    targetRef.current = next;
  };
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const saving = useRef<Promise<boolean> | null>(null);
  const loadSeq = useRef(0);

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

  /** 左の境界線を引っ張って幅を変える（右端は動かないので、左へ引くほど広がる） */
  const startResize = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startWidth = width;
    const move = (ev: globalThis.PointerEvent) => onResize(clampPanelWidth(startWidth + startX - ev.clientX));
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      document.body.classList.remove("resizing-panel");
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
    document.body.classList.add("resizing-panel");
  };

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

  const over = count > MAX_TEXT_LENGTH;

  return (
    <aside className="side-panel text-panel" aria-label={msg.textPanel.panel} style={{ flexBasis: width }} data-dirty={dirty || undefined}>
      <div
        className="panel-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label={msg.textPanel.width}
        aria-valuenow={width}
        aria-valuemin={TEXT_PANEL_MIN_WIDTH}
        tabIndex={0}
        data-testid="text-panel-resizer"
        onPointerDown={startResize}
        onKeyDown={(e) => {
          // ← → でも幅を変えられる（境界線は左にあるので、← で広がる）
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          onResize(clampPanelWidth(width + (e.key === "ArrowLeft" ? 16 : -16)));
        }}
      />
      <div className="text-panel-header">
        <button type="button" className="btn icon" aria-label={msg.textPanel.close} onClick={onClose}>
          ×
        </button>
      </div>
      <textarea
        ref={textareaRef}
        className="text-panel-input"
        data-testid="text-panel-input"
        aria-label={msg.textPanel.text}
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
            ? msg.textPanel.editHint(IS_MAC ? "⌘Enter" : "Ctrl+Enter")
            : msg.textPanel.textOnly}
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
