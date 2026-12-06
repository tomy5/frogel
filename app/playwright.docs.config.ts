import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

// 人向けの説明（../docs/）に載せる画面の写真を撮る（npm run docs:screenshots）。
// 普段の E2E とは分け、写真がぶれないよう1つずつ順に撮る。
export default defineConfig({
  ...base,
  testDir: "tests/docs",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 760 }, deviceScaleFactor: 2, colorScheme: "light" },
    },
  ],
});
