// グリッドの見た目。フォントはシステム標準（読み込みが要らず、起動が速いため）。

export const FONT_FAMILY = 'system-ui, -apple-system, "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif';

export const theme = {
  font: `13px ${FONT_FAMILY}`,
  headerFont: `600 13px ${FONT_FAMILY}`,
  typeFont: `11px ${FONT_FAMILY}`,
  chipFont: `12px ${FONT_FAMILY}`,
  rowHeight: 28,
  headerHeight: 44,
  cellPaddingX: 10,
  scrollbarSize: 12,
  minThumb: 24,
  /** 列の境目から何 px 以内なら、幅を変えるつまみとして扱うか */
  resizeHandle: 4,
  checkboxSize: 14,
  chipHeight: 20,
  colors: {
    background: "#FFFFFF",
    text: "#1F2328",
    muted: "#57606A",
    line: "#E5E7EB",
    headerBackground: "#F6F8FA",
    headerSelected: "#DDE5F7",
    headerLine: "#D0D7DE",
    frozenLine: "#8C959F",
    placeholder: "#EEF1F4",
    selection: "rgba(29, 78, 216, 0.08)",
    selectionLine: "#1D4ED8",
    checkbox: "#1D4ED8",
    checkboxEmpty: "#8C959F",
    scrollTrack: "#F6F8FA",
    scrollThumb: "#BFC6CE",
    scrollThumbActive: "#8C959F",
  },
} as const;
