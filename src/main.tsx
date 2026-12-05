import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import "./app/app.css";

const root = document.getElementById("root");
if (!root) throw new Error("#root が見つかりません");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// 本番のビルドでは Service Worker を登録し、一度開いたらネットにつながっていなくても開けるようにする（PWA）。
// 開発中（npm run dev）は、取り置きで古い画面が出ないよう登録しない
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  const base = import.meta.env.BASE_URL;
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register(`${base}sw.js`, { scope: base })
      .catch((error: unknown) => console.warn("Service Worker を登録できませんでした", error));
  });
}
