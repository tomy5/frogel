import { defineConfig, devices } from "@playwright/test";

// E2E は本番ビルド（vite preview）に対して行う。Worker のバンドルも含めて確認するため
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env["CI"],
  retries: process.env["CI"] ? 2 : 0,
  reporter: "list",
  use: {
    baseURL: "http://localhost:4173",
    trace: "on-first-retry",
  },
  // 画面の言葉は日本語（ブラウザの言語に合わせて決めるため。ほかの言語は ?lang= で開いて確かめる）
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], locale: "ja-JP" } }],
  webServer: {
    command: "npx vite build && npx vite preview --port 4173 --strictPort",
    url: "http://localhost:4173",
    reuseExistingServer: !process.env["CI"],
    timeout: 120_000,
  },
});
