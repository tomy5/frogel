// 紹介動画を撮り、mp4 にする（npm run docs:video）。
// 1. playwright.video.config.ts で、日本語の画面と英語の画面の動画（webm）を撮る（tests/video/intro.spec.ts）
// 2. ffmpeg で頭の読み込みの時間を切り、H.264 の mp4（音なし・Web 向けに先頭に目次）にして ../docs/videos/intro-ja.mp4・intro-en.mp4 に置く。
//    あわせて、再生前に出す1枚（ポスター）を intro-ja.jpg・intro-en.jpg に書き出す
// ffmpeg が要る（Mac なら brew install ffmpeg）
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";

const OUT = "test-results/video";
const DOCS = "../docs/videos";

execFileSync("npx", ["playwright", "test", "-c", "playwright.video.config.ts"], { stdio: "inherit" });

for (const lang of ["ja", "en"]) {
  const { begin, end } = JSON.parse(readFileSync(`${OUT}/intro-${lang}.json`, "utf8")) as { begin: number; end: number };
  const mp4 = `${DOCS}/intro-${lang}.mp4`;
  execFileSync("ffmpeg", [
    "-y", "-loglevel", "error",
    "-ss", begin.toFixed(2), "-to", end.toFixed(2), "-i", `${OUT}/intro-${lang}.webm`,
    "-c:v", "libx264", "-preset", "slow", "-crf", "24", "-pix_fmt", "yuv420p", "-r", "25", "-an", "-movflags", "+faststart",
    mp4,
  ], { stdio: "inherit" });
  // ポスター：題名の字幕が出ているところ
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", "1.5", "-i", mp4, "-frames:v", "1", "-q:v", "3", `${DOCS}/intro-${lang}.jpg`], { stdio: "inherit" });
  console.log(`${mp4}：${(end - begin).toFixed(1)}秒、${(statSync(mp4).size / 1024 / 1024).toFixed(1)}MB`);
}
