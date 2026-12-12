// 行・列を足す・消す・移すことと、選んだセルに入れること（今日の日付・続きを入れる・デコード・貼り付け）

import type { ReactNode } from "react";
import { single } from "../../grid/selection";
import { msg } from "../../shared/i18n";
import { nowFor, type CellRange, type NowText } from "../../shared/protocol";
import { MOD, nf, switchingMessage } from "../appText";
import type { ActionContext, Setter } from "./context";

export function rowColumnActions(
  ctx: ActionContext,
  {
    askConfirm,
    setFormulaRequest,
  }: {
    askConfirm: (request: { title: string; message: ReactNode; confirmLabel: string; danger?: boolean }) => Promise<boolean>;
    setFormulaRequest: Setter<number>;
  },
) {
  const { engine, grid, switching, busy, activeTable, selection, range, dataRange, activeCol, selectedRows, selectedCols, canDeleteRows } = ctx;
  const { apply, fail, setError, setNotice, setPanelOpen, tableOp, lockedNotice } = ctx;

  /** 選んだ範囲の上（above）か下に1行だけ足し、足した行を選ぶ（何行選んでいても1行） */
  const insertRows = async (above: boolean) => {
    if (!engine || !activeTable || !range || !dataRange || switching.current) return;
    const at = above ? dataRange.rowStart : Math.min(range.rowEnd, activeTable.rowCount);
    const r = await tableOp(engine.request({ type: "addRows", tableId: activeTable.id, at }));
    // 新しい表の情報がグリッドに届いてから選ぶ
    const col = selection.anchor.col;
    if (r) setTimeout(() => grid.current?.select({ anchor: { row: at, col }, focus: { row: at, col } }));
  };

  const deleteRows = () => {
    if (!engine || !activeTable || !dataRange || !canDeleteRows || switching.current) return;
    void tableOp(engine.request({ type: "deleteRows", tableId: activeTable.id, start: dataRange.rowStart, end: dataRange.rowEnd }));
  };

  /**
   * 表の終わり（行番号 at）に空の行を1行足す（最後の行で Enter を押したとき）。足した行は元に戻すで消せる。
   * 選ぶのは GridView が先にしているので、足せなかったときだけ選び直す。続けて押したときも、頼んだ順に足す
   */
  const appendRow = async (tableId: string, at: number) => {
    const col = selection.anchor.col;
    const back = () => void setTimeout(() => grid.current?.select(single(Math.max(0, (activeTable?.rowCount ?? 1) - 1), col)));
    if (!engine || !activeTable || activeTable.id !== tableId || switching.current || lockedNotice()) {
      back();
      return;
    }
    const r = await tableOp(engine.request({ type: "addRows", tableId, at }));
    if (!r) back();
  };

  /** 選んだ範囲の左（left）か右に1列だけ足し、足した列を選ぶ（何列選んでいても1列）。型は最初に入力した値で決まる */
  const insertColumns = async (left: boolean, openPanel = false) => {
    if (!engine || !activeTable || !range || !dataRange || switching.current) return;
    const at = left ? dataRange.colStart : Math.min(range.colEnd, activeTable.columns.length);
    const r = await tableOp(engine.request({ type: "addColumns", tableId: activeTable.id, at }));
    if (!r) return;
    if (openPanel) setPanelOpen(true);
    const row = selection.anchor.row;
    setTimeout(() => grid.current?.select({ anchor: { row, col: at }, focus: { row, col: at } }));
  };

  /** col 列目の数式を、列の設定で書く（計算列でなければ、確定したときに計算列になる） */
  const openFormulaEditor = (col: number) => {
    setPanelOpen(true);
    if (col !== activeCol) {
      const row = selection.anchor.row;
      grid.current?.select({ anchor: { row, col }, focus: { row, col } });
    }
    setTimeout(() => setFormulaRequest((n) => n + 1));
  };

  /**
   * start 列目から count 列を、ほかの列のあいだの to 番目へ移し、移した列を選ぶ（to は移す列を除いて数える）。
   * 固定する列の数は変えない
   */
  const moveColumns = async (start: number, count: number, to: number) => {
    if (!engine || !activeTable || switching.current) return;
    const r = await tableOp(engine.request({ type: "moveColumns", tableId: activeTable.id, start, count, to }));
    if (!r) return;
    setTimeout(() => {
      grid.current?.selectColumns(to, to + count);
      grid.current?.revealColumn(to > start ? to + count - 1 : to);
    });
  };

  /** 見出しをドラッグして離した */
  const dropColumns = (start: number, count: number, to: number) => {
    if (busy !== null || lockedNotice()) return;
    void moveColumns(start, count, to);
  };

  /** 選んだ列を1列ずつ左（-1）か右（1）へ移す */
  const moveSelectedColumns = (direction: -1 | 1) => {
    if (!activeTable || !dataRange) return;
    void moveColumns(dataRange.colStart, dataRange.colEnd - dataRange.colStart, dataRange.colStart + direction);
  };

  const columnCount = activeTable?.columns.length ?? 0;

  const moveLeftReason =
    selectedCols === 0 ? msg.commands.reasons.moveColumnsSelect : dataRange!.colStart === 0 ? msg.commands.reasons.leftmost : null;

  const moveRightReason =
    selectedCols === 0 ? msg.commands.reasons.moveColumnsSelect : dataRange!.colEnd >= columnCount ? msg.commands.reasons.rightmost : null;

  const deleteColumns = (columnIds: string[]) => {
    if (!engine || !activeTable || columnIds.length === 0) return;
    const tableId = activeTable.id;
    void engine
      .request({ type: "deleteColumns", tableId, columnIds })
      .then((r) => (r.ok ? apply(r.workbook) : setError(r.message)), fail)
      .finally(() => grid.current?.focus());
  };

  /**
   * 今日の日付（kind = "date"）か今の日時を入れる。入力中ならカーソルの位置に文字を差し込み、
   * そうでなければ選んだセルすべてに入れて確定する（型の合わない列があれば理由を出して入れない）
   */
  const insertNow = async (kind: "date" | "datetime") => {
    if (!engine || !activeTable || !range || !dataRange || switching.current) return;
    const d = new Date();
    const p2 = (n: number) => String(n).padStart(2, "0");
    const date = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
    const datetime = `${date} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
    const now: NowText = { date, datetime, datetimeMs: `${datetime}.${String(d.getMilliseconds()).padStart(3, "0")}` };
    if (grid.current?.isEditing) {
      const column = activeTable.columns[range.colStart];
      grid.current.insertText(kind === "date" ? now.date : column?.type === "datetime" ? nowFor(column.format, now) : now.datetime);
      return;
    }
    // 1つのセルだけなら、一番下の空の行や右端の空の列でもそこへ入れる。範囲なら値の入る行・列だけ
    const single = range.rowEnd - range.rowStart === 1 && range.colEnd - range.colStart === 1;
    const target = single || selectedRows === 0 || selectedCols === 0 ? { ...range, rowEnd: range.rowStart + 1, colEnd: range.colStart + 1 } : dataRange;
    const r = await tableOp(engine.request({ type: "insertNow", tableId: activeTable.id, range: target, kind, now }));
    if (!r) return;
    const done = kind === "date" ? msg.app.insertedToday(now.date) : msg.app.insertedNow(now.datetime);
    setNotice(r.typeNotice ? msg.app.sentences(done, r.typeNotice) : done);
  };

  /** 選んだ範囲の続きを入れる。上書きする値があれば、先に確かめる */
  const fillDown = async (tableId: string, range: CellRange) => {
    if (!engine || switching.current) {
      if (switching.current) setError(switchingMessage());
      return;
    }
    try {
      let r = await engine.request({ type: "fillDown", tableId, range });
      if (!r.ok && "needOverwrite" in r) {
        const ok = await askConfirm({
          title: msg.commands.fillDown,
          message: <p>{msg.app.fillOverwrite(nf.format(r.needOverwrite))}</p>,
          confirmLabel: msg.app.fillConfirm,
          danger: true,
        });
        if (!ok) return;
        r = await engine.request({ type: "fillDown", tableId, range, overwrite: true });
      }
      if (!r.ok) {
        if ("message" in r) setError(r.message);
        return;
      }
      apply(r.workbook);
      setNotice(msg.app.filled(nf.format(r.filled)));
    } catch (e) {
      fail(e);
    } finally {
      grid.current?.focus();
    }
  };

  /** 選んだ範囲の Web のアドレスの %xx（日本語などの部分だけ）を読める形に戻す */
  const decodeUrls = async () => {
    if (!engine || !activeTable || !dataRange || switching.current) return;
    const r = await tableOp(engine.request({ type: "decodeUrls", tableId: activeTable.id, range: dataRange }));
    if (!r) return;
    if (r.failed > 0) {
      setError(msg.app.decodeFailed(nf.format(r.failed), r.firstFailed ?? ""));
    }
    if (r.decoded > 0) setNotice(msg.app.decoded(nf.format(r.decoded)));
    else if (r.failed === 0) setNotice(msg.app.nothingToDecode);
  };

  const pasteFromClipboard = () => {
    navigator.clipboard
      .readText()
      .then((text) => grid.current?.pasteText(text))
      .catch(() => setError(msg.app.clipboardReadFailed(`${MOD}V`)))
      .finally(() => grid.current?.focus());
  };

  return {
    insertRows,
    deleteRows,
    appendRow,
    insertColumns,
    openFormulaEditor,
    dropColumns,
    moveSelectedColumns,
    moveLeftReason,
    moveRightReason,
    deleteColumns,
    insertNow,
    fillDown,
    decodeUrls,
    pasteFromClipboard,
  };
}
