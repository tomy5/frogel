// 集計行（集計を選ぶメニューと、集計の式）

import type { RefObject } from "react";
import type { PanelOps } from "../ColumnPanel";
import type { MenuItem } from "../ContextMenu";
import { msg } from "../../shared/i18n";
import type { SummaryResult } from "../../shared/protocol";
import { summaryKindsFor, summaryLabel, type SummaryKind } from "../../shared/schema";
import type { ActionContext, Setter } from "./context";

/** 集計のメニューで、選んだら出る値（どの列のものか） */
export type SummaryPreview = { columnId: string; results: Partial<Record<SummaryKind, SummaryResult>> };

export function summaryActions(
  ctx: ActionContext,
  {
    panelOps,
    headerPicked,
    summaryPreview,
    setSummaryMenu,
    setSummaryPreview,
    setSummaryFormulaRequest,
  }: {
    panelOps: PanelOps | null;
    headerPicked: RefObject<boolean>;
    summaryPreview: SummaryPreview | null;
    setSummaryMenu: Setter<{ columnId: string; x: number; y: number } | null>;
    setSummaryPreview: Setter<SummaryPreview | null>;
    setSummaryFormulaRequest: Setter<{ columnId: string; n: number } | null>;
  },
) {
  const { engine, grid, busy, activeTable, activeCol, selection, setError, setPanelOpen } = ctx;

  /** 集計行（いつも出す）の列 col のところに、集計を選ぶメニューを出す */
  const openSummaryMenu = (col = activeCol) => {
    const meta = activeTable?.columns[col];
    if (!engine || !activeTable || !meta || busy !== null) return;
    grid.current?.revealColumn(col);
    const rect = grid.current?.summaryScreenRect(col);
    setSummaryMenu({ columnId: meta.id, x: rect?.left ?? 200, y: rect?.top ?? 200 });
    setSummaryPreview(null);
    engine
      .request({ type: "summaryPreview", tableId: activeTable.id, columnId: meta.id })
      .then((r) => setSummaryPreview({ columnId: meta.id, results: r.results }))
      .catch(() => {});
  };

  const chooseSummary = (columnId: string, kind: SummaryKind | null) => {
    if (!panelOps) return;
    void panelOps.update(columnId, { summary: kind }).then((problem) => problem && setError(problem));
  };

  /** 集計行の col 列目の集計を、列の設定の「集計の式」で書く */
  const openSummaryFormulaEditor = (columnId: string) => {
    const col = activeTable?.columns.findIndex((c) => c.id === columnId) ?? -1;
    if (col < 0) return;
    setPanelOpen(true);
    if (col !== activeCol) {
      // テキストの列を選んでも、開いた列の設定を全文のパネルに入れ替えない（見出しを押したときと同じ）
      headerPicked.current = true;
      requestAnimationFrame(() => (headerPicked.current = false));
      const row = selection.anchor.row;
      grid.current?.select({ anchor: { row, col }, focus: { row, col } });
    }
    setSummaryFormulaRequest((r) => ({ columnId, n: (r?.n ?? 0) + 1 }));
  };

  /** 集計を選ぶメニューの中身 */
  const summaryMenuItems = (columnId: string): MenuItem[] => {
    const meta = activeTable?.columns.find((c) => c.id === columnId);
    if (!meta) return [];
    const kinds = summaryKindsFor(meta.type);
    const formula = meta.summaryFormula !== undefined;
    const current = !formula && meta.summary && kinds.includes(meta.summary) ? meta.summary : null;
    // 選んだら出る値。計算しているあいだは「…」、値がなければ（空の列の平均など）「—」
    const results = summaryPreview?.columnId === columnId ? summaryPreview.results : null;
    const detail = (k: SummaryKind) => (results ? results[k]?.text || "—" : "…");
    return [
      { kind: "item", label: msg.app.summaryNone, checked: current === null && !formula, onSelect: () => chooseSummary(columnId, null) },
      { kind: "separator" },
      ...kinds.map((k): MenuItem => ({ kind: "item", label: summaryLabel(k, meta.type), detail: detail(k), checked: current === k, onSelect: () => chooseSummary(columnId, k) })),
      { kind: "separator" },
      {
        kind: "item",
        label: msg.app.summaryFormula,
        ...(formula && { detail: meta.summaryFormula }),
        checked: formula,
        onSelect: () => openSummaryFormulaEditor(columnId),
      },
    ];
  };

  return { openSummaryMenu, summaryMenuItems };
}
