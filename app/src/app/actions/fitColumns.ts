// 列の幅を中身（列名とすべての行の値）に合わせる

import type { ColumnWidth } from "../../shared/protocol";
import { msg } from "../../shared/i18n";
import { nf, switchingMessage } from "../appText";
import type { ConfirmRequest } from "../Modal";
import type { ActionContext, Busy, Setter } from "./context";

/** この行数からは、時間がかかることを先に伝えて、続けるかを聞く（100万行×20列で1秒近くかかる） */
export const FIT_WARN_ROWS = 1_000_000;

export function fitColumnActions(
  ctx: ActionContext,
  { askConfirm, setBusy }: { askConfirm: (request: Omit<ConfirmRequest, "onConfirm" | "onCancel">) => Promise<boolean>; setBusy: Setter<Busy | null> },
) {
  const { engine, grid, switching, busy, activeTable, dataRange, apply, fail, setError, setNotice } = ctx;

  /**
   * 列の幅を、列名とすべての行の値が入る幅にする（上限 AUTO_FIT_MAX_WIDTH）。
   * 広そうな値は Worker が1列ずつ選び、正しい幅は表（Canvas）が測る。1列ずつ頼むので、そのあいだもスクロールの行が届く
   */
  const fitColumns = async (columnIds: string[]) => {
    if (!engine || !activeTable || busy !== null || columnIds.length === 0) return;
    if (switching.current) {
      setError(switchingMessage());
      return;
    }
    const table = activeTable;
    const rows = table.filter?.totalRows ?? table.rowCount;
    const large = rows >= FIT_WARN_ROWS;
    if (large && !(await askConfirm({ title: msg.app.fitWarnTitle, message: msg.app.fitWarn(nf.format(rows), columnIds.length), confirmLabel: msg.app.fitRun }))) {
      grid.current?.focus();
      return;
    }
    try {
      const widths: ColumnWidth[] = [];
      for (const [i, columnId] of columnIds.entries()) {
        if (large) setBusy({ label: msg.app.fitting, loaded: i, total: columnIds.length });
        const meta = table.columns.find((c) => c.id === columnId);
        const { texts } = await engine.request({ type: "widestTexts", tableId: table.id, columnId });
        if (meta && grid.current) widths.push({ columnId, width: grid.current.fitWidth(meta, texts) });
      }
      apply((await engine.request({ type: "setColumnWidths", tableId: table.id, widths })).workbook);
      setNotice(msg.app.fitted(widths.length));
    } catch (e) {
      fail(e);
    } finally {
      if (large) setBusy(null);
      grid.current?.focus();
    }
  };

  /** 丸ごと選んでいる列（なければ、すべての列）の幅を合わせる */
  const fitSelectedColumns = () => {
    if (!activeTable) return;
    const whole = dataRange !== null && dataRange.colEnd > dataRange.colStart && dataRange.rowStart === 0 && dataRange.rowEnd >= activeTable.rowCount;
    const targets = whole ? activeTable.columns.slice(dataRange.colStart, dataRange.colEnd) : activeTable.columns;
    void fitColumns(targets.map((c) => c.id));
  };

  return { fitColumns, fitSelectedColumns };
}
