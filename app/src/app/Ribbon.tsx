// リボンの枠（タブ・隠す・重ねて出す）と、ボタンのまとまり。ボタンの中身は App.tsx が渡す

import { useEffect, useRef, useState, type ReactNode } from "react";
import { msg } from "../shared/i18n";
import { ChevronDownIcon, ChevronUpIcon } from "./icons";
import { SHORTCUTS, formatShortcut } from "./shortcuts";

export type RibbonTab = "file" | "home" | "actions" | "view" | "help";

/** クイックアクセスツールバーに入れられる操作（リボンのボタンの id。ダウンロードとテーマのスイッチは作りが違うので入れない） */
export const RIBBON_ITEM_IDS = new Set([
  "newBook", "open", "save", "saveAs", "undo", "redo", "paste", "cut", "copy", "find",
  "deleteRows", "removeDuplicates", "deleteColumns", "sortMulti", "columnSettings", "addRowsAbove", "addRows",
  "addColumnsLeft", "addColumns", "zoomIn", "zoomOut", "zoomReset", "hideRepeats", "hideRepeatsAll", "thousands", "percent", "fitColumns", "freezeColumns", "transpose",
  "textPanel", "rowStripes", "columnStripes", "about", "version", "formulaGuide", "shortcutList", "commandPalette", "github",
]);

const RIBBON_TAB_IDS: readonly RibbonTab[] = ["file", "home", "actions", "view", "help"];

/** リボンのタブ（名前は今の言語で） */
const ribbonTabs = () => RIBBON_TAB_IDS.map((id) => ({ id, label: msg.ribbon.tabs[id] }));

/** リボンのまとまり。ボタンを横に並べ、下にまとまりの名前を出す */
export function RibbonGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="ribbon-group" role="group" aria-label={label}>
      <div className="ribbon-buttons">{children}</div>
      <div className="ribbon-group-label" aria-hidden="true">
        {label}
      </div>
    </div>
  );
}

/**
 * リボン。上にタブ（ファイル／ホーム／操作／表示／ヘルプ）を並べ、選んだタブのボタンだけを下に出す。
 * タブは ←→ で移り、Home・End で端へ（選ぶとすぐ切り替わる）。
 * 隠しているとき（collapsed）はタブの行だけを出し、タブを押すとそのタブのボタンを表の上に重ねて一時的に出す
 * （ボタンを押す・外を押す・Esc で、また隠れる。表は動かない）。右端の ∧∨ のボタンで、隠す・戻すを切り替える
 */
export function Ribbon({
  tab,
  onTab,
  collapsed,
  onToggleCollapsed,
  onContextMenu,
  children,
}: {
  tab: RibbonTab;
  onTab: (tab: RibbonTab) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onContextMenu: (e: React.MouseEvent<HTMLElement>) => void;
  children: ReactNode;
}) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const area = useRef<HTMLDivElement>(null);
  const tabRow = useRef<HTMLDivElement>(null);
  /** 隠しているときに、重ねて出しているか */
  const [peek, setPeek] = useState(false);
  const shown = !collapsed || peek;
  useEffect(() => {
    if (!collapsed) setPeek(false);
  }, [collapsed]);
  // 重ねて出しているあいだ：外を押すか Esc で隠す
  useEffect(() => {
    if (!peek) return;
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (area.current?.contains(t) || tabRow.current?.contains(t)) return;
      // 右クリックのメニュー（クイックアクセスツールバーに追加など）の中は除く
      if ((t as HTMLElement).closest?.("[role=menu]")) return;
      setPeek(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setPeek(false);
      tabs.current[RIBBON_TAB_IDS.findIndex((t) => t === tab)]?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [peek, tab]);
  const choose = (next: RibbonTab) => {
    if (collapsed) setPeek(next === tab ? !peek : true);
    onTab(next);
  };
  const move = (index: number) => {
    const next = (index + RIBBON_TAB_IDS.length) % RIBBON_TAB_IDS.length;
    onTab(RIBBON_TAB_IDS[next]!);
    tabs.current[next]?.focus();
  };
  const current = RIBBON_TAB_IDS.findIndex((t) => t === tab);
  const toggleLabel = collapsed ? msg.commands.ribbonShow : msg.commands.ribbonHide;
  return (
    <>
      <div className="ribbon-tabs" ref={tabRow}>
        <div className="ribbon-tab-list" role="tablist" aria-label={msg.app.ribbonTabs}>
          {ribbonTabs().map((t, i) => (
            <button
              key={t.id}
              ref={(el) => {
                tabs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`ribbon-tab-${t.id}`}
              aria-selected={t.id === tab}
              aria-controls="ribbon-panel"
              tabIndex={t.id === tab ? 0 : -1}
              className={`ribbon-tab${t.id === tab && shown ? " active" : ""}`}
              onClick={() => choose(t.id)}
              onKeyDown={(e) => {
                const to = { ArrowRight: current + 1, ArrowLeft: current - 1, Home: 0, End: RIBBON_TAB_IDS.length - 1 }[e.key];
                if (to === undefined) return;
                e.preventDefault();
                move(to);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <button
          type="button"
          className="ribbon-collapse"
          aria-label={toggleLabel}
          aria-expanded={!collapsed}
          title={`${toggleLabel}（${formatShortcut(SHORTCUTS.toggleRibbon)}）`}
          onClick={onToggleCollapsed}
        >
          {collapsed ? <ChevronDownIcon size={16} /> : <ChevronUpIcon size={16} />}
        </button>
      </div>
      <div className={`ribbon-area${collapsed ? " collapsed" : ""}`} ref={area}>
        <div
          id="ribbon-panel"
          className={`ribbon${collapsed ? " overlay" : ""}`}
          role="tabpanel"
          aria-labelledby={`ribbon-tab-${tab}`}
          hidden={!shown}
          onContextMenu={onContextMenu}
          onClick={(e) => {
            // 重ねて出しているときは、ボタンを押したら隠す（メニューを開くボタンは除く）
            const button = (e.target as HTMLElement).closest("button");
            if (collapsed && button && !button.hasAttribute("aria-haspopup")) setPeek(false);
          }}
        >
          <div className="ribbon-toolbar" role="toolbar" aria-label={msg.app.menu}>
            {children}
          </div>
        </div>
      </div>
    </>
  );
}
