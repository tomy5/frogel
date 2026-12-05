import {
  ENGINE_PROTOCOL_VERSION,
  MAX_ROWS_PER_REQUEST,
  type EngineMessage,
  type EngineRequest,
  type EngineResult,
  type TableInfo,
} from "../shared/protocol";
import { CsvLoadError, loadCsv, tableNameFromFile } from "./io/csvLoader";
import { columnInfos, readRows, type Table } from "./store/table";

export type Emit = (message: EngineMessage) => void;

function tableInfo(table: Table): TableInfo {
  return { id: table.id, name: table.name, rowCount: table.rowCount, columns: columnInfos(table) };
}

/**
 * 計算エンジン本体。Worker に届いたリクエストを処理する。
 * postMessage から切り離しておき、単体テストで直接呼べるようにする。
 */
export function createEngine() {
  const tables = new Map<string, Table>();
  let nextTableId = 1;

  async function run(request: EngineRequest, emit: Emit): Promise<EngineResult> {
    switch (request.type) {
      case "ping":
        return { protocolVersion: ENGINE_PROTOCOL_VERSION };
      case "loadCsv": {
        const table = await loadCsv(request.file, {
          id: `t${nextTableId++}`,
          name: tableNameFromFile(request.fileName),
          onProgress: (loaded, total) => emit({ id: request.id, kind: "progress", loaded, total }),
        });
        tables.set(table.id, table);
        return tableInfo(table);
      }
      case "getRows": {
        const table = tables.get(request.tableId);
        if (!table) throw new CsvLoadError("テーブルが見つかりません");
        const count = Math.min(request.count, MAX_ROWS_PER_REQUEST);
        return { start: request.start, columns: readRows(table, request.start, count) };
      }
      default: {
        const unknownType: string = (request as { type: string }).type;
        throw new CsvLoadError(`不明な操作です：${unknownType}`);
      }
    }
  }

  return {
    async handle(request: EngineRequest, emit: Emit): Promise<EngineMessage> {
      try {
        return { id: request.id, kind: "result", result: await run(request, emit) };
      } catch (error) {
        const message =
          error instanceof CsvLoadError
            ? error.message
            : `予期しないエラーが起きました：${error instanceof Error ? error.message : String(error)}`;
        return { id: request.id, kind: "error", error: message };
      }
    },
  };
}
