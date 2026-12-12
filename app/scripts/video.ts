// 紹介動画を撮り、mp4 にする（npm run docs:video）。
// 1. VOICEVOX のユーザー辞書に読み違える言葉の読みを登録し（narration.ts の DICTIONARY）、すべての文の読みを確認表（READINGS）で確かめる。
//    合わなければ撮る前に止める。日本語版のナレーションを VOICEVOX で読み上げ、音声（wav）と長さを test-results/voice/ に置く（tests/video/narration.ts の文。
//    VOICEVOX のアプリを起動しておく。手元のエンジン http://127.0.0.1:50021 を使う）。起動していなければ止める
// 2. playwright.video.config.ts で、日本語の画面と英語の画面の動画（webm）を撮る（tests/video/intro.spec.ts）。
//    日本語版は、字幕を出すたびにナレーションの長さだけ待ち、字幕を出した時刻を intro-ja.json の cues に書く
// 3. ffmpeg で頭の読み込みの時間を切り、H.264 の mp4（Web 向けに先頭に目次）にして ../docs/videos/intro-ja.mp4・intro-en.mp4 に置く。
//    日本語版は cues の時刻に声を重ねる（AAC）。英語版は音なし（VOICEVOX は日本語だけのため）。
//    あわせて、再生前に出す1枚（ポスター）を intro-ja.jpg・intro-en.jpg に書き出す
// ffmpeg が要る（Mac なら brew install ffmpeg）
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import type { NarrationKey } from "../tests/video/narration";

// Node は拡張子のない読み込みを解決できず、型チェックは .ts の拡張子を許さないので、実行するときに読み込む
const NARRATION_MODULE: string = "../tests/video/narration.ts";
const { NARRATION, SPEAKER, SPEED, INTONATION, DICTIONARY, READINGS } = (await import(NARRATION_MODULE)) as typeof import("../tests/video/narration");

const OUT = "test-results/video";
// 撮影の出力先（test-results/video）は Playwright が撮る前に空にするので、声は別のフォルダに置く
const VOICE = "test-results/voice";
const DOCS = "../docs/videos";
const ENGINE = "http://127.0.0.1:50021";

