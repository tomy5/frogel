// 表の操作（actions/）が使う共通の材料。
//
// actions/ の関数は、材料を受け取って操作の組を返すだけで、状態も effect も持たない（状態は App.tsx が持つ）。
// App が描き直すたびに作り直すので、操作の中の activeTable・selection などは、いつもその描画の時点の値になる。
// 待っているあいだに変わりうるもの（表・ブックの切り替え中か）は ref で受け取り、使うときに読む

import type { Dispatch, RefObject, SetStateAction } from "react";
import type { GridView } from "../../grid/GridView";
import type { Selection } from "../../grid/selection";
import type { TableInfo, WorkbookInfo } from "../../shared/protocol";
import type { EngineClient } from "../engineClient";
import type { ConfirmRequest } from "../Modal";
import { selectionInfo, type SelectionInfo } from "./selectionInfo";

export type Setter<T> = Dispatch<SetStateAction<T>>;

export type Busy = { label: string; loaded: number; total: number };

/** App が渡す材料 */
export type ActionBase = {
  engine: EngineClient | null;
  grid: RefObject<GridView | null>;
  /** ブックを切り替えている途中か（途中は、表を変える操作をしない） */
  switching: RefObject<boolean>;
  busy: Busy | null;
  tables: TableInfo[];
  activeTable: TableInfo | null;
  /** 今のテーブルの値を変えられない理由。変えられるなら null */
  lockMessage: string | null;
  selection: Selection;
  /** 操作の結果のワークブックを画面に反映する */
  apply: (next: WorkbookInfo, activate?: string) => void;
  fail: (e: unknown) => void;
  setError: Setter<string | null>;
  setNotice: Setter<string | null>;
  setConfirm: Setter<ConfirmRequest | null>;
  /** 列の設定を開け閉めする */
  setPanelOpen: (open: boolean) => void;
};

export type ActionContext = ActionBase &
  SelectionInfo & {
    /** エンジンに頼み、結果を反映して、表にフォーカスを戻す。うまくいかなければ理由を出して null */
    tableOp: <T extends { workbook: WorkbookInfo }>(request: Promise<T>) => Promise<T | null>;
    /** 値を変えられないテーブルなら、理由を出して true */
    lockedNotice: () => boolean;
    /** 選んでいる列の id */
    selectedColumnIds: () => string[];
  };

export function actionContext(base: ActionBase): ActionContext {
  const { activeTable, apply, fail, grid, lockMessage, selection, setNotice } = base;
  const info = selectionInfo(activeTable, selection);
  const { dataRange } = info;

  const tableOp = async <T extends { workbook: WorkbookInfo }>(request: Promise<T>): Promise<T | null> => {
    try {
      const r = await request;
      apply(r.workbook);
      return r;
    } catch (e) {
      fail(e);
      return null;
    } finally {
      grid.current?.focus();
    }
  };

  /** 値を変えられないテーブルなら、理由を出して true */
  const lockedNotice = (): boolean => {
    if (lockMessage) setNotice(lockMessage);
    return lockMessage !== null;
  };

  const selectedColumnIds = () =>
    activeTable && dataRange ? activeTable.columns.slice(dataRange.colStart, dataRange.colEnd).map((c) => c.id) : [];

  return { ...base, ...info, tableOp, lockedNotice, selectedColumnIds };
}
