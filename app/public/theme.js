// テーマを、描く前に決める（src/app/colorScheme.ts と同じ決め方。覚えていなければ OS の色。読み込み中に明るい色が一瞬見えないように）。
// index.html の head から、モジュールでない（描く前に止めて動かす）スクリプトとして読む。
// Content-Security-Policy でページの中に書いたスクリプトを許さないので、ファイルに分けている
try {
  var s = localStorage.getItem("inoshika.colorScheme");
  var dark = s === "dark" || (s !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
} catch (e) {}
