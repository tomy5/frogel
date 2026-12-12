// 下の欄：表の大きさ・絞り込み・読み取り専用・選んだ範囲・エラーと知らせ・エンジンの状態・表示倍率

import { msg } from "../shared/i18n";
import type { CellRange, TableInfo } from "../shared/protocol";
import { nf } from "./appText";
import { CloseIcon, FilterIcon, LockIcon } from "./icons";
import { ZoomControl } from "./ZoomControl";

/** 計算エンジン（Worker）の状態 */
export type EngineStatus = { kind: "connecting" } | { kind: "ready" } | { kind: "failed"; message: string };

export function StatusBar({
  status,
  activeTable,
  range,
  error,
  notice,
  loadSeconds,
  zoom,
  onClearFilter,
  onReapplyFilter,
  onUnlock,
  onCloseError,
  onZoom,
}: {
  status: EngineStatus;
  activeTable: TableInfo | null;
  /** 選んでいる範囲 */
  range: CellRange | null;
  error: string | null;
  notice: string | null;
  /** ファイルを読み込んで、見えている範囲が描けるまでの秒数 */
  loadSeconds: number | null;
  zoom: number;
  onClearFilter: () => void;
  onReapplyFilter: () => void;
  onUnlock: (table: TableInfo) => void;
  onCloseError: () => void;
  onZoom: (zoom: number) => void;
}) {
  const selectedCells = range ? (range.rowEnd - range.rowStart) * (range.colEnd - range.colStart) : 0;
  return (
    <footer className="statusbar">
      {activeTable &&
        (activeTable.filter ? (
          <span className="statusbar-filter" data-testid="table-size">
            <FilterIcon size={13} />
            {msg.app.filteredSize(nf.format(activeTable.rowCount), nf.format(activeTable.filter.totalRows), nf.format(activeTable.columns.length))}
            <button type="button" className="statusbar-link" data-testid="filter-clear-all" onClick={onClearFilter}>
              {msg.app.showAll}
            </button>
          </span>
        ) : (
          <span data-testid="table-size">
            {msg.app.tableSize(nf.format(activeTable.rowCount), nf.format(activeTable.columns.length))}
          </span>
        ))}
      {activeTable?.readOnly && (
        <span className="statusbar-readonly" data-testid="read-only">
          <LockIcon size={13} />
          {msg.app.readOnly}
          <button type="button" className="statusbar-link" onClick={() => onUnlock(activeTable)}>
            {msg.app.unlock}
          </button>
        </span>
      )}
      {activeTable?.filter && (activeTable.filter.stale > 0 || activeTable.filter.outdated) && (
        <span className="statusbar-filter-stale" data-testid="filter-stale">
          {activeTable.filter.stale > 0
            ? msg.app.staleRows(nf.format(activeTable.filter.stale))
            : msg.app.conditionChanged}
          <button type="button" className="statusbar-link" data-testid="filter-reapply" onClick={onReapplyFilter}>
            {msg.app.refilter}
          </button>
        </span>
      )}
      {activeTable && selectedCells > 1 && range && (
        <span data-testid="selection-size">
          {msg.app.selectionSize(nf.format(range.rowEnd - range.rowStart), nf.format(range.colEnd - range.colStart))}
        </span>
      )}
      {/* エラーは知らせと同じ並びに出す（表の上に帯を出すと、表が下へずれるため）。閉じるまで残す */}
      {error && (
        <span className="statusbar-error" role="alert" data-testid="error">
          <span className="statusbar-error-text" title={error}>
            {error}
          </span>
          <button type="button" className="statusbar-error-close" aria-label={msg.app.closeError} title={msg.app.closeError} onClick={onCloseError}>
            <CloseIcon size={12} />
          </button>
        </span>
      )}
      {notice && (
        <span className="notice" role="status" data-testid="notice" title={notice}>
          {notice}
        </span>
      )}
      {loadSeconds !== null && (
        <span data-testid="load-time" data-seconds={loadSeconds.toFixed(3)}>
          {msg.app.loadTime(loadSeconds.toFixed(1))}
        </span>
      )}
      <span className="spacer" />
      {/* ふだん（準備完了）は何も出さない。起動中とエラーのときだけ出す */}
      <span role="status" data-engine-status={status.kind} className={status.kind === "failed" ? "engine-error" : undefined}>
        {status.kind === "connecting" ? msg.app.engineStarting : status.kind === "failed" ? msg.app.engineError(status.message) : ""}
      </span>
      {/* Excel と同じく右下に置く */}
      <ZoomControl zoom={zoom} onChange={onZoom} />
    </footer>
  );
}
