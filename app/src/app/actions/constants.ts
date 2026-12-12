// 名前付きの定数

import type { ConstantOps } from "../ConstantPanel";
import { message } from "../appText";
import type { ActionContext, Setter } from "./context";

/** 右に出すパネル（一度に1つ）：列の設定か、選んだセルの全文か、定数の設定 */
export type SidePanel = "column" | "text" | "constant" | null;

export function constantActions(
  ctx: ActionContext,
  { setSidePanel, setConstantId, setConstantFocus }: { setSidePanel: Setter<SidePanel>; setConstantId: Setter<string | null>; setConstantFocus: Setter<number> },
) {
  const { engine, grid, apply, fail, setConfirm, setError } = ctx;

  /** 定数を足して、その定数の設定を開く（名前の欄にフォーカスする） */
  const addConstant = async () => {
    if (!engine) return;
    try {
      const r = await engine.request({ type: "addConstant" });
      apply(r.workbook);
      setConstantId(r.constantId);
      setSidePanel("constant");
      setConstantFocus((n) => n + 1);
    } catch (e) {
      fail(e);
    }
  };

  /** 一覧で押した定数の設定を開く */
  const openConstant = (id: string) => {
    // 一覧から開いたときは名前の欄に移らない（パネルを作り直すと、前に足したときの頼みが残っていて欄に移るため 0 に戻す）
    setConstantFocus(0);
    setConstantId(id);
    setSidePanel("constant");
  };

  /** 定数の設定のパネルが使う操作 */
  const constantOps: ConstantOps | null = engine
    ? {
        update: async (id, changes) => {
          try {
            const r = await engine.request({ type: "updateConstant", constantId: id, changes });
            if (!r.ok) return r.message;
            apply(r.workbook);
            return null;
          } catch (e) {
            return message(e);
          }
        },
        remove: async (id) => {
          try {
            const r = await engine.request({ type: "deleteConstant", constantId: id });
            if (!r.ok) {
              setError(r.message);
              return;
            }
            apply(r.workbook);
            setSidePanel((s) => (s === "constant" ? null : s));
            grid.current?.focus();
          } catch (e) {
            fail(e);
          }
        },
        confirm: setConfirm,
      }
    : null;

  return { addConstant, openConstant, constantOps };
}
