import { useCallback, useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from "react";
import type { GridView } from "../grid/GridView";
import { single } from "../grid/selection";
import type { FindQuery, ReplaceResult, TableInfo } from "../shared/protocol";
import type { EngineClient } from "./engineClient";
import { indexOfCell, stepFrom } from "./findNav";
import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, ChevronRightIcon, CloseIcon } from "./icons";
import type { ConfirmRequest } from "./Modal";
import { IS_MAC, matchesShortcut, SHORTCUTS, withShortcut } from "./shortcuts";
import { msg } from "../shared/i18n";

const nf = new Intl.NumberFormat("ja-JP");

/** 打つのが止まってから探し始めるまで（ms） */
const SEARCH_DELAY = 120;
/** 探すのにこれより長くかかったら「探しています…」を出す（ms） */
const SHOW_BUSY_AFTER = 300;
/** すべて置換で、これ以上のセルを書き換えるときは先に確かめる */
export const CONFIRM_REPLACE_CELLS = 10_000;


export type FindBarHandle = {
  /** 検索欄にフォーカスし、文字を選ぶ。replace なら置換の欄も開いて、そちらにフォーカスする */
  focus(replace: boolean): void;
  /** 置換のショートカット：置換の段が閉じていれば開いてフォーカスし、開いていれば閉じて検索欄へ */
  toggleReplace(): void;
  /** 次・前の見つけたセルへ */
  step(dir: 1 | -1): void;
};

type Found = { rows: Uint32Array; cols: Uint32Array; total: number; capped: boolean };

type Props = {
  engine: EngineClient;
  table: TableInfo;
  grid: () => GridView | null;
  /** 初めに置換の欄も開くか */
  initialReplace: boolean;
  handleRef: Ref<FindBarHandle>;
  /** 入力中のセルを確定する（型に合わなければ false） */
  commitEdit: () => Promise<boolean>;
  onReplaced: (result: Extract<ReplaceResult, { ok: true }>, all: boolean) => void;
  onError: (message: string) => void;
  confirm: (request: ConfirmRequest) => void;
  onClose: () => void;
  /** 置換できない理由（行と列を入れ替えた表示のあいだ）。あれば置換のボタンを使えなくする */
  readOnly?: string | null;
};

/** 開いている間だけ覚えておく、前回の探す文字（閉じて開き直したときに残す） */
let lastQuery: FindQuery = { query: "", regex: false };
let lastReplacement = "";

/**
 * 表の右上に出す、検索と置換の欄（VSCode と同じ形）。
 * 探すのはエンジンが少しずつ行い、見つけたセルは表に塗る。打つたびに探し直し、表が変わったときも探し直す
 */
