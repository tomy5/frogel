// アプリが ?debug のときに置く window.__inoshika の型（src/app/App.tsx と合わせる）
export {};

type Cell = { row: number; col: number };

declare global {
  interface Window {
    __inoshika?: {
      grid: {
        scrollPosition: { x: number; y: number };
        canvas: HTMLCanvasElement;
        selection: { anchor: Cell; focus: Cell };
        select(selection: { anchor: Cell; focus: Cell }): void;
        cellText(row: number, col: number): string | undefined;
        isRepeatHidden(row: number, col: number): boolean;
        isStriped(row: number, col: number, kind: "row" | "column"): boolean;
        cellDrawnText(row: number, col: number): string | undefined;
        isRowLineMerged(row: number, col: number): boolean;
        stickyRepeat(col: number): { row: number; y: number } | null;
        sortButtonBox(col: number): { x: number; y: number; width: number; height: number } | null;
        sortButtonState(col: number): "hidden" | "idle" | "asc" | "desc";
        sortButtonPosition(col: number): number | null;
        headerButtonBox(col: number, button: "sort" | "hide" | "filter"): { x: number; y: number; width: number; height: number } | null;
        hideButtonState(col: number): "hidden" | "off" | "on";
        filterButtonState(col: number): "hidden" | "off" | "on";
        rowLabel(row: number): string;
        typeIconBox(col: number): { x: number; y: number; width: number; height: number } | null;
        typeIconName(col: number): string | null;
        cellError(row: number, col: number): string | null;
        summaryCell(col: number): { label: string; text: string; excluded: number; error?: string } | null;
        readonly summaryHintColumn: number;
        summaryScreenRect(col: number): { left: number; top: number; right: number; bottom: number } | null;
        headerScreenRect(col: number): { left: number; top: number; right: number; bottom: number } | null;
        pasteText(text: string): void;
        scrollTo(x: number, y: number): void;
        isTransposed: boolean;
        fillHandlePoint: { x: number; y: number } | null;
        cellBox(row: number, col: number): { x: number; y: number; width: number; height: number } | null;
        focus(): void;
      } | null;
      lastFrame?: { missingCells: number; drawMs: number };
      frames?: number;
    };
  }
}
