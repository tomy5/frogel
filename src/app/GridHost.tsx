import { useEffect, useRef } from "react";
import type { TableInfo } from "../shared/protocol";
import { GridView, type FetchTableRows, type FrameInfo } from "../grid/GridView";

type Props = {
  table: TableInfo | null;
  fetchRows: FetchTableRows;
  onFrame?: (info: FrameInfo, table: TableInfo | null) => void;
  onReady?: (grid: GridView | null) => void;
};

/** Canvas グリッドを React の画面に置くための薄い入れ物。描画は GridView に任せる */
export function GridHost({ table, fetchRows, onFrame, onReady }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<GridView | null>(null);
  const tableRef = useRef(table);
  const onFrameRef = useRef(onFrame);
  const fetchRowsRef = useRef(fetchRows);
  tableRef.current = table;
  onFrameRef.current = onFrame;
  fetchRowsRef.current = fetchRows;

  useEffect(() => {
    // GridView は一度だけ作るので、いつも最新の fetchRows を呼ぶ関数を渡す
    const grid = new GridView(containerRef.current!, (tableId, start, count) =>
      fetchRowsRef.current(tableId, start, count),
    );
    gridRef.current = grid;
    const off = grid.onFrame((info) => onFrameRef.current?.(info, tableRef.current));
    grid.setTable(tableRef.current);
    onReady?.(grid);
    return () => {
      off();
      onReady?.(null);
      grid.destroy();
      gridRef.current = null;
    };
    // GridView は一度だけ作る。テーブルの切り替えは下の effect で行う
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    gridRef.current?.setTable(table);
  }, [table]);

  return <div ref={containerRef} className="grid-host" />;
}
