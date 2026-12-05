import {
  ENGINE_PROTOCOL_VERSION,
  MAX_ROWS_PER_REQUEST,
  type EditResult,
  type EngineEvent,
  type EngineMessage,
  type EngineRequest,
  type EngineResult,
} from "../shared/protocol";
import { CsvLoadError, importCsv, previewCsv, tableNameFromFile } from "./io/csvLoader";
import { saveWorkbook } from "./persist/save";
import { RestoreError, restoreInto, type KeyValueStore } from "./persist/snapshot";
import type { Table } from "./store/table";
import { defaultContext } from "./types/values";
import { EditError, Workbook } from "./workbook";

export type Emit = (message: EngineMessage) => void;

export type EngineOptions = {
  /** 保存先を開く。ないとき（または開けないとき）は保存しない */
  openStore?: () => Promise<KeyValueStore>;
  /** リクエストと関係なく画面へ知らせる */
  onEvent?: (event: EngineEvent) => void;
};

type PendingImport = { file: Blob; name: string; table: Table | null };

/**
 * 計算エンジン本体。Worker に届いたリクエストを処理する。
 * postMessage から切り離しておき、単体テストで直接呼べるようにする。
 */
export function createEngine(options: EngineOptions = {}) {
  const wb = new Workbook(defaultContext);
  const imports = new Map<string, PendingImport>();
  let nextImportId = 1;
  /** 保存先。開けなかったとき・保存を止めたときは null */
  let store: KeyValueStore | null = null;
  /** 保存していない変更がある */
  let unsaved = false;
  /** 保存できない理由（store が null のとき） */
  let unavailableReason = "このブラウザでは保存できません";
  let opened = false;
  const notify = (event: EngineEvent) => options.onEvent?.(event);

  function pendingImport(id: string): PendingImport {
    const p = imports.get(id);
    if (!p) throw new EditError("読み込みの準備がなくなりました。もう一度ファイルを選んでください");
    return p;
  }

  /** 型に合わない入力などを、エラーではなく結果として返す操作 */
  function tryEdit(edit: () => void): EditResult {
    try {
      edit();
      return { ok: true, workbook: wb.info() };
    } catch (e) {
      if (!(e instanceof EditError)) throw e;
      return e.notInChoices ? { ok: false, message: e.message, notInChoices: true } : { ok: false, message: e.message };
    }
  }

  /**
   * 起動したら、いつも空の表を出す。一度も使っていない空のテーブルがあればそれを、なければ新しく作る
   * （元に戻す記録には残さない）
   */
  function opened_(result: { restoredMs: number | null; warning: string | null }): EngineResult {
    const activeTableId = wb.untouchedBlankId() ?? wb.createTable(false);
    // 起動したときに出す空の表は、変更として数えない。ここから先の変更で「未保存」にする
    wb.onChange = () => {
      if (unsaved) return;
      unsaved = true;
      if (store) notify({ type: "saveStatus", status: "unsaved" });
    };
    if (store) notify({ type: "saveStatus", status: "saved" });
    return { workbook: wb.info(), activeTableId, ...result };
  }

  /** 「保存」を押したとき。前の保存から変わったところだけを書く */
  async function save(): Promise<EngineResult> {
    if (!store) return { ok: false, message: unavailableReason };
    notify({ type: "saveStatus", status: "saving" });
    const result = await saveWorkbook(wb, store);
    if (result.ok) {
      unsaved = false;
      notify({ type: "saveStatus", status: "saved" });
    } else {
      notify({ type: "saveStatus", status: "error", message: result.message });
    }
    return result;
  }

  async function open(): Promise<EngineResult> {
    if (opened) return { workbook: wb.info(), activeTableId: wb.untouchedBlankId(), restoredMs: null, warning: null };
    opened = true;
    if (!options.openStore) {
      notify({ type: "saveStatus", status: "unavailable" });
      return opened_({ restoredMs: null, warning: null });
    }
    let opening: KeyValueStore;
    try {
      opening = await options.openStore();
    } catch {
      const message = "このブラウザでは保存できません。閉じると内容は消えます";
      notify({ type: "saveStatus", status: "unavailable", message });
      return opened_({ restoredMs: null, warning: message });
    }
    const started = performance.now();
    let restored: boolean;
    try {
      restored = await restoreInto(wb, opening);
    } catch (e) {
      // 壊れたデータを上書きしないよう、保存もしない
      const reason = e instanceof RestoreError ? e.message : "保存されているデータを読めませんでした";
      const message = `${reason}。保存を止めています`;
      unavailableReason = `${reason}。上書きして壊さないよう、保存を止めています`;
      notify({ type: "saveStatus", status: "unavailable", message });
      return opened_({ restoredMs: null, warning: message });
    }
    const restoredMs = restored ? performance.now() - started : null;
    store = opening;
    return opened_({ restoredMs, warning: null });
  }

  async function run(request: EngineRequest, emit: Emit): Promise<EngineResult> {
    const onProgress = (loaded: number, total: number) => emit({ id: request.id, kind: "progress", loaded, total });
    switch (request.type) {
      case "ping":
        return { protocolVersion: ENGINE_PROTOCOL_VERSION };
      case "open":
        return open();

      case "previewCsv": {
        const preview = await previewCsv(request.file, defaultContext());
        const importId = `i${nextImportId++}`;
        const tableName = tableNameFromFile(request.fileName);
        imports.set(importId, { file: request.file, name: tableName, table: null });
        return { importId, tableName, ...preview };
      }
      case "importCsv": {
        const p = pendingImport(request.importId);
        const { table, failures } = await importCsv(p.file, request.columns, {
          id: wb.newTableId(),
          name: p.name,
          ctx: defaultContext(),
          onProgress,
        });
        if (failures.length > 0) {
          p.table = table;
          return { status: "failures", pendingId: request.importId, rowCount: table.rowCount, failures };
        }
        imports.delete(request.importId);
        wb.addTable(table, undefined, true);
        return { status: "done", tableId: table.id, workbook: wb.info() };
      }
      case "commitImport": {
        const p = pendingImport(request.pendingId);
        if (!p.table) throw new EditError("読み込みの準備がなくなりました。もう一度ファイルを選んでください");
        imports.delete(request.pendingId);
        wb.addTable(p.table, undefined, true);
        return { tableId: p.table.id, workbook: wb.info() };
      }
      case "discardImport": {
        // 読み込んだ表だけを捨てる（型を選び直す）か、準備ごと捨てる
        const p = imports.get(request.importId);
        if (p?.table) p.table = null;
        else imports.delete(request.importId);
        return { workbook: wb.info() };
      }

      case "getRows": {
        const table = wb.table(request.tableId);
        const count = Math.min(request.count, MAX_ROWS_PER_REQUEST);
        return { start: request.start, columns: table.readRows(request.start, count) };
      }
      case "getEditText":
        return { text: wb.getEditText(request.tableId, request.row, request.columnId) };
      case "createTable": {
        const tableId = wb.createTable();
        return { tableId, workbook: wb.info() };
      }
      case "setCell": {
        let done = { col: -1, typeNotice: null as string | null };
        const result = tryEdit(() => {
          done = wb.setCell(request.tableId, request.row, request.columnId, request.input, request.addChoice ?? false);
        });
        if (!result.ok) return result;
        const display = done.col < 0 ? "" : (wb.table(request.tableId).readRows(request.row, 1)[done.col]?.[0] ?? "");
        return { ...result, display, typeNotice: done.typeNotice };
      }
      case "pasteCells": {
        const summary = wb.pasteCells(request.tableId, request.row, request.col, request.values);
        return { ...summary, workbook: wb.info() };
      }
      case "clearCells":
        wb.clearCells(request.tableId, request.range);
        return { workbook: wb.info() };
      case "copyCells":
        return { text: wb.copyCells(request.tableId, request.range) };
      case "addRows":
        wb.addRows(request.tableId, request.at, request.count);
        return { workbook: wb.info() };
      case "deleteRows":
        wb.deleteRows(request.tableId, request.start, request.end);
        return { workbook: wb.info() };

      case "addColumns": {
        const columnIds = wb.addColumns(request.tableId, request.at, request.count);
        return { columnIds, workbook: wb.info() };
      }
      case "deleteColumns":
        return tryEdit(() => wb.deleteColumns(request.tableId, request.columnIds));
      case "updateColumn":
        return tryEdit(() => wb.updateColumn(request.tableId, request.columnId, request.changes));
      case "countChoiceUse":
        return { count: wb.countChoiceUse(request.tableId, request.columnId, request.optionId) };
      case "previewTypeChange":
        return wb.previewTypeChange(request.tableId, request.columnId, request.columnType);
      case "changeType":
        wb.changeType(request.tableId, request.columnId, request.columnType);
        return { workbook: wb.info() };
      case "setFrozen":
        wb.setFrozen(request.tableId, request.count);
        return { workbook: wb.info() };

      case "renameTable":
        return tryEdit(() => wb.renameTable(request.tableId, request.name));
      case "duplicateTable": {
        const tableId = wb.duplicateTable(request.tableId);
        return { tableId, workbook: wb.info() };
      }
      case "deleteTable":
        wb.deleteTable(request.tableId);
        return { workbook: wb.info() };
      case "save":
        return save();
      case "undo": {
        const label = wb.undo();
        return { workbook: wb.info(), label };
      }
      case "redo": {
        const label = wb.redo();
        return { workbook: wb.info(), label };
      }
      default: {
        const unknownType: string = (request as { type: string }).type;
        throw new EditError(`不明な操作です：${unknownType}`);
      }
    }
  }

  return {
    workbook: wb,
    async handle(request: EngineRequest, emit: Emit): Promise<EngineMessage> {
      try {
        return { id: request.id, kind: "result", result: await run(request, emit) };
      } catch (error) {
        const message =
          error instanceof CsvLoadError || error instanceof EditError
            ? error.message
            : `予期しないエラーが起きました：${error instanceof Error ? error.message : String(error)}`;
        return { id: request.id, kind: "error", error: message };
      }
    },
  };
}
