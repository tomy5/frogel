# INOSHIKA（猪鹿）

型付きの列を持つテーブルを中心にした、ブラウザで動く表計算ソフト。どんなデータでも、速く・見やすく・壊さずに見られる。Excel に取って代わるのではなく、Excel と行き来しながら、Excel だとつらいところ（100万行の CSV、列の多いデータ、長い文章の混ざったデータ）を受け持つ。

**アプリ：[https://tomy5.github.io/inoshika/](https://tomy5.github.io/inoshika/)**

**紹介ページ：[https://tomy5.github.io/inoshika/about/](https://tomy5.github.io/inoshika/about/)**（英語版：[https://tomy5.github.io/inoshika/about/en/](https://tomy5.github.io/inoshika/about/en/)）

**説明書：[https://tomy5.github.io/inoshika/docs/](https://tomy5.github.io/inoshika/docs/)**

ブラウザの「インストール」でアプリとして入れられ、一度開けばオフラインでも使える。main に push すると GitHub Actions でビルドし、この URL に公開する。

## フォルダの案内

| 場所 | 中身 | 見る人 |
| --- | --- | --- |
| [README.md](README.md) | この案内 | 人 |
| [CLAUDE.md](CLAUDE.md) | Claude Code への指示（方針・構成・開発の約束） | 人が書き、Claude Code が読む |
| [docs/](docs/index.html) | 説明書（考え方・機能と進み具合・画面と操作・決めたこと・性能を1枚にまとめたもの）。`docs/index.html` をダブルクリックするとブラウザで開く。`docs/about/` は人に紹介するためのページ（日本語・英語。ビルドで公開の場所の `about/` に載る）。`docs/CHANGELOG.md` は版ごとの変更の履歴 | 人 |
| [samples/](samples/README.md) | 手で動きを確かめるためのデータ（CSV と、計算列の入った .ishk）と、その開き方・期待される結果 | 人 |
| [app/](app/README.md) | アプリのコード・テスト・設定と、技術の設計書（`app/docs/design.md`）。開発用 | 主に Claude Code |
| [LICENSE](LICENSE)・[NOTICE](NOTICE) | ライセンス（Apache License 2.0）の全文と、著作権の表示 | 人 |
| `INOSHIKA.code-workspace` | VSCode でこのフォルダを開くためのファイル | 人 |

## コマンド

この一番上の場所でも、`app/` の中でも、同じコマンドが使える（一番上の `package.json` は `app/` へ中継するだけのもの）。

| コマンド | 内容 |
| --- | --- |
| `npm run setup` | 初めに一度だけ。必要なライブラリを入れる（`app/` の中では `npm install`） |
| `npm run dev` | 開発サーバーを起動して、手元のブラウザで開く |
| `npm test` | 型チェックと単体テスト |
| `npm run test:e2e` | 画面のテスト（E2E） |
| `npm run bench` / `npm run bench:browser` | 性能の計測 |
| `npm run build` | 公開用にビルド |
| `npm run docs:screenshots` | 説明のページに載せる画面の写真を撮り直す |

くわしくは [app/README.md](app/README.md)。

## ライセンス

INOSHIKA はオープンソースとして、無料で公開しています。ライセンスは [Apache License 2.0](LICENSE) です。使う・変える・配ることができます。配るときは、ライセンスの全文と [NOTICE](NOTICE) の著作権の表示を残し、変えたところはその旨を書いてください。
