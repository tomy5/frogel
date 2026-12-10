// 紹介動画（日本語版）のナレーション。字幕（intro.spec.ts の CAPTIONS.ja）と同じ鍵で、耳で聞きやすい言い方にした文。
// scripts/video.ts が VOICEVOX（手元で起動しているエンジン）でこの文を読み上げた音声を作り、台本はその長さだけ待つ。
// 英字や記号はうまく読めないので、読み方で書く（Frogel → フロゲル、⌘Enter → コマンドとエンター）。
// 読み違える言葉は、文を仮名に書き換えず、VOICEVOX のユーザー辞書に読みを登録して直す（DICTIONARY。文は字幕と同じ漢字のまま）。
// 一括で仮名に置き換えると「数値」が「数あたい」になるような事故が起きたため（2026-12-10）。
// 撮る前に scripts/video.ts が辞書を登録し、すべての文の読みを READINGS で確かめ、合わなければ止める

/** 声：VOICEVOX の春日部つむぎ（ノーマル）。動画の最後と紹介ページに「VOICEVOX:春日部つむぎ」と書く（利用規約の条件） */
export const SPEAKER = 8;
export const CREDIT = "VOICEVOX:春日部つむぎ";

export const NARRATION = {
  title: "フロゲル。データを壊さない、読みやすい表計算アプリです。",
  types: "ひとつめ。列ごとに、型があります。",
  typeIcons: "列名の左のアイコンが、型です。押すと、型を変えられます。",
  typeNumber: "時間の列は、数値の列です。ここに、さんじゅっぷん、と入れてみます。",
  typeStop: "入りません。理由を示して、止めます。数字に見える文字が紛れ込んで、合計が合わなくなることがありません。",
  formula: "ふたつめ。数式は、列の名前で書きます。",
  formulaHow: "エーワンのような番地ではなく、時間、のように、列の名前で書きます。入力中には、候補も出ます。",
  formulaDone: "すべての行を、いっぺんに計算します。行を足しても、数式を写す手間はありません。",
  constant: "みっつめ。定数です。",
  constantHow: "時給のような決まった値は、左の定数に、名前を付けて置きます。",
  constantUse: "数式では、波かっこで囲んで、時給、と書きます。",
  constantChange: "定数の値を変えると、使っている数式が、すべて計算し直されます。",
  summary: "よっつめ。集計です。",
  summaryHow: "表の下の集計行で、列ごとに、合計や平均を選びます。",
  summaryFilter: "絞り込むと、見えている行だけを、集計し直します。",
  repeats: "いつつめ。重複データ非表示です。",
  repeatsHow: "見出しのボタンで、上の行と同じ値を、表示しないようにします。",
  repeatsMore: "担当ごとのまとまりが、見やすくなります。セルの結合と違って、値は一行ずつ残ります。",
  repeatsSelect: "選んだセルでは、値が見えます。並べ替えや計算も、今までどおりです。",
  panel: "むっつめ。長い文章は、右の、全文のパネルで読みます。",
  panelRead: "表の中では、改行を印にして一行で見せ、選ぶと、全文が右に出ます。",
  panelEdit: "パネルで、そのまま書き足して、コマンドとエンターで確定します。",
  decode: "ななつめ。ユーアールエルの、デコードです。",
  decodeBefore: "日本語の入ったユーアールエルは、パーセントと英数字が並んだ、読めない形になりがちです。",
  decodeAfter: "右クリックの、デコードで、読める形に戻します。元に戻すこともできます。",
  move: "やっつめ。列の移動です。",
  moveHow: "列を選んで、見出しをドラッグするだけで、順番を変えられます。",
  transpose: "ここのつめ。行と列を、入れ替えて表示します。",
  transposeHow: "列の多い表は、一件ずつ、縦に並べて読めます。",
  transposeNote: "見せ方を変えるだけで、データは変わりません。もう一度押すと、元に戻ります。",
  end: "フロゲル。無料で、インストールも要りません。ブラウザで開くだけで使えます。",
} as const;

export type NarrationKey = keyof typeof NARRATION;

/**
 * VOICEVOX のユーザー辞書に登録する読み（video.ts が撮る前に登録・更新する。開発者の Mac の VOICEVOX に残る）。
 * priority は 10（いちばん強く）。弱いと「重複データ」「一行で」は元の読みのままだった
 */
export const DICTIONARY: { surface: string; pronunciation: string; accentType: number }[] = [
  { surface: "行", pronunciation: "ギョウ", accentType: 1 }, // 「くだり」と読まれる
  { surface: "一行", pronunciation: "イチギョウ", accentType: 2 }, // 「いっこう」と読まれる
  { surface: "改行", pronunciation: "カイギョウ", accentType: 0 }, // 「行」を登録すると「あらためぎょう」と読まれる
  { surface: "値", pronunciation: "アタイ", accentType: 0 }, // 「ね」と読まれる
  { surface: "数値", pronunciation: "スウチ", accentType: 1 }, // 「値」を登録すると「かずあたい」と読まれる
  { surface: "重複", pronunciation: "チョウフク", accentType: 0 }, // 「じゅうふく」と読まれる
];

/**
 * 読みの確認表：文にこの言葉があれば、読み（VOICEVOX の kana から記号を除いたもの）に、この読みが同じ数だけなければならない。
 * 長い言葉から順に確かめ、確かめた部分は外す（「改行」「一行」「集計行」を確かめてから、残りの「行」を確かめる）。
 * 読みの長音は VOICEVOX の書き方（「計」→ ケエ）に合わせる
 */
export const READINGS: { surface: string; kana: string }[] = [
  { surface: "集計行", kana: "シュウケエギョウ" },
  { surface: "一行", kana: "イチギョウ" },
  { surface: "改行", kana: "カイギョ" },
  { surface: "数値", kana: "スウチ" },
  { surface: "重複", kana: "チョウフク" },
  { surface: "止めます", kana: "トメマス" },
  { surface: "値", kana: "アタイ" },
  { surface: "行", kana: "ギョウ" },
];
