# app（開発用）

Frogel のコード・テスト・設定。方針と開発の約束は一番上の [CLAUDE.md](../CLAUDE.md)、設計は [docs/DESIGN.md](docs/DESIGN.md)（どう作ってあるか。何ができるか・なぜ・性能の数字は、一番上の [docs/](../docs/index.html) のハンドブック）。

コマンドはこのフォルダの中で打つ。一番上の場所で使えるのは、`../package.json` に書いてあるもの（起動・テスト・計測など、よく使うもの）だけで、マクロ・動画・配布のコマンドなどは使えない。

| コマンド | 内容 |
| --- | --- |
| `npm install` | 必要なライブラリを入れる（一番上の場所から入れるときは `npm run setup`。どちらか一方でよい） |
| `npm run dev` | 開発サーバーを起動 |
| `npm test` | 型チェック（画面側・Worker側・設定ファイル）と単体テスト |
| `npm run test:e2e` | 本番ビルドに対して Playwright の E2E テスト |
| `npm run bench` | 性能計測（`bench/*.bench.ts`） |
| `npm run bench:browser` | ブラウザでの読み込み・スクロールの計測（`tests/perf/`） |
| `npm run build` | 型チェックして本番ビルド（`dist/` に出す） |
| `npm run docs:screenshots` | 人向けの説明（`../docs/images/`）に載せる画面の写真を撮る（`tests/docs/`） |
| `npm run docs:video` | 紹介ページの動画を撮る（`tests/video/` と `scripts/video.ts`。ffmpeg と、日本語版のナレーションに VOICEVOX のアプリが要る） |
| `npm run docs:video:upload` | 撮った動画を GitHub の Releases の media に上げる（動画は git に入れない。push を指示されたときに） |
| `npm run icons` | アイコンの PNG を `public/icon.svg`・`public/file-icon.svg` から作る |
| `npm run package` | 社内のサーバーに置くための zip を作る（`scripts/package.ts`） |
| `npm run licenses` | 開発だけで使うものも含めた、ライブラリのライセンスの一覧を出す |
| `npm run macro -- init\|types\|run\|debug …` | マクロのコマンド（`src/cli/frogel.ts` を `dist-cli/` にまとめてから動かす）。`init <フォルダ> <ブック.frogel>` でマクロを書くフォルダを作り、`types` で型定義を作り直し、`run <マクロ.ts> <ブック.frogel>` で型を確かめてから動かす（`--slow <ミリ秒>` で1手ずつ書き戻す）。`debug <マクロ.ts> <ブック.frogel>` は1手ずつ書き戻しながら VS Code のデバッガーを待つ（`init` が書く .vscode/launch.json の「Frogel：マクロをデバッグ」で F5）。Node 25 以上が要る |
| `npm run vscode:package` | Frogel の VS Code 拡張を作る（`src/vscode/` と `dist-cli/frogel.js` を `dist-vscode/` に並べ、`release/frogel-macro-<版>.vsix` にする）。入れ方は `code --install-extension release/frogel-macro-<版>.vsix`。入れると、マクロの .ts を開いて F5 で動かせる |

初回は `npx playwright install chromium` で E2E 用のブラウザを入れる。

計測に使う100万行の CSV は `../samples/large/売上_100万行.csv`（git には入れない。`npm run bench` と `npm run bench:browser` は、なければ `scripts/gen-csv.ts` で作る）。列の多い表を試す10万行×100列の CSV は `npm run gen:wide` で `../samples/large/売上_100000行_100列.csv`（約91MB）に作る（20列の並びを5回くり返し、2回目からは列名に「_2」…を付ける。`--columns=列数` で列の数を変えられる）。

## 中身

| 場所 | 内容 |
| --- | --- |
| `docs/` | 設計書（Markdown） |
| `src/` | アプリのコード（`app/` 画面の外枠、`grid/` 表の描画、`engine/` Worker で動く計算、`macro/` マクロの API と型定義、`cli/` マクロのコマンド、`vscode/` VS Code の拡張、`shared/` 両方で使う型、`pwa/` オフライン用） |
| `tests/` | `e2e/` 画面のテスト、`perf/` ブラウザでの計測、`docs/` 説明用の写真の撮影、`unit/` 構成のテスト、`fixtures/` テストで使うデータ |
| `bench/` | Node での性能計測 |
| `scripts/` | 計測用の大きな CSV（`gen-csv.ts`）・アイコン・動画・社内向けの zip などを作るスクリプト |
| `public/` | アイコンなど、そのまま公開するファイル |
| `index.html`、`*.config.ts`、`tsconfig*.json` | 入口のページと、ビルド・テスト・型チェックの設定 |

`node_modules/`・`dist/`・`dist-cli/`・`test-results/` は自動でできるもの（git には入れない）。

## 構成の要点

- `src/engine` は Web Worker で動く。`tsconfig.worker.json` は DOM の型を含めないので、DOM を使うと型チェックで失敗する。React や画面側のコードを import すると `tests/unit/engine-boundary.test.ts` が失敗する
- 画面側と Worker のメッセージの型は `src/shared/protocol.ts` に置く
