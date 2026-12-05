# プロジェクト：現代版表計算（仮称 Sheetless）

## 方針
- Excel互換は目指さない。型付きの列を持つテーブルが基本単位
- 数式は列名参照（[列名]）の計算列と集計のみ。セル単位の数式は作らない
- 性能目標：100万行×20列でスクロール60fps、再計算200ms、ソート500ms

## 構成
- TypeScript（strict）、Vite、ReactはUIの外枠だけ。グリッドはCanvasで自前描画
- src/engine はWeb Workerで動く。DOMやReactをimportしない
- 列データは型付き配列。行オブジェクトの配列を作らない
- 保存はIndexedDB。列単位で差分保存

## 開発の約束
- 変更ごとに npm test を通す。engine の関数には必ず単体テスト（Vitest）
- 性能に関わる変更では npm run bench の結果を報告する
- 画面の変更は Playwright のE2Eで確認する
- 依存ライブラリを追加するときは理由を書いて確認を取る
- UIの文言とエラーメッセージは日本語