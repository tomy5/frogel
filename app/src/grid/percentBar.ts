// % の列のバーの長さ。表には表示用の文字だけが届くので、表示の文字から割合を求める（DOM を使わない）

/** % の列の表示（「12.5%」「1,250%」「-3%」）を割合（0.125）にする。読めなければ null */
export function percentRatio(text: string): number | null {
  if (!text.endsWith("%")) return null;
  const n = Number(text.slice(0, -1).replaceAll(",", ""));
  return text.length > 1 && Number.isFinite(n) ? n / 100 : null;
}
