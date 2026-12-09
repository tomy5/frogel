import { TYPE_LABELS, COLUMN_TYPES } from "../shared/schema";
import { Modal } from "./Modal";
import { TypeIcon } from "./TypeIcon";
import { typeIconLabel, type TypeIconKind } from "../grid/typeIcons";
import { IS_MAC, SHORTCUTS, formatShortcut, type ShortcutId } from "./shortcuts";
import { canSaveToFiles } from "./localFile";
import { GUIDE_FUNCTIONS, GUIDE_OPERATORS, GUIDE_SAMPLE_ROW, type GuideGroup } from "../shared/formulaGuide";

/** 人に紹介するためのページ（docs/about/。ビルドで about/ に載る） */
const INTRO_URL = "https://tomy5.github.io/inoshika/about/";

function CloseFooter({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" className="btn primary" onClick={onClose}>
      閉じる
    </button>
  );
}

/** 「INOSHIKA について」：このアプリの趣旨と目的、考え方 */
export function AboutDialog({ onClose }: { onClose: () => void }) {
  const types = COLUMN_TYPES.map((t) => TYPE_LABELS[t]).join("・");
  return (
    <Modal title="INOSHIKA について" wide onClose={onClose} footer={<CloseFooter onClose={onClose} />}>
      <div className="help">
        <p className="help-lead">
          INOSHIKA（猪鹿）は、表のデータを<strong>正しく、速く</strong>扱うための表計算ソフトです。Excel と同じことができるのを目指すのではなく、「型の決まった列を持つテーブル」を中心にして、データを壊してしまう使い方が最初からできないように作っています。
        </p>
        <p>
          ほかの人に紹介するときは、
          <a href={INTRO_URL} target="_blank" rel="noopener">
            紹介ページ
          </a>
          （英語版もあります）をお使いください。
        </p>

        <h3>大事にしていること</h3>
        <ul className="help-points">
          <li>
            <strong>列ごとに型がある</strong>
            <span>
              列ごとに型（{types}）を決め、入力した値を確かめます。型に合わない値は、理由を示して受け付けません。「数字に見える文字」が紛れ込んで、合計が合わなくなることがありません。
            </span>
          </li>
          <li>
            <strong>たくさんのデータでも軽い</strong>
            <span>100万行の表でも、読み込みやスクロールで待たされないことを目標にしています。</span>
          </li>
          <li>
            <strong>分かりやすい計算</strong>
            <span>
              セルの番地（A1）ではなく、<code>[単価] * [数量]</code> のように列の名前で計算します。エラーは「どの行の、どの値が、なぜ」だめなのかを日本語で示します。
            </span>
          </li>
          <li>
            <strong>正しい使い方しかできない</strong>
            <span>
              データを壊す使い方はできないようにし、その代わりに、同じ手間以下でできる正しいやり方を用意します。止めるときは、理由と代わりの方法を示します。
            </span>
          </li>
        </ul>

        <h3>型のアイコン</h3>
        <p>列の見出しでは、列名の左のアイコンで型を表します。アイコンにマウスを乗せると型の名前が出て、押すと型を変えられます。</p>
        <ul className="type-legend" data-testid="type-legend">
          {(["text", "number", "currency", "date", "datetime", "boolean", "choice", "auto", "formula"] as TypeIconKind[]).map((kind) => (
            <li key={kind}>
              <TypeIcon kind={kind} />
              <span>
                {typeIconLabel(kind)}
                {kind === "currency" && "。列の通貨の記号（¥ $ €）"}
                {kind === "formula" && "（計算列）。値の型は数式の結果で決まります"}
              </span>
            </li>
          ))}
        </ul>

        <h3>できないようにしていることと、代わりの方法</h3>
        <table className="help-table">
          <thead>
            <tr>
              <th scope="col">ほかの表計算でよくある使い方</th>
              <th scope="col">INOSHIKA での方法</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>数字を文字として入れる</td>
              <td>数値・通貨の列にする。数として読めない値は受け付けない</td>
            </tr>
            <tr>
              <td>カード番号や長い ID を数として入れる（下の桁が 0 に化ける）</td>
              <td>15桁を超える数は数値・通貨の列に入れない。番号やコードはテキストの列にする</td>
            </tr>
            <tr>
              <td>桁の多い小数を入れる（知らないうちに丸められる）</td>
              <td>小数は10桁、整数と小数を合わせて15桁まで。超えるときは理由を出して止める</td>
            </tr>
            <tr>
              <td>セルを結合して見出しをまとめる</td>
              <td>見出しは列の名前1つで表す</td>
            </tr>
            <tr>
              <td>同じ値の続くセルを縦に結合する</td>
              <td>各行に値を入れたまま、列の「同じ値を隠す」で上と同じ値を見えなくする</td>
            </tr>
            <tr>
              <td>色だけで意味を持たせる</td>
              <td>選択肢の列にする（選択肢ごとに色が付く）</td>
            </tr>
            <tr>
              <td>セルごとに違う数式を書く</td>
              <td>計算列（列全体に同じ式）。例外の行は条件で分ける</td>
            </tr>
            <tr>
              <td>表の途中に小計の行を入れる</td>
              <td>表の下の集計行</td>
            </tr>
            <tr>
              <td>税率などを1つのセルに置いて参照する</td>
              <td>左の一覧の「定数」に名前を付けて置き、数式で {"{税率}"} のように使う</td>
            </tr>
          </tbody>
        </table>

        <h3>作らないもの</h3>
        <p>
          Excel のファイル・関数・VBA との完全な互換、セルごとに自由に型や数式を置く「方眼紙」のような使い方、行ごとの高さの調整、セルごとの自由な書式は作りません。見積書・請求書などの帳票とグラフは、将来、画面の右のパネルで、表のデータを使って作れるようにする予定です。なお、Excel のファイル（.xlsx・.xls）は「開く」で値だけを読み込めます（シートごとにテーブルになります）。Excel を使う人に渡すときは、「ダウンロード」で Excel 形式（.xlsx）にできます（テーブルごとのシートに、Excel のテーブルとして書き出します）。
        </p>

        <h3>データの置き場所</h3>
        {canSaveToFiles() ? (
          <p>
            「保存」すると、データはこのパソコンのファイルに保存され、どこにも送られません。新しいブックは初めに保存先を選び、ファイルから開いたブックは、開いたときの形式のまま、そのファイルに上書きします。形式（INOSHIKA 形式・Excel 形式・CSV・TSV）を変えるときは「名前を付けて保存」を使ってください。ブラウザの中には保存しないので、保存せずにページを閉じると、変更は消えます。
          </p>
        ) : (
          <p>
            「保存」すると、INOSHIKA 形式（.ishk）のファイルをダウンロードします。データはどこにも送られません。続きは「開く」でそのファイルを選んで開いてください。Excel 形式・CSV・TSV にするときは、「ファイル」タブの「ダウンロード」を使ってください。ブラウザの中には保存しないので、保存せずにページを閉じると、変更は消えます。
          </p>
        )}

        <h3>ライセンス</h3>
        <p>
          INOSHIKA はオープンソースとして、無料で公開しています。ライセンスは Apache License 2.0 です。INOSHIKA に入っているライブラリ（React など）のライセンスは、
          <a href={`${import.meta.env.BASE_URL}licenses.txt`} target="_blank" rel="noopener">
            使っているライブラリのライセンスの一覧
          </a>
          で見られます。
        </p>
      </div>
    </Modal>
  );
}

