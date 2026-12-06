# Sheetless（仮称）

型付きの列を持つテーブルを中心にした、ブラウザで動く表計算ソフト。設計は [docs/design.md](docs/design.md)、開発の約束は [CLAUDE.md](CLAUDE.md) を参照。

**アプリ：https://tomy5.github.io/sheetless/**

main に push すると GitHub Actions でビルドし、このURLに公開する。ブラウザの「インストール」でアプリとして入れられ、一度開けばオフラインでも使える。

## コマンド

| コマンド | 内容 |
| --- | --- |
| `npm run dev` | 開発サーバーを起動 |
| `npm test` | 型チェック（画面側・Worker側・設定ファイル）と単体テスト |
| `npm run test:e2e` | 本番ビルドに対して Playwright の E2E テスト |
| `npm run bench` | 性能計測（`bench/*.bench.ts`） |
| `npm run build` | 型チェックして本番ビルド |

初回は `npx playwright install chromium` で E2E 用のブラウザを入れる。

手で動きを確かめるためのデータ（CSV）は [samples/](samples/README.md) にまとめている。100万行の計測用データもここ（`samples/large/`、git には入れない）。

## 構成の要点

- `src/engine` は Web Worker で動く。`tsconfig.worker.json` は DOM の型を含めないので、DOM を使うと型チェックで失敗する。React や画面側のコードを import すると `tests/unit/engine-boundary.test.ts` が失敗する
- 画面側と Worker のメッセージの型は `src/shared/protocol.ts` に置く
