// テーブルそのものの操作（左の一覧・リボン・右クリックから）

import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import { single } from "../../grid/selection";
import type { Selection } from "../../grid/selection";
import { msg } from "../../shared/i18n";
import { TABLE_COPY_WARN_ROWS, type TableInfo } from "../../shared/protocol";
import { readOnlyMessage } from "../../shared/readOnly";
import { MOD, message } from "../appText";
import { writeClipboardTable } from "../clipboard";
import type { ActionContext, Busy, Setter } from "./context";

/** 左の一覧で複数選んだテーブル。anchor は Shift で広げる起点 */
export type PickedTables = { ids: string[]; anchor: string };

export function tableActions(
  ctx: ActionContext,
  {
    activeId,
    pickedTables,
    suppressTableClick,
    askTruncate,
    closeEditingPanels,
    setBusy,
    setFocusTableItem,
    setPickedTables,
    setRenamingId,
    setSelection,
    setTableDrop,
  }: {
    activeId: string | null;
    pickedTables: PickedTables | null;
    suppressTableClick: RefObject<boolean>;
    askTruncate: (title: string, message: string, confirmLabel: string) => Promise<boolean>;
    closeEditingPanels: () => void;
    setBusy: Setter<Busy | null>;
    setFocusTableItem: Setter<string | null>;
    setPickedTables: Setter<PickedTables | null>;
    setRenamingId: Setter<string | null>;
    setSelection: Setter<Selection>;
    setTableDrop: Setter<{ tableId: string; gap: number | null } | null>;
  },
) {
  const { engine, grid, switching, tables, apply, fail, setConfirm, setError, setNotice, setPanelOpen, tableOp } = ctx;

  /** 新しいテーブルを作って開く */
  const createTable = async () => {
    if (!engine) return;
    try {
      const r = await engine.request({ type: "createTable" });
      apply(r.workbook, r.tableId);
      setPanelOpen(false);
      grid.current?.focus();
    } catch (e) {
      fail(e);
    }
  };

  /** テーブルの並びを変える。to はほかのテーブルのあいだの位置（移すテーブルを除いて数える） */
  const moveTable = async (tableId: string, to: number) => {
    if (!engine || switching.current) return;
    await tableOp(engine.request({ type: "moveTable", tableId, to }));
  };

  /**
   * 左の一覧のテーブルをつかんで上下に動かす。4px 動かすまではドラッグにしない（押しただけなら切り替え）。
   * ファイルのドロップ（HTML のドラッグ＆ドロップ）と混ざらないよう、ポインターのイベントで作る
   */
  const startTableDrag = (e: ReactPointerEvent<HTMLButtonElement>, tableId: string) => {
    if (e.button !== 0 || tables.length < 2) return;
    const list = e.currentTarget.closest<HTMLElement>(".table-list");
    if (!list) return;
    const startY = e.clientY;
    const from = tables.findIndex((t) => t.id === tableId);
    let gap: number | null = null;
    /** 何番目のテーブルの上に入るか（0〜テーブルの数） */
    const gapAt = (y: number) => {
      const items = [...list.querySelectorAll<HTMLElement>(".table-item")];
      const index = items.findIndex((el) => {
        const r = el.getBoundingClientRect();
        return y < r.top + r.height / 2;
      });
      return index < 0 ? items.length : index;
    };
    const move = (ev: PointerEvent) => {
      if (gap === null && Math.abs(ev.clientY - startY) < 4) return;
      gap = gapAt(ev.clientY);
      // 元の場所の上下（動かしても並びが変わらない所）には線を出さない
      setTableDrop({ tableId, gap: gap === from || gap === from + 1 ? null : gap });
    };
    const end = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setTableDrop(null);
      if (gap === null) return;
      // ドラッグのあとの click では、テーブルを切り替えない
      suppressTableClick.current = true;
      setTimeout(() => (suppressTableClick.current = false));
      if (ev.type === "pointercancel") return;
      const to = gap > from ? gap - 1 : gap;
      if (to !== from) void moveTable(tableId, to);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  /** テーブルの名前の入力欄を開く。読み取り専用のテーブルなら、開かずに理由を出す */
  const startTableRename = (tableId: string | null) => {
    const table = tables.find((t) => t.id === tableId);
    if (!table) return;
    if (table.readOnly) {
      setNotice(readOnlyMessage(table.name));
      return;
    }
    setRenamingId(table.id);
  };

  /** テーブルの名前を変える。変えられなければ false（入力欄を元の名前に戻す） */
  const renameTable = async (tableId: string, name: string): Promise<boolean> => {
    if (!engine || name === tables.find((t) => t.id === tableId)?.name) return true;
    try {
      const r = await engine.request({ type: "renameTable", tableId, name });
      if (r.ok) {
        apply(r.workbook);
        return true;
      }
      setError(r.message);
    } catch (e) {
      fail(e);
    }
    return false;
  };

  /** テーブルをコピーし、コピーを開く */
  const duplicateTable = async (tableId: string) => {
    if (!engine) return;
    try {
      const r = await engine.request({ type: "duplicateTable", tableId });
      apply(r.workbook, r.tableId);
      setSelection(single(0, 0));
      grid.current?.focus();
    } catch (e) {
      fail(e);
    }
  };

  /** テーブルをまるごとクリップボードにコピーする（左の一覧で ⌘C）。行が多ければ先に確かめる */
  const copyTableToClipboard = (table: TableInfo) => {
    if (!engine) return;
    const rows = table.filter?.totalRows ?? table.rowCount;
    const run = () => {
      const label = msg.app.copyingTable(table.name);
      setBusy({ label, loaded: 0, total: 0 });
      const data = engine.request({ type: "copyTable", tableId: table.id }).then((r) => {
        if (!r.ok) throw new Error(r.message);
        return r;
      });
      writeClipboardTable(data)
        .then(async () => setNotice(msg.app.copiedTable(table.name, (await data).rows.toLocaleString("ja-JP"), `${MOD}V`)))
        .catch((e: unknown) => setError(msg.app.copyFailed(message(e))))
        .finally(() => setBusy(null));
    };
    if (rows <= TABLE_COPY_WARN_ROWS) {
      run();
      return;
    }
    setConfirm({
      title: msg.app.copyTableTitle,
      message: (
        <p>
          {msg.app.copyTableWarn(table.name, rows.toLocaleString("ja-JP"))}
        </p>
      ),
      confirmLabel: msg.app.copyTableConfirm,
      onConfirm: run,
    });
  };

  /** クリップボードの中身をテーブルとして貼る（左の一覧で ⌘V）。after のテーブルのすぐ下に置く */
  const pasteTableFromClipboard = (after: string | null, html: string, text: string) => {
    if (!engine) return;
    const label = msg.app.pasting;
    setBusy({ label, loaded: 0, total: 0 });
    const request = { type: "pasteTable", afterTableId: after, html, text } as const;
    engine
      .request(request)
      .then(async (first) => {
        let r = first;
        // 10万字を超えるセルがあれば、切り詰めて貼るか聞いてから頼み直す
        if (!r.ok && r.needTruncate) {
          setBusy(null);
          if (!(await askTruncate(msg.app.pasteTableTitle, r.message, msg.app.truncatePaste))) return;
          setBusy({ label, loaded: 0, total: 0 });
          r = await engine.request({ ...request, truncateLongText: true });
        }
        if (!r.ok) {
          setError(r.message);
          return;
        }
        apply(r.workbook, r.tableId);
        const name = r.workbook.tables.find((t) => t.id === r.tableId)?.name ?? "";
        setNotice(r.notice ? msg.app.sentences(msg.app.pastedTable(name), r.notice) : msg.app.pastedTable(name));
        // 続けて貼り付け・コピーできるよう、一覧の貼ったテーブルにフォーカスを置く（一覧に描かれてから）
        setFocusTableItem(r.tableId);
      })
      .catch(fail)
      .finally(() => setBusy(null));
  };

  /** テーブルを読み取り専用にする・解除する。読み取り専用にするときは、値を変えるパネルやメニューを閉じる */
  const toggleReadOnly = async (table: TableInfo | null) => {
    if (!engine || !table) return;
    const on = !table.readOnly;
    if (on && table.id === activeId) {
      await grid.current?.commitEdit();
      closeEditingPanels();
    }
    const r = await tableOp(engine.request({ type: "setReadOnly", tableId: table.id, on }));
    if (r) setNotice(on ? msg.app.madeReadOnly(table.name) : msg.app.removedReadOnly(table.name));
  };

  /** 確かめてからテーブルを消す（ツールバーと、一覧の右クリックから） */
  const deleteTable = (table: TableInfo | null) => deleteTables(table ? [table] : []);

  /** テーブルを確かめてから消す。複数なら名前を並べ、まとめて消す（元に戻すのも1回） */
  const deleteTables = (list: readonly TableInfo[]) => {
    if (!engine || list.length === 0) return;
    const table = list[0]!;
    const shown = list.slice(0, 10);
    setConfirm({
      title: msg.app.deleteTableTitle,
      message:
        list.length === 1 ? (
          table.readOnly ? (
            <p>{msg.app.deleteReadOnlyTable(table.name)}</p>
          ) : (
            <p>{msg.app.deleteTableMessage(table.name)}</p>
          )
        ) : (
          <>
            <p>{msg.app.deleteTablesMessage(list.length)}</p>
            <ul className="confirm-list">
              {shown.map((t) => (
                <li key={t.id}>{t.readOnly ? msg.app.readOnlyTableName(t.name) : t.name}</li>
              ))}
              {list.length > shown.length && <li>{msg.app.moreTables(list.length - shown.length)}</li>}
            </ul>
          </>
        ),
      confirmLabel: msg.app.deleteConfirm,
      danger: true,
      onConfirm: () => {
        setPickedTables(null);
        void tableOp(engine.request({ type: "deleteTable", tableIds: list.map((t) => t.id) }));
      },
    });
  };

  /** 一覧で選んでいるテーブル（並びの順）。複数選んでいなければ、そのテーブル（focusId）だけ */
  const pickedTableList = (focusId: string): TableInfo[] => {
    if (pickedTables && pickedTables.ids.includes(focusId)) return tables.filter((t) => pickedTables.ids.includes(t.id));
    return tables.filter((t) => t.id === focusId);
  };

  /** 一覧の from から to までを選ぶ（Shift＋クリック、Shift+↑↓） */
  const pickTableRange = (anchor: string, to: string) => {
    const a = tables.findIndex((t) => t.id === anchor);
    const b = tables.findIndex((t) => t.id === to);
    if (a < 0 || b < 0) return;
    setPickedTables({ ids: tables.slice(Math.min(a, b), Math.max(a, b) + 1).map((t) => t.id), anchor });
  };

  return {
    createTable,
    moveTable,
    startTableDrag,
    startTableRename,
    renameTable,
    duplicateTable,
    copyTableToClipboard,
    pasteTableFromClipboard,
    toggleReadOnly,
    deleteTable,
    deleteTables,
    pickedTableList,
    pickTableRange,
  };
}
