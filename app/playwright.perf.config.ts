import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

// 性能計測用（npm run bench:browser）。100万行の CSV を使うので、普段の E2E とは分ける。
// 計測がぶれないよう、1つずつ順に動かす。
export default defineConfig({
  ...base,
  testDir: "tests/perf",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 300_000,
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, locale: "ja-JP" } }],
});
