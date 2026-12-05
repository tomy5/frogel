// アプリが ?debug のときに置く window.__sheetless の型（src/app/App.tsx と合わせる）
export {};

declare global {
  interface Window {
    __sheetless?: {
      grid: { scrollPosition: { x: number; y: number }; canvas: HTMLCanvasElement } | null;
      lastFrame?: { missingCells: number; drawMs: number };
      frames?: number;
    };
  }
}
