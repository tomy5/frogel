// アプリが ?debug のときに置く window.__sheetless の型（src/app/App.tsx と合わせる）
export {};

type Cell = { row: number; col: number };

declare global {
  interface Window {
    __sheetless?: {
      grid: {
        scrollPosition: { x: number; y: number };
        canvas: HTMLCanvasElement;
        selection: { anchor: Cell; focus: Cell };
        select(selection: { anchor: Cell; focus: Cell }): void;
        cellText(row: number, col: number): string | undefined;
        isRepeatHidden(row: number, col: number): boolean;
        isRowLineMerged(row: number, col: number): boolean;
        stickyRepeat(col: number): { row: number; y: number } | null;
        sortButtonBox(col: number): { x: number; y: number; width: number; height: number } | null;
        sortButtonState(col: number): "hidden" | "idle" | "asc" | "desc";
        headerButtonBox(col: number, button: "sort" | "hide"): { x: number; y: number; width: number; height: number } | null;
        hideButtonState(col: number): "hidden" | "off" | "on";
        scrollTo(x: number, y: number): void;
        focus(): void;
      } | null;
      lastFrame?: { missingCells: number; drawMs: number };
      frames?: number;
    };
  }
}
