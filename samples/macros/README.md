# マクロの例

決まった手順の操作を TypeScript のマクロに書き、ターミナルから .frogel のブックに対して動かす例。マクロは VS Code で書く（このフォルダを VS Code で開くと、テーブル名・列名・値の型が候補に出て、誤りは書いているそばで赤線になる）。マクロの考え方と書き方は、ハンドブック（`docs/index.html`）の「便利な機能」→「マクロ」にある。

使うには、このリポジトリを手元に置き、Node 25 以上を入れておく。コマンドは `app/` の中で打つ。

## VS Code の拡張で試す（いちばん手軽）

Frogel の VS Code 拡張を入れてあれば（[GitHub の Releases](https://github.com/tomy5/frogel/releases/latest) から `.vsix` をダウンロードし、VS Code の「VSIX からのインストール…」で入れる）、フォルダをコピーして VS Code で開き、マクロを開いて F5 を押すだけで動く（初めてはデバッガーの選択で「Frogel マクロ」、ブックの一覧では同じフォルダの `売上.frogel`）。

```sh
cp -R samples/macros ~/frogel-macros     # 一番上のフォルダで、フォルダごとコピーする
code ~/frogel-macros
```

## 試し方（ターミナルから）

**マクロを動かすと、ブック（`売上.frogel`）が書き換わる。** 試す前に、フォルダごとコピーしてから使う（書き換わったときは、`git checkout -- samples/macros` で元に戻せる）。

```sh
cp -R samples/macros ~/frogel-macros     # 一番上のフォルダで、フォルダごとコピーする
cd app
npm run macro -- run ~/frogel-macros/01_督促リスト.ts ~/frogel-macros/売上.frogel
```

動かしたあと、アプリで `売上.frogel` を開くと結果を見られる。Chrome・Edge で開いたまま動かすと、アプリが気づいて読み直す。

## 1手ずつ見る・デバッグする

```sh
# アプリ（Chrome・Edge）で ~/frogel-macros/売上.frogel を開いておき、app/ の中で
npm run macro -- run ~/frogel-macros/05_電話番号をそろえる.ts ~/frogel-macros/売上.frogel --slow 800
```

マクロがブックを変えるたびに書き戻して 0.8 秒待つので、画面が1手ずつ変わる。動かす前の写しを `売上.before.frogel` に残し、最後まで動いたら消す。

ブレークポイントで止めるときは、コピーしたフォルダで一度 `npm run macro -- init ~/frogel-macros ~/frogel-macros/売上.frogel` を打つ（VS Code の設定 `.vscode/launch.json` ができる。今あるファイルは書き換えない）。VS Code でフォルダを開き、マクロの行番号の左を押してブレークポイントを置き、「実行とデバッグ」で「Frogel：マクロをデバッグ」を選んで F5。F10 で1行ずつ進めると、アプリの画面もその場で変わる。

リポジトリを `Frogel.code-workspace` から VS Code で開いているときは、コピーしなくても、このフォルダのマクロを開いて「Frogel：マクロをデバッグ」で F5 を押せば動く（動かすブックを聞かれるので、初めの値の `samples/macros/売上.frogel` のまま Enter）。このときはリポジトリの `売上.frogel` が書き換わるので、試したあとは `git checkout -- samples/macros` で戻す。

## 中身

| ファイル | 内容 |
| --- | --- |
| 売上.frogel | 例のブック。「売上」（15行。伝票番号・日付・顧客・支店・金額・税込・状態・期日・電話番号）と、マクロが書き込む空の「督促リスト」「支店別」 |
| 01_督促リスト.ts | 状態が「未入金」の行（7行）を、督促リストに期日の早い順で写す。何度動かしても同じ結果 |
| 02_税込を計算.ts | 金額から税込の金額（1円未満は切り捨て）を計算して「税込」の列に入れる。ふつうは計算列で持つ値を、値として残したいときの例。何度動かしても同じ結果 |
| 03_支店別の集計.ts | 支店ごとの件数と合計を「支店別」に、合計の大きい順で入れる（大阪 637,900・東京 388,100・福岡 146,300）。何度動かしても同じ結果 |
| 04_古い行を消す.ts | 日付が 2025-04-01 より前の行（3行）を消す。**動かすたびに行が減る** |
| 05_電話番号をそろえる.ts | 全角の数字・空白・かっこの混ざった電話番号を `03-1234-5678` の形にそろえる（9件）。「不明」はそのまま。何度動かしても同じ結果 |
| frogel.d.ts・book.d.ts | マクロの API と、ブックの表・列の型（VS Code の候補のもと） |
| tsconfig.json・package.json | VS Code で型を確かめるための設定 |

会社名・電話番号はすべて架空。

## 作り直し

`売上.frogel` と型定義・設定のファイルは、手で作らず `app/scripts/macroSample.ts` から作る（`.frogel` はアプリの版が変わると開けなくなることがあるため）。中身を変えたとき・テスト（`tests/unit/macroSample.test.ts`）が落ちたときは、`app/` の中で `npm run samples` を打って作り直す。マクロ（`.ts`）と、この README は手で書く。5つのマクロが思ったとおりに動くことは `tests/unit/macro-cli.test.ts` が確かめる。
