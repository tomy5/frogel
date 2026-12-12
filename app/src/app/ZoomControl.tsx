// 右下の表示倍率と、倍率を1段動かす計算

import { ZOOM_MAX, ZOOM_MIN, clampZoom } from "../grid/gridTypes";
import { msg } from "../shared/i18n";
import { MinusIcon, PlusIcon } from "./icons";
import { withShortcut } from "./shortcuts";

/** 表示倍率を10%の区切りに合わせて1段動かす（112% から拡大なら 120%） */
export function stepZoom(zoom: number, dir: 1 | -1): number {
  const percent = Math.round(zoom * 100);
  const tens = dir > 0 ? Math.floor(percent / 10) + 1 : Math.ceil(percent / 10) - 1;
  return clampZoom(tens / 10);
}

/** 右下の表示倍率。「−」「＋」で10%ずつ、つまみで自由に変える。倍率を押すと100%に戻す */
export function ZoomControl({ zoom, onChange }: { zoom: number; onChange: (zoom: number) => void }) {
  const percent = Math.round(zoom * 100);
  const step = (dir: 1 | -1) => onChange(stepZoom(zoom, dir));
  return (
    <div className="zoom-control" role="group" aria-label={msg.app.zoom}>
      <button type="button" className="btn" aria-label={msg.commands.zoomOut} title={withShortcut(msg.commands.zoomOut, "zoomOut")} disabled={zoom <= ZOOM_MIN} onClick={() => step(-1)}>
        <MinusIcon size={14} />
      </button>
      <input
        type="range"
        aria-label={msg.app.zoom}
        aria-valuetext={`${percent}%`}
        min={ZOOM_MIN * 100}
        max={ZOOM_MAX * 100}
        step={10}
        value={percent}
        onChange={(e) => onChange(Number(e.target.value) / 100)}
      />
      <button type="button" className="btn" aria-label={msg.commands.zoomIn} title={withShortcut(msg.commands.zoomIn, "zoomIn")} disabled={zoom >= ZOOM_MAX} onClick={() => step(1)}>
        <PlusIcon size={14} />
      </button>
      <button type="button" className="btn zoom-value" title={withShortcut(msg.app.zoomResetShort, "zoomReset")} data-testid="zoom-value" onClick={() => onChange(1)}>
        {percent}%
      </button>
    </div>
  );
}