/** wav の長さ（秒）。VOICEVOX の wav は 44 バイトの見出しのあとに音のデータが続く */
function wavSeconds(wav: Buffer): number {
  const byteRate = wav.readUInt32LE(28);
  let offset = 12;
  while (offset + 8 <= wav.length) {
    const id = wav.toString("ascii", offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    if (id === "data") return size / byteRate;
    offset += 8 + size;
  }
  throw new Error("wav の data が見つかりません");
}

/** VOICEVOX のユーザー辞書に、読み違える言葉の読みを登録する（同じ表記があれば読みを書き換える） */
async function registerDictionary(): Promise<void> {
  const words = (await (await fetch(`${ENGINE}/user_dict`)).json()) as Record<string, { surface: string; pronunciation: string; accent_type: number; priority: number }>;
  for (const word of DICTIONARY) {
    // VOICEVOX は表記を全角にして持つ（ここで登録する言葉は漢字だけなので、そのまま比べられる）
    const found = Object.entries(words).find(([, w]) => w.surface === word.surface);
    if (found && found[1].pronunciation === word.pronunciation && found[1].accent_type === word.accentType && found[1].priority === 10) continue;
    const params = new URLSearchParams({ surface: word.surface, pronunciation: word.pronunciation, accent_type: String(word.accentType), word_type: "COMMON_NOUN", priority: "10" });
    const response = await fetch(found ? `${ENGINE}/user_dict_word/${found[0]}?${params}` : `${ENGINE}/user_dict_word?${params}`, { method: found ? "PUT" : "POST" });
    if (!response.ok) throw new Error(`VOICEVOX の辞書に「${word.surface}」を登録できませんでした（${response.status}）`);
  }
}

/** 読みの確認表（READINGS）で、すべての文の読みを確かめる。合わない文があれば、読みを並べて止める */
function checkReadings(kanas: Record<string, string>): void {
  const problems: string[] = [];
  const entries = [...READINGS].sort((a, b) => b.surface.length - a.surface.length);
  for (const [key, text] of Object.entries(NARRATION)) {
    let rest: string = text;
    let kana = kanas[key]!.replace(/['/_、？]/g, "");
    for (const { surface, kana: want } of entries) {
      const count = rest.split(surface).length - 1;
      if (count === 0) continue;
      if (kana.split(want).length - 1 < count) problems.push(`  ${key}：「${surface}」を「${want}」と読んでいません（${text} → ${kanas[key]}）`);
      rest = rest.replaceAll(surface, "□");
      kana = kana.replaceAll(want, "□");
    }
  }
  if (problems.length > 0) throw new Error(`ナレーションの読みが違います。tests/video/narration.ts の DICTIONARY か文を直してください\n${problems.join("\n")}`);
}

async function synthesize(): Promise<void> {
  try {
    await fetch(`${ENGINE}/version`);
  } catch {
    throw new Error("VOICEVOX が起動していません。VOICEVOX のアプリを起動してから、もう一度 npm run docs:video を流してください");
  }
  await registerDictionary();
  // 先にすべての文の読みを確かめる（撮る前に止める）
  const queries: Record<string, Record<string, unknown>> = {};
  const kanas: Record<string, string> = {};
  for (const [key, text] of Object.entries(NARRATION)) {
    const query = (await (await fetch(`${ENGINE}/audio_query?speaker=${SPEAKER}&text=${encodeURIComponent(text)}`, { method: "POST" })).json()) as Record<string, unknown> & { kana: string };
    queries[key] = query;
    kanas[key] = query.kana;
  }
  checkReadings(kanas);
  mkdirSync(VOICE, { recursive: true });
  writeFileSync(`${VOICE}/readings.txt`, Object.entries(NARRATION).map(([key, text]) => `${key}\t${text}\t${kanas[key]}`).join("\n") + "\n");
  const durations: Partial<Record<NarrationKey, number>> = {};
  for (const [key, text] of Object.entries(NARRATION) as [NarrationKey, string][]) {
    const query = queries[key]!;
    // 文の前後の無音を短くする
    Object.assign(query, { speedScale: SPEED, intonationScale: INTONATION, prePhonemeLength: 0.05, postPhonemeLength: 0.1 });
    const response = await fetch(`${ENGINE}/synthesis?speaker=${SPEAKER}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(query) });
    if (!response.ok) throw new Error(`VOICEVOX で「${text}」を読み上げられませんでした（${response.status}）`);
    const wav = Buffer.from(await response.arrayBuffer());
    writeFileSync(`${VOICE}/${key}.wav`, wav);
    durations[key] = wavSeconds(wav);
  }
  writeFileSync(`${VOICE}/durations.json`, JSON.stringify(durations, null, 2));
  const total = Object.values(durations).reduce((a, b) => a + b, 0);
  console.log(`ナレーション：${Object.keys(durations).length}文、${total.toFixed(1)}秒（読みは確認表で確かめた。すべての文の読みは ${VOICE}/readings.txt）`);
}

await synthesize();
execFileSync("npx", ["playwright", "test", "-c", "playwright.video.config.ts"], { stdio: "inherit" });

for (const lang of ["ja", "en"]) {
  const { begin, end, cues } = JSON.parse(readFileSync(`${OUT}/intro-${lang}.json`, "utf8")) as { begin: number; end: number; cues: { key: NarrationKey; t: number }[] };
  const mp4 = `${DOCS}/intro-${lang}.mp4`;
  const input = ["-ss", begin.toFixed(2), "-to", end.toFixed(2), "-i", `${OUT}/intro-${lang}.webm`];
  const video = ["-c:v", "libx264", "-preset", "slow", "-crf", "24", "-pix_fmt", "yuv420p", "-r", "25", "-movflags", "+faststart"];
  if (cues.length === 0) {
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...input, ...video, "-an", mp4], { stdio: "inherit" });
  } else {
    // 声ごとに、字幕を出した時刻（動画の頭を切ったあとの時刻）だけ遅らせて重ねる
    const voices = cues.flatMap((cue) => ["-i", `${VOICE}/${cue.key}.wav`]);
    const delays = cues.map((cue, i) => {
      const ms = Math.max(0, Math.round((cue.t - begin) * 1000));
      return `[${i + 1}:a]adelay=${ms}:all=1[v${i}]`;
    });
    const mix = `${cues.map((_, i) => `[v${i}]`).join("")}amix=inputs=${cues.length}:normalize=0,apad[a]`;
    execFileSync("ffmpeg", [
      "-y", "-loglevel", "error", ...input, ...voices,
      "-filter_complex", [...delays, mix].join(";"),
      "-map", "0:v", "-map", "[a]", "-shortest",
      ...video, "-c:a", "aac", "-b:a", "96k",
      mp4,
    ], { stdio: "inherit" });
  }
  // ポスター：題名の字幕が出ているところ
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", "1.5", "-i", mp4, "-frames:v", "1", "-q:v", "3", `${DOCS}/intro-${lang}.jpg`], { stdio: "inherit" });
  console.log(`${mp4}：${(end - begin).toFixed(1)}秒、${(statSync(mp4).size / 1024 / 1024).toFixed(1)}MB${cues.length > 0 ? `、ナレーション ${cues.length}文` : "、音なし"}`);
}
