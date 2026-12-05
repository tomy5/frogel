// 画面側と Worker のあいだでやり取りするメッセージの型。
// 両側から import されるので、DOM にも Worker 固有の API にも依存しない。

export const ENGINE_PROTOCOL_VERSION = 2;

export type ColumnType = "number" | "text";

export type ColumnInfo = { id: string; name: string; type: ColumnType };

export type TableInfo = {
  id: string;
  name: string;
  rowCount: number;
  columns: ColumnInfo[];
};

/** 一度に取得できる行数の上限 */
export const MAX_ROWS_PER_REQUEST = 10_000;

export type EngineRequestBody =
  | { type: "ping" }
  | { type: "loadCsv"; file: Blob; fileName: string }
  | { type: "getRows"; tableId: string; start: number; count: number };

export type EngineRequest = EngineRequestBody & { id: number };

export type EngineResultMap = {
  ping: { protocolVersion: number };
  loadCsv: TableInfo;
  /** columns[列][行]。表示用の文字列で、空値は空文字 */
  getRows: { start: number; columns: string[][] };
};

export type EngineResult = EngineResultMap[keyof EngineResultMap];

export type EngineMessage =
  | { id: number; kind: "result"; result: EngineResult }
  | { id: number; kind: "error"; error: string }
  | { id: number; kind: "progress"; loaded: number; total: number };
