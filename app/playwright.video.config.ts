import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

// 紹介ページに載せる紹介動画を撮る（npm run docs:video）。日本語の画面と英語の画面で1本ずつ。
// 録画は Playwright の動画（webm）で撮り、scripts/video.ts が mp4 にする。100万行の CSV を使うので、開発者の Mac で撮る
const VIEWPORT = { width: 1280, height: 720 };
const video = { mode: "on" as const, size: VIEWPORT };

export default defineConfig({
  ...base,
  testDir: "tests/video",
  outputDir: "test-results/video",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 420_000,
  projects: [
    { name: "ja", use: { ...devices["Desktop Chrome"], viewport: VIEWPORT, deviceScaleFactor: 1, colorScheme: "light", locale: "ja-JP", video } },
    { name: "en", use: { ...devices["Desktop Chrome"], viewport: VIEWPORT, deviceScaleFactor: 1, colorScheme: "light", locale: "en-US", video } },
  ],
});
