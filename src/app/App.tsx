import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import type { TableInfo } from "../shared/protocol";
import type { FrameInfo, GridView } from "../grid/GridView";
import { EngineClient } from "./engineClient";
import { GridHost } from "./GridHost";

type EngineStatus =
  | { kind: "connecting" }
  | { kind: "ready" }
  | { kind: "failed"; message: string };

type Loading = { fileName: string; loaded: number; total: number };

/** 読み込みを始めてから、表の見えている範囲がすべて描けるまでの時間を測る */
type LoadTiming = { tableId: string; startedAt: number };

const nf = new Intl.NumberFormat("ja-JP");

function statusLabel(status: EngineStatus): string {
  switch (status.kind) {
    case "connecting":
      return "計算エンジン：起動中…";
    case "ready":
      return "計算エンジン：準備完了";
    case "failed":
      return `計算エンジン：エラー（${status.message}）`;
  }
}

function isCsvFile(file: File): boolean {
  return /\.(csv|txt)$/i.test(file.name) || file.type === "text/csv";
}

declare global {
  interface Window {
    /** ?debug を付けて開いたときだけ置く。性能の計測とテストに使う */
    __sheetless?: { grid: GridView | null; lastFrame?: FrameInfo; frames?: number };
  }
}

const debug = new URLSearchParams(location.search).has("debug");

export function App() {
  const [engine, setEngine] = useState<EngineClient | null>(null);
  const [status, setStatus] = useState<EngineStatus>({ kind: "connecting" });
  const [tables, setTables] = useState<TableInfo[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loading, setLoading] = useState<Loading | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadSeconds, setLoadSeconds] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const timing = useRef<LoadTiming | null>(null);

  useEffect(() => {
    const client = new EngineClient();
    let active = true;
    setEngine(client);
    client
      .request({ type: "ping" })
      .then(() => active && setStatus({ kind: "ready" }))
      .catch((e: unknown) => {
        if (active) setStatus({ kind: "failed", message: e instanceof Error ? e.message : "不明なエラー" });
      });
    return () => {
      active = false;
      client.terminate();
    };
  }, []);

  const activeTable = tables.find((t) => t.id === activeId) ?? null;

  const fetchRows = useMemo(
    () => async (tableId: string, start: number, count: number) => {
      // 失敗させると、グリッドは次の描画でもう一度取りに来る
      if (!engine) throw new Error("計算エンジンがまだ起動していません");
      const result = await engine.request({ type: "getRows", tableId, start, count });
      return result.columns;
    },
    [engine],
  );

  const loadFile = useCallback(
    async (file: File) => {
      if (!engine || loading) return;
      setError(null);
      if (!isCsvFile(file)) {
        setError(`「${file.name}」は読み込めません。CSVファイル（.csv）を選んでください`);
        return;
      }
      const startedAt = performance.now();
      setLoading({ fileName: file.name, loaded: 0, total: file.size });
      try {
        const info = await engine.request({ type: "loadCsv", file, fileName: file.name }, (loaded, total) =>
          setLoading({ fileName: file.name, loaded, total }),
        );
        timing.current = { tableId: info.id, startedAt };
        setLoadSeconds(null);
        setTables((prev) => [...prev, info]);
        setActiveId(info.id);
      } catch (e) {
        setError(`「${file.name}」を読み込めませんでした。${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setLoading(null);
      }
    },
    [engine, loading],
  );

  const onFrame = useCallback((info: FrameInfo, table: TableInfo | null) => {
    if (debug && window.__sheetless) {
      window.__sheetless.lastFrame = info;
      window.__sheetless.frames = (window.__sheetless.frames ?? 0) + 1;
    }
    const t = timing.current;
    if (!t || !table || table.id !== t.tableId || info.missingCells > 0) return;
    timing.current = null;
    setLoadSeconds((performance.now() - t.startedAt) / 1000);
  }, []);

  const onReady = useCallback((grid: GridView | null) => {
    if (debug) window.__sheetless = { grid };
  }, []);

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void loadFile(file);
  };

  const progress = loading && loading.total > 0 ? Math.floor((loading.loaded / loading.total) * 100) : 0;

  return (
    <div className="app">
      <header className="topbar">
        <h1 className="app-title">Sheetless</h1>
      </header>
      <div className="workspace">
        <aside className="sidebar" aria-label="テーブルの一覧">
          <button
            type="button"
            className="btn primary"
            disabled={!engine || status.kind !== "ready" || loading !== null}
            onClick={() => fileInput.current?.click()}
          >
            CSVを読み込む
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".csv,.txt,text/csv"
            hidden
            data-testid="csv-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void loadFile(file);
            }}
          />
          <nav className="table-list" aria-label="テーブル">
            <div className="section-label">テーブル</div>
            {tables.length === 0 ? (
              <p className="sidebar-empty">まだありません</p>
            ) : (
              tables.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`table-item${t.id === activeId ? " active" : ""}`}
                  aria-current={t.id === activeId ? "page" : undefined}
                  onClick={() => setActiveId(t.id)}
                >
                  <span className="table-name">{t.name}</span>
                  <span className="table-rows">{nf.format(t.rowCount)}行</span>
                </button>
              ))
            )}
          </nav>
        </aside>
        <main
          className={`main${dragging ? " dragging" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <div className="table-toolbar">
            <h2 className="table-title">{activeTable?.name ?? "表"}</h2>
          </div>
          {error && (
            <div className="error-banner" role="alert">
              <span>{error}</span>
              <button type="button" className="btn" onClick={() => setError(null)}>
                閉じる
              </button>
            </div>
          )}
          <div className="grid-area">
            <GridHost table={activeTable} fetchRows={fetchRows} onFrame={onFrame} onReady={onReady} />
            {!activeTable && !loading && (
              <p className="empty-message">
                CSVファイルをここにドロップするか、「CSVを読み込む」を押してください
              </p>
            )}
            {loading && (
              <div className="loading" role="status" aria-label="読み込みの状況">
                <div>
                  「{loading.fileName}」を読み込んでいます… {progress}%
                </div>
                <progress max={100} value={progress} aria-label="読み込みの進み具合" />
              </div>
            )}
          </div>
        </main>
      </div>
      <footer className="statusbar">
        {activeTable && (
          <span data-testid="table-size">
            {nf.format(activeTable.rowCount)}行 × {nf.format(activeTable.columns.length)}列
          </span>
        )}
        {loadSeconds !== null && (
          <span data-testid="load-time" data-seconds={loadSeconds.toFixed(3)}>
            読み込み：{loadSeconds.toFixed(1)}秒
          </span>
        )}
        <span className="spacer" />
        <span role="status" data-engine-status={status.kind}>
          {statusLabel(status)}
        </span>
      </footer>
    </div>
  );
}
