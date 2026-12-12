// 操作（commands の id）のうち、表の状態によって止めるものと、検索の欄の中でも使えるもの

/** 行と列を入れ替えた表示のあいだ止める操作（値・列・並び・絞り込みの条件・表の設定を変えるもの） */
export const TRANSPOSED_BLOCKED = new Set([
  "undo",
  "redo",
  "cut",
  "paste",
  "insertToday",
  "insertNow",
  "fillDown",
  "decodeUrls",
  "addRows",
  "addRowsAbove",
  "deleteRows",
  "removeDuplicates",
  "addColumns",
  "addColumnsLeft",
  "deleteColumns",
  "moveColumnsLeft",
  "moveColumnsRight",
  "renameColumn",
  "hideRepeats",
  "hideRepeatsAll",
  "thousands",
  "percent",
  "sortAscending",
  "sortDescending",
  "sortMulti",
  "filter",
  "filterByCell",
  "clearFilter",
  "reapplyFilter",
  "replace",
  "columnSettings",
  "textPanel",
  "fitColumns",
  "freezeColumns",
  "rowStripes",
  "columnStripes",
  "chooseSummary",
]);

/**
 * 読み取り専用のテーブルで止める操作（値・行・列・並びを変えるもの）。見た目だけの操作（絞り込み・グループ化・縞模様・集計行）と、
 * 元に戻す・やり直す（エンジンが、読み取り専用のテーブルを変える操作だけを止める）は止めない
 */
export const READ_ONLY_BLOCKED = new Set([
  "cut",
  "paste",
  "insertToday",
  "insertNow",
  "fillDown",
  "decodeUrls",
  "addRows",
  "addRowsAbove",
  "deleteRows",
  "removeDuplicates",
  "addColumns",
  "addColumnsLeft",
  "deleteColumns",
  "moveColumnsLeft",
  "moveColumnsRight",
  "renameColumn",
  "thousands",
  "percent",
  "sortAscending",
  "sortDescending",
  "sortMulti",
  "replace",
  "columnSettings",
  "textPanel",
]);

/** 検索の欄の中でも使える操作 */
export const FIND_COMMANDS: ReadonlySet<string> = new Set(["find", "replace", "findNext", "findPrevious"]);