export function FindBar({ engine, table, grid, initialReplace, handleRef, commitEdit, onReplaced, onError, confirm, onClose, readOnly = null }: Props) {
  const [query, setQuery] = useState(lastQuery.query);
  const [regex, setRegex] = useState(lastQuery.regex);
  const [replacement, setReplacement] = useState(lastReplacement);
  const [showReplace, setShowReplace] = useState(initialReplace);
  const [found, setFound] = useState<Found | null>(null);
  const [current, setCurrent] = useState(-1);
  const [problem, setProblem] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [replacing, setReplacing] = useState<number | null>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  /**
   * 次の結果が届いたときに、選ぶセルをどう動かすか。
   * "query"：探す文字が変わった（今のセルから先のいちばん近いセルへ）、after：置換したセルの次へ、null：動かさない（表が変わっただけ）
   */
  const moveOnResult = useRef<"query" | { after: { row: number; col: number } } | null>("query");
  const seq = useRef(0);
  const foundRef = useRef(found);
  foundRef.current = found;
  /**
   * 今の探す文字・表の中身での結果がまだ届いていない（打った直後・表が変わった直後）。
   * そのあいだの結果は古いので、置換の確かめ（1万セル以上なら聞く）や、置き換えるセルの判断に使わない
   */
  const [stale, setStale] = useState(false);
  const staleRef = useRef(false);
  const freshWaiters = useRef<((fresh: boolean) => void)[]>([]);
  const settle = (fresh: boolean) => {
    staleRef.current = false;
    setStale(false);
    for (const resolve of freshWaiters.current.splice(0)) resolve(fresh);
  };
  /** 今の探す文字・表の中身での結果が届くまで待つ。届けば true、探せなかった・やめたら false */
  const waitFresh = () => (staleRef.current ? new Promise<boolean>((resolve) => freshWaiters.current.push(resolve)) : Promise.resolve(true));
  const currentRef = useRef(current);
  currentRef.current = current;

  lastQuery = { query, regex };
  lastReplacement = replacement;

  /** i 番目の見つけたセルを選んで、見えるところまでスクロールする */
  const goTo = useCallback(
    (list: Found, i: number) => {
      setCurrent(i);
      if (i >= 0) grid()?.select(single(list.rows[i]!, list.cols[i]!));
    },
    [grid],
  );

  // 探す文字・探し方・表が変わったら探し直す
  const tableId = table.id;
  const prevTableId = useRef(tableId);
  useEffect(() => {
    if (prevTableId.current !== tableId) {
      prevTableId.current = tableId;
      moveOnResult.current = "query";
    }
    const id = ++seq.current;
    if (query === "") {
      setFound(null);
      setCurrent(-1);
      setProblem(null);
      setSearching(false);
      settle(false);
      void engine.request({ type: "cancelFind" });
      return;
    }
    staleRef.current = true;
    setStale(true);
    let busyTimer: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      busyTimer = setTimeout(() => id === seq.current && setSearching(true), SHOW_BUSY_AFTER);
      // 選ぶセルを動かすときは、起点から最初に見つけたセルを、全部を探し終える前に選ぶ
      const move = moveOnResult.current;
      const anchor = grid()?.selection.anchor ?? { row: 0, col: 0 };
      const from = move === "query" ? anchor : move ? { ...move.after, after: true } : undefined;
      engine
        .request({ type: "find", tableId, query: { query, regex }, ...(from && { from }) }, undefined, (cell) => {
          if (id !== seq.current || moveOnResult.current !== move) return;
          grid()?.select(single(cell.row, cell.col));
        })
        .then((r) => {
          if (id !== seq.current || r.status === "stopped") return;
          clearTimeout(busyTimer);
          setSearching(false);
          if (r.status === "error") {
            setProblem(r.message);
            setFound(null);
            foundRef.current = null;
            setCurrent(-1);
            settle(false);
            return;
          }
          setProblem(null);
          const list: Found = { rows: r.rows, cols: r.cols, total: r.total, capped: r.capped };
          setFound(list);
          foundRef.current = list;
          settle(true);
          const anchor = grid()?.selection.anchor ?? { row: 0, col: 0 };
          const move = moveOnResult.current;
          moveOnResult.current = null;
          if (move === "query") goTo(list, stepFrom(list, anchor, 1, true));
          else if (move) goTo(list, stepFrom(list, move.after, 1));
          else setCurrent(indexOfCell(list, anchor));
        })
        .catch((e: unknown) => {
          if (id !== seq.current) return;
          setSearching(false);
          setProblem(e instanceof Error ? e.message : String(e));
          settle(false);
        });
    }, SEARCH_DELAY);
    return () => {
      clearTimeout(timer);
      clearTimeout(busyTimer);
    };
    // 表の中身が変わったら（revision）探し直す
  }, [engine, tableId, table.revision, query, regex, grid, goTo]);

  // 見つけたセルを表に塗る。閉じたら消し、探している途中の検索もやめる
  useEffect(() => {
    grid()?.setFindMarks(found ? { rows: found.rows, cols: found.cols, current } : null);
  }, [found, current, grid]);
  useEffect(
    () => () => {
      seq.current++;
      grid()?.setFindMarks(null);
      void engine.request({ type: "cancelFind" }).catch(() => undefined);
    },
    [engine, grid],
  );

  /** 次・前の見つけたセルへ（今選んでいるセルから数える） */
  const step = useCallback(
    (dir: 1 | -1) => {
      const list = foundRef.current;
      if (!list || list.total === 0) return;
      const anchor = grid()?.selection.anchor ?? { row: 0, col: 0 };
      goTo(list, stepFrom(list, anchor, dir));
    },
    [grid, goTo],
  );

  /** 置換の段を開け閉めする。開いたら置換の欄へ、閉じたら検索欄へフォーカスする */
  const showReplaceRef = useRef(showReplace);
  showReplaceRef.current = showReplace;
  const toggleReplace = useCallback(() => {
    const open = !showReplaceRef.current;
    setShowReplace(open);
    setTimeout(() => (open ? replaceInput.current : findInput.current)?.select(), 0);
  }, []);

  useImperativeHandle(
    handleRef,
    () => ({
      focus(replace) {
        if (replace) {
          setShowReplace(true);
          // 開いたあとの欄にフォーカスする
          setTimeout(() => replaceInput.current?.select(), 0);
        } else {
          findInput.current?.select();
        }
      },
      toggleReplace,
      step,
    }),
    [step, toggleReplace],
  );

  useEffect(() => {
    if (initialReplace) replaceInput.current?.select();
    else findInput.current?.select();
    // 開いたときだけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const searchQuery = (): FindQuery => ({ query, regex });

  /** 今選んでいるセルが当たっていれば置き換え、次の見つけたセルへ。当たっていなければ次の見つけたセルへ移るだけ */
  const replaceOne = async () => {
    if (!foundRef.current || replacing !== null) return;
    if (readOnly) return onError(readOnly);
    if (!(await commitEdit())) return;
    // 打った直後・入力を確定した直後は、今の結果が届いてから判断する
    if (!(await waitFresh())) return;
    const list = foundRef.current;
    if (!list) return;
    const anchor = grid()?.selection.anchor ?? { row: 0, col: 0 };
    if (indexOfCell(list, anchor) < 0) {
      step(1);
      return;
    }
    try {
      const r = await engine.request({ type: "replaceCell", tableId, row: anchor.row, col: anchor.col, query: searchQuery(), replacement });
      if (!r.ok) return onError(r.message);
      moveOnResult.current = { after: anchor };
      onReplaced(r, false);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };

  const replaceAll = async () => {
    if (replacing !== null || query === "") return;
    if (readOnly) return onError(readOnly);
    if (!(await commitEdit())) return;
    const run = async () => {
      setReplacing(0);
      try {
        const r = await engine.request({ type: "replaceAll", tableId, query: searchQuery(), replacement }, (done, total) =>
          setReplacing(total > 0 ? Math.floor((done / total) * 100) : 0),
        );
        if (!r.ok) return onError(r.message);
        onReplaced(r, true);
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
      } finally {
        setReplacing(null);
      }
    };
    // 結果が届く前（打った直後・入力を確定した直後）に押されたら、届くのを待ってから件数で確かめる。
    // 古い結果や結果のないまま進むと、1万セル以上でも確かめずに置き換えてしまうため
    if (!(await waitFresh())) return;
    const list = foundRef.current;
    if (!list || list.total === 0) return;
    if (list.capped || list.total >= CONFIRM_REPLACE_CELLS) {
      const cells = msg.find.cells(nf.format(list.total), list.capped);
      confirm({
        title: msg.find.replaceAll,
        message: msg.find.replaceAllConfirm(cells, IS_MAC ? "⌘Z" : "Ctrl+Z"),
        confirmLabel: msg.find.replaceConfirmLabel,
        onConfirm: () => void run(),
      });
      return;
    }
    await run();
  };

  /** 検索欄・置換の欄で共通のキー */
  const commonKeys = (e: KeyboardEvent<HTMLInputElement>): boolean => {
    const native = e.nativeEvent;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return true;
    }
    // 置換のショートカット（置換の段の開け閉め）は、App のショートカットの処理が toggleReplace を呼ぶ（ここで受けると2回開け閉めになる）
    if (matchesShortcut(native, SHORTCUTS.find)) {
      e.preventDefault();
      findInput.current?.select();
      return true;
    }
    if (matchesShortcut(native, SHORTCUTS.findNext) || matchesShortcut(native, SHORTCUTS.findPrevious)) {
      e.preventDefault();
      step(matchesShortcut(native, SHORTCUTS.findPrevious) ? -1 : 1);
      return true;
    }
    return false;
  };

  let count: string;
  if (searching) count = msg.find.searching;
  else if (!found) count = "";
  else if (found.total === 0) count = msg.find.notFound;
  else count = msg.find.count(current >= 0 ? nf.format(current + 1) : null, nf.format(found.total), found.capped);

  return (
    <div className="find-bar" role="search" aria-label={msg.find.region} data-testid="find-bar">
      <button
        type="button"
        className="find-toggle-replace"
        aria-label={showReplace ? msg.find.closeReplace : msg.find.openReplace}
        title={showReplace ? msg.find.closeReplace : withShortcut(msg.find.openReplace, "replace")}
        aria-expanded={showReplace}
        onClick={() => setShowReplace((v) => !v)}
      >
        {showReplace ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />}
      </button>
      <div className="find-rows">
        <div className="find-row">
          <div className={`find-field${problem ? " invalid" : ""}`}>
            <input
              ref={findInput}
              type="text"
              value={query}
              placeholder={msg.find.placeholder}
              aria-label={msg.find.query}
              title={msg.find.hint}
              spellCheck={false}
              data-testid="find-input"
              onChange={(e) => {
                moveOnResult.current = "query";
                setQuery(e.target.value);
              }}
              onKeyDown={(e) => {
                if (commonKeys(e)) return;
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  step(e.shiftKey ? -1 : 1);
                }
              }}
            />
            <button
              type="button"
              className={`find-option${regex ? " on" : ""}`}
              aria-pressed={regex}
              aria-label={msg.find.regex}
              title={msg.find.regex}
              data-testid="find-regex"
              onClick={() => {
                moveOnResult.current = "query";
                setRegex((v) => !v);
                findInput.current?.focus();
              }}
            >
              .*
            </button>
          </div>
          <span className="find-count" data-testid="find-count" aria-live="polite">
            {count}
          </span>
          <button
            type="button"
            className="find-button"
            aria-label={msg.find.previous}
            title={withShortcut(msg.find.previousTitle, "findPrevious")}
            disabled={!found || found.total === 0}
            onClick={() => step(-1)}
          >
            <ArrowUpIcon size={14} />
          </button>
          <button
            type="button"
            className="find-button"
            aria-label={msg.find.next}
            title={withShortcut(msg.find.nextTitle, "findNext")}
            disabled={!found || found.total === 0}
            onClick={() => step(1)}
          >
            <ArrowDownIcon size={14} />
          </button>
          <button type="button" className="find-button" aria-label={msg.find.close} title={msg.find.closeTitle} onClick={onClose}>
            <CloseIcon size={14} />
          </button>
        </div>
        {showReplace && (
          <div className="find-row">
            <div className="find-field">
              <input
                ref={replaceInput}
                type="text"
                value={replacement}
                placeholder={msg.find.replacePlaceholder}
                aria-label={msg.find.replacement}
                title={regex ? msg.find.replacementRegexHint : undefined}
                spellCheck={false}
                data-testid="replace-input"
                onChange={(e) => setReplacement(e.target.value)}
                onKeyDown={(e) => {
                  if (commonKeys(e)) return;
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    if (IS_MAC ? e.metaKey : e.ctrlKey) void replaceAll();
                    else void replaceOne();
                  }
                }}
              />
            </div>
            <button
              type="button"
              className="find-text-button"
              title={readOnly ?? msg.find.replaceOneTitle}
              disabled={!found || found.total === 0 || stale || replacing !== null || readOnly !== null}
              data-testid="replace-one"
              onClick={() => void replaceOne()}
            >
              {msg.find.replaceOne}
            </button>
            <button
              type="button"
              className="find-text-button"
              title={readOnly ?? msg.find.replaceAllTitle(IS_MAC ? "⌘Enter" : "Ctrl+Enter", IS_MAC ? "⌘Z" : "Ctrl+Z")}
              disabled={query === "" || problem !== null || stale || !found || found.total === 0 || replacing !== null || readOnly !== null}
              data-testid="replace-all"
              onClick={() => void replaceAll()}
            >
              {replacing !== null ? msg.find.replacing(replacing) : msg.find.replaceAll}
            </button>
          </div>
        )}
        {problem && (
          <p className="find-problem" role="alert" data-testid="find-problem">
            {problem}
          </p>
        )}
        {!problem && found && found.total === 0 && !searching && <p className="find-hint">{msg.find.hint}</p>}
        {table.filter && (
          <p className="find-filtered" data-testid="find-filtered">
            {msg.find.filteredOnly}
          </p>
        )}
      </div>
    </div>
  );
}
