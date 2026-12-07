// グリッドの見た目。フォントはシステム標準（読み込みが要らず、起動が速いため）。
// セルの値と行番号は等幅（桁がそろい、値を見比べやすい）。列の見出しは画面のほかの部分と同じフォント。
// 入力欄（src/app/app.css の .cell-editor）も MONO_FAMILY と同じにする。

export const FONT_FAMILY = 'system-ui, -apple-system, "Hiragino Sans", "Yu Gothic UI", Meiryo, sans-serif';

/** 等幅。英数字は各OSの等幅フォント、日本語は Windows では等幅の BIZ UDゴシック、Mac ではヒラギノ角ゴ */
export const MONO_FAMILY =
  'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "BIZ UDGothic", "Hiragino Sans", "Yu Gothic UI", Meiryo, monospace';

export const theme = {
  /** セルの値と行番号 */
  font: `13px ${MONO_FAMILY}`,
  headerFont: `600 13px ${FONT_FAMILY}`,
  /** 見出しの一番上の列番号（1, 2, 3…）。行番号と同じ等幅・同じ大きさ */
  columnNumberFont: `13px ${MONO_FAMILY}`,
  chipFont: `12px ${MONO_FAMILY}`,
  rowHeight: 28,
  /** 見出しの高さ。上から列番号の帯（columnNumberHeight）と、型のアイコン＋列名の段（Power Query と同じ形） */
  headerHeight: 48,
  columnNumberHeight: 20,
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
    /** 並べ替えのボタンにマウスを乗せたときの背景と、並べ替えた向きでない方の三角 */
    sortButtonHover: "#E1E6EC",
    sortInactive: "#C4CBD3",
    /** 見出しの「同じ値を隠す」をオンにしている列のボタンの背景 */
    toggleOnBackground: "#DBEAFE",
    /** 行・列の縞模様（半透明なので、行と列の縞が重なったところは少し濃くなる。選んだ範囲や検索の色より目立たない） */
    stripe: "rgba(31, 35, 40, 0.055)",
    /** 検索で見つけたセル（今の1件はもっと濃く） */
    findMatch: "#FEF3C7",
    findCurrent: "#FCD34D",
    /** 絞り込み中の行番号（絞り込む前の番号で、飛んでいることが分かるように色を変える） */
    filteredRowNumber: "#1D4ED8",
  },
} as const;
