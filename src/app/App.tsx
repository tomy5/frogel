import { useEffect, useState } from "react";
import { EngineClient } from "./engineClient";

type EngineStatus =
  | { kind: "connecting" }
  | { kind: "ready"; protocolVersion: number }
  | { kind: "failed"; message: string };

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

export function App() {
  const [status, setStatus] = useState<EngineStatus>({ kind: "connecting" });

  useEffect(() => {
    const engine = new EngineClient();
    let active = true;
    engine
      .request({ type: "ping" })
      .then((result) => {
        if (active) setStatus({ kind: "ready", protocolVersion: result.protocolVersion });
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "不明なエラー";
        if (active) setStatus({ kind: "failed", message });
      });
    return () => {
      active = false;
      engine.terminate();
    };
  }, []);

  return (
    <div className="app">
      <header className="toolbar">
        <h1 className="app-title">Sheetless</h1>
      </header>
      <main className="grid-area" aria-label="表">
        <p className="empty-message">表がまだありません</p>
      </main>
      <footer className="statusbar" role="status" data-engine-status={status.kind}>
        {statusLabel(status)}
      </footer>
    </div>
  );
}