/** ショートカットキーの一覧に出す名前（並べる順） */
const SHORTCUT_LABELS: [ShortcutId, string][] = [
  ["commandPalette", "操作を探す"],
  ["find", "検索"],
  ["replace", "置換"],
  ["findNext", "次を検索"],
  ["findPrevious", "前を検索"],
  ["newBook", "新規"],
  ["open", "開く"],
  ["save", "保存"],
  ["saveAs", "名前を付けて保存"],
  ["download", "ダウンロード"],
  ["undo", "元に戻す"],
  ["redo", "やり直す"],
  ["cut", "切り取り"],
  ["copy", "コピー"],
  ["paste", "貼り付け"],
  ["addRows", "下に行を追加"],
  ["deleteRows", "行を削除"],
  ["addColumns", "右に列を追加"],
  ["deleteColumns", "列を削除"],
  ["columnSettings", "列の設定"],
  ["textPanel", "全文のパネル"],
  ["moveColumnsLeft", "列を左へ移動"],
  ["moveColumnsRight", "列を右へ移動"],
  ["sortAscending", "昇順で並べ替え"],
  ["sortDescending", "降順で並べ替え"],
  ["sortMulti", "複数の列で並べ替え"],
  ["filter", "絞り込み"],
  ["fillDown", "最後の行まで続きを入れる"],
  ["insertToday", "今日の日付を入れる"],
  ["insertNow", "今の日時を入れる"],
  ["toggleTheme", "テーマの切り替え"],
  ["transpose", "行と列を入れ替えて表示"],
  ["toggleRibbon", "リボンを隠す・表示する"],
  ["newTable", "新しいテーブル"],
  ["previousTable", "前のテーブルへ"],
  ["nextTable", "次のテーブルへ"],
  ["moveTableUp", "テーブルを上へ移動"],
  ["moveTableDown", "テーブルを下へ移動"],
  ["zoomIn", "拡大"],
  ["zoomOut", "縮小"],
  ["zoomReset", "100%に戻す"],
];

