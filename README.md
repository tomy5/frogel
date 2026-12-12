# Frogel（フローゲル）

型付きの列を持つテーブルを中心にした、ブラウザで動く表計算ソフト。どんなデータでも、速く・見やすく・壊さずに見られる。Excel に取って代わるのではなく、Excel と行き来しながら、Excel だとつらいところ（100万行の CSV、列の多いデータ、長い文章の混ざったデータ）を受け持つ。

**アプリ：[https://tomy5.github.io/frogel/](https://tomy5.github.io/frogel/)**

**紹介ページ：[https://tomy5.github.io/frogel/about/](https://tomy5.github.io/frogel/about/)**（英語版：[https://tomy5.github.io/frogel/about/en/](https://tomy5.github.io/frogel/about/en/)）

**ハンドブック：[https://tomy5.github.io/frogel/docs/](https://tomy5.github.io/frogel/docs/)**

ブラウザの「インストール」でアプリとして入れられ、一度開けばオフラインでも使える。main に push すると GitHub Actions でビルドし、この URL に公開する。

## フォルダの案内

| 場所 | 中身 | 見る人 |
| --- | --- | --- |
| [README.md](README.md) | この案内 | 人 |
| [CLAUDE.md](CLAUDE.md) | Claude Code への指示（方針・構成・開発の約束） | 人が書き、Claude Code が読む |
| [docs/](docs/index.html) | ハンドブック（使い方・困ったとき・性能）。ほかに、[設計思想と決めたこと](docs/philosophy.html)、[企業で使うとき](docs/enterprise.html)。`docs/index.html` をダブルクリックするとブラウザで開き、3つのページを行き来できる。`docs/about/` は人に紹介するためのページ（日本語・英語。ビルドで公開の場所の `about/` に載る）。`docs/CHANGELOG.md` は版ごとの変更の履歴 | 人 |
| [samples/](samples/README.md) | 手で動きを確かめるためのデータ（`csv/` に CSV、`frogel/` に計算列の入った .frogel、`macros/` にマクロの例）と、その開き方・期待される結果 | 人 |
| [app/](app/README.md) | アプリのコード・テスト・設定と、技術の設計書（`app/docs/DESIGN.md`）。開発用 | 主に Claude Code |
| [LICENSE](LICENSE)・[NOTICE](NOTICE) | ライセンス（Apache License 2.0）の全文と、著作権の表示 | 人 |
| `Frogel.code-workspace` | VSCode でこのフォルダを開くためのファイル | 人 |

## コマンド

開発のコマンドは `app/` の中で打つ。初めの準備と起動だけなら、この一番上の場所でも次の2つが使える。

| コマンド | 内容 |
| --- | --- |
| `npm run setup` | 初めに一度だけ。必要なライブラリを入れる（`app/` の中では `npm install`） |
| `npm run dev` | 開発サーバーを起動して、手元のブラウザで開く |

テスト・性能の計測・ビルド・説明の写真と動画・マクロのコマンドは [app/README.md](app/README.md) にある。よく使うものは一番上からも打てるが、全部ではない（一番上の `package.json` に書いたものだけを `app/` へ中継する）。


## ライセンス

Frogel はオープンソースとして、無料で公開しています。ライセンスは [Apache License 2.0](LICENSE) です。使う・変える・配ることができます。配るときは、ライセンスの全文と [NOTICE](NOTICE) の著作権の表示を残し、変えたところはその旨を書いてください。
