// 名前の入力欄（列の見出しの上に重ねて出すものと、左のテーブルの一覧に出すもの）

import { useEffect, useRef, useState } from "react";
import { msg } from "../shared/i18n";

type NameRect = { left: number; top: number; width: number; height: number; zoom: number };

/** 見出しの入力欄を、右端の空の列に開いているときの印（列の id の代わり） */
export const NEW_COLUMN = "\u0000new-column";

/**
 * 列の見出しの上に重ねて出す、列名の入力欄。Enter で決め、Esc でやめる。ほかを押すと（フォーカスが外れると）決める。
 * 表をスクロールしても列名の上にあるよう、描くたびに位置を取り直す。列が見えなくなったら決めて閉じる
 */
export function ColumnNameEditor({
  name,
  locate,
  onDone,
  onTab,
}: {
  name: string;
  locate: () => NameRect | null;
  onDone: (name: string | null, backToGrid: boolean) => void;
  /** Tab・Shift+Tab で隣の列へ移る。移れなかったら false（入力欄を開いたままにする） */
  onTab: (name: string, back: boolean) => Promise<boolean>;
}) {
  const [value, setValue] = useState(name);
  const [rect, setRect] = useState<NameRect | null>(() => locate());
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  /** Tab で隣へ移っているあいだ（フォーカスが外れても決めない） */
  const moving = useRef(false);
  const focused = useRef(false);
  const valueRef = useRef(value);
  valueRef.current = value;
  const finish = (result: string | null, backToGrid: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(result, backToGrid);
  };
  const locateRef = useRef(locate);
  locateRef.current = locate;
  const finishRef = useRef(finish);
  finishRef.current = finish;
  useEffect(() => {
    // メニューやパレットを閉じたあとに表へフォーカスが戻るので、そのあとで入力欄へ移す。
    // 足したばかりの列は表に届くまで位置が分からないので、出せたときに移す
    if (!rect || focused.current) return;
    focused.current = true;
    input.current?.focus();
    // カーソルは名前の右端（全部は選ばない。打った文字が名前の後ろに足される）。足したばかりの列の仮の名前も同じ
    const end = input.current?.value.length ?? 0;
    input.current?.setSelectionRange(end, end);
  }, [rect]);
  useEffect(() => {
    let frame = 0;
    // 一度も見えないまま 60 回（約1秒）続いたら、出せないので決めて閉じる。見えていた列が見えなくなったら、すぐ決めて閉じる
    let seen = false;
    let misses = 0;
    const follow = () => {
      const next = locateRef.current();
      if (!next) {
        if (seen || ++misses > 60) {
          finishRef.current(valueRef.current, false);
          return;
        }
        frame = requestAnimationFrame(follow);
        return;
      }
      seen = true;
      setRect((prev) =>
        prev && prev.left === next.left && prev.top === next.top && prev.width === next.width && prev.zoom === next.zoom ? prev : next,
      );
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, []);
  if (!rect) return null;
  return (
    <input
      ref={input}
      className="column-name-input"
      aria-label={msg.app.renameColumn}
      value={value}
      style={{
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        fontSize: 13 * rect.zoom,
        paddingInline: 9 * rect.zoom,
        // 列の型によらず、いつも左揃え（見出しの列名も左揃えで描いている。数値の列で右揃えだと打ちにくかった）
        textAlign: "left",
      }}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => {
        if (!moving.current) finish(value, false);
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Tab") {
          e.preventDefault();
          if (moving.current || done.current) return;
          moving.current = true;
          void onTab(value, e.shiftKey).then((moved) => {
            if (moved) done.current = true;
            else input.current?.focus();
            moving.current = false;
          });
        } else if (e.key === "Enter") {
          e.preventDefault();
          finish(value, true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finish(null, true);
        }
      }}
    />
  );
}

export function TableNameEditor({ name, active, onDone }: { name: string; active: boolean; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(name);
  const done = useRef(false);
  const finish = (result: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(result === null || result.trim() === "" || result === name ? null : result);
  };
  return (
    <input
      className={`table-item-input${active ? " active" : ""}`}
      aria-label={msg.app.renameTable}
      value={value}
      autoFocus
      onFocus={(e) => {
        // カーソルは名前の右端（列名の入力欄と同じ。全部は選ばない）
        const end = e.currentTarget.value.length;
        e.currentTarget.setSelectionRange(end, end);
      }}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(value)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") finish(value);
        if (e.key === "Escape") finish(null);
      }}
    />
  );
}