/** 左のテーブルの一覧でのキー操作 */
const LIST_KEYS: [string, string][] = [
  [IS_MAC ? "⌘C" : "Ctrl+C", "テーブルをまるごとコピー（Excel などにはタブ区切りの文字で貼れる）"],
  [IS_MAC ? "⌘V" : "Ctrl+V", "コピーしたテーブル・表をテーブルとして貼り付け（別のブックにも）"],
  ["ドラッグ", "テーブルの並びを変える"],
];

/** 表の上でのキー操作（ショートカットキーの定義とは別に、表が受け持つもの） */
const GRID_KEYS: [string, string][] = [
  ["矢印キー", "選ぶセルを動かす（Shift を押しながらで範囲を広げる）"],
  [IS_MAC ? "⌘+矢印キー" : "Ctrl+矢印キー", "表の端へ動かす"],
  ["F2・ダブルクリック・文字を打つ", "セルに入力を始める（計算列のセルでは、列の数式を直す）"],
  ["Enter・Shift+Enter", "下・上のセルへ（入力中なら確定してから）。入力していないとき、最後の行では空の行を1行足す"],
  ["Tab", "入力を確定して右へ"],
  ["Esc", "入力を取り消す"],
  ["Delete・Backspace", "選んだセルの値を消す"],
  ["Space", "真偽値のセルのチェックを切り替える"],
  [IS_MAC ? "⌘A" : "Ctrl+A", "表全体を選ぶ"],
  ["Shift+F10・メニューキー", "右クリックのメニューを出す"],
];

