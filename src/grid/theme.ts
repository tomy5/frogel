// グリッドの見た目。フォントはシステム標準（読み込みが要らず、起動が速いため）。

export const FONT_FAMILY = 'system-ui, -apple-system, "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif';

export const theme = {
  font: `13px ${FONT_FAMILY}`,
  headerFont: `600 13px ${FONT_FAMILY}`,
  typeFont: `11px ${FONT_FAMILY}`,
  rowHeight: 28,
  headerHeight: 44,
  cellPaddingX: 10,
  scrollbarSize: 12,
  minThumb: 24,
  numberColumnWidth: 120,
  textColumnWidth: 160,
  colors: {
    background: "#FFFFFF",
    text: "#1F2328",
    muted: "#57606A",
    line: "#E5E7EB",
    headerBackground: "#F6F8FA",
    headerLine: "#D0D7DE",
    placeholder: "#EEF1F4",
    scrollTrack: "#F6F8FA",
    scrollThumb: "#BFC6CE",
    scrollThumbActive: "#8C959F",
  },
} as const;

export const TYPE_LABELS = {
  number: "数値",
  text: "テキスト",
} as const;