/** ショートカットキーの一覧 */
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="ショートカットキー" wide onClose={onClose} footer={<CloseFooter onClose={onClose} />}>
      <div className="help">
        <p className="help-lead">
          すべての操作はキーボードだけで行えます。ショートカットキーのない操作は「操作を探す」（
          <kbd>{formatShortcut(SHORTCUTS.commandPalette)}</kbd>）で名前を打って実行できます。
        </p>
        <div className="help-columns">
          <table className="help-table">
            <caption>操作</caption>
            <tbody>
              {/* 手元のファイルに保存できるブラウザでは、ダウンロードはない */}
              {SHORTCUT_LABELS.filter(([id]) => !(id === "download" && canSaveToFiles())).map(([id, label]) => (
                <tr key={id}>
                  <td>{label}</td>
                  <td>
                    <kbd>{formatShortcut(SHORTCUTS[id])}</kbd>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="help-table">
            <caption>表の上</caption>
            <tbody>
              {GRID_KEYS.map(([keys, what]) => (
                <tr key={keys}>
                  <td>
                    <kbd>{keys}</kbd>
                  </td>
                  <td>{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="help-table">
            <caption>左のテーブルの一覧</caption>
            <tbody>
              {LIST_KEYS.map(([keys, what]) => (
                <tr key={keys}>
                  <td>
                    <kbd>{keys}</kbd>
                  </td>
                  <td>{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
}

/** 書き方・説明・例と結果の表（計算の記号と、関数の分類ごと） */
function GuideTable({ group, caption = true }: { group: GuideGroup; caption?: boolean }) {
  return (
    <table className="help-table formula-guide" aria-label={group.title}>
      {caption && <caption>{group.title}</caption>}
      <thead>
        <tr>
          <th scope="col">書き方</th>
          <th scope="col">説明</th>
          <th scope="col">例 → 結果</th>
        </tr>
      </thead>
      <tbody>
        {group.entries.map((e) => (
          <tr key={e.name}>
            <td>
              <code>{e.usage}</code>
            </td>
            <td>{e.description}</td>
            <td>
              <code>{e.example}</code> → <strong>{e.result}</strong>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** 「数式の書き方」：計算列の数式の決まりと、使える関数の一覧 */
export function FormulaGuideDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="数式の書き方" wide onClose={onClose} footer={<CloseFooter onClose={onClose} />}>
      <div className="help" data-testid="formula-guide">
        <p className="help-lead">
          計算列の数式は、列の設定の「数式」に書きます。型がまだ決まっていない空の列なら、セルに「=」から打っても計算列になります。1つの式が、その列のすべての行にかかります。打っている途中で、列名・定数・関数名の候補を出します（↑↓で選び、Enter か Tab で入れる）。関数の括弧の中では、その関数の書き方を出し、今打っている引数を太字にします。打っている途中に表のセルや見出しを押すと、その列名が入ります。
        </p>
        <h3>決まり</h3>
        <ul>
          <li>
            列は <code>[列名]</code> と角かっこで囲みます（例：<code>[単価] * [数量]</code>）。列名に <code>]</code> があるときは <code>]]</code> と書きます。
          </li>
          <li>
            税率のようにブックに1つだけ持つ値は、左の一覧の「定数」で作り、<code>{"{定数名}"}</code> と波かっこで囲んで使います（例：
            <code>{"[単価] * (1 + {税率})"}</code>）。どのテーブルの数式からも使えます。定数の名前を変えると、使っている数式も書き換わります。値を変えると、使っている計算列を計算し直します。
          </li>
          <li>
            文字は <code>"…"</code> で囲みます。<code>"</code> そのものは <code>""</code> と書きます。改行は <code>\n</code>、タブは <code>\t</code>、見えない文字は文字の番号で <code>\u00A0</code> のように書きます（<code>\</code> の代わりに <code>¥</code> でもかまいません。<code>\</code> そのものは <code>\\</code>）。真偽値は <code>TRUE</code>・<code>FALSE</code>。
          </li>
          <li>
            日付と比べるときは <code>[納期] &lt; "2026-12-31"</code> のように書けます。
          </li>
          <li>先頭の「=」は書いても書かなくてもかまいません。関数名は小文字でも、記号や数字は全角でも読みます。終わりの「)」が足りなければ、確定するときに足します。</li>
          <li>
            使う値が空の行は「計算できない行」になり、セルに赤い印が付きます（入れ忘れに気付けるように、0 とはみなしません）。空のときの値を決めるには{" "}
            <code>IFBLANK</code> を使います。<code>&amp;</code>・<code>=</code>・<code>&lt;&gt;</code>・<code>ISBLANK</code> は空でも計算できます。
          </li>
          <li>
            集計の関数（<code>SUM</code>・<code>AVERAGE</code>・<code>MEDIAN</code>・<code>COUNT</code>・<code>MIN</code>・<code>MAX</code>）の括弧の中では、<code>[列名]</code> は列全体の値です。括弧の外はその行の値なので、<code>[売上] / SUM([売上])</code> で構成比になります。条件は2つ目に書きます（<code>SUM([金額], [支店] = "東京")</code>・<code>COUNT([状態] = "完了")</code>）。計算列の中の集計は、絞り込んでいてもすべての行を集めます。表の下の集計行でも、集計を「式で書く」を選ぶと同じように書けます（こちらは見えている行だけ）。
          </li>
          <li>計算列のセルをダブルクリックするか F2 を押すと、セルの上で数式を直せます。確定すると列のすべての行の式が変わります。値をそのまま残したいときは、「数式をやめる」でふつうの列に戻します。</li>
          <li>列の設定の数式の欄では、Enter で改行、Tab で字下げ、{IS_MAC ? "⌘Enter" : "Ctrl+Enter"} で確定します。</li>
        </ul>
        <h3>例で使う行</h3>
        <p>下の表の例は、次の1行で計算した結果です（今日は 2026-12-09 とします）。</p>
        <div className="formula-sample">
          <table className="help-table">
            <thead>
              <tr>
                {GUIDE_SAMPLE_ROW.map((c) => (
                  <th key={c.name} scope="col">
                    {c.name}
                    <span className="formula-sample-type">{TYPE_LABELS[c.type]}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {GUIDE_SAMPLE_ROW.map((c) => (
                  <td key={c.name}>{c.value === "" ? "（空）" : c.type === "currency" ? `¥${c.value}` : c.value}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        <h3>計算の記号</h3>
        <GuideTable group={GUIDE_OPERATORS} caption={false} />
        <h3>関数</h3>
        {GUIDE_FUNCTIONS.map((g) => (
          <GuideTable key={g.title} group={g} />
        ))}
      </div>
    </Modal>
  );
}
