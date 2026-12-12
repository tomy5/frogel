// 紹介動画（日本語版）のナレーション。字幕（intro.spec.ts の CAPTIONS.ja）と同じ鍵で、耳で聞きやすい言い方にした文。
// 字幕は機能の説明、声は「対応費用を出す」「担当ごとに見る」のような、操作の目的と画面の見どころを話す（2026-12-12。GitHub の Issue #12）。
// scripts/video.ts が VOICEVOX（手元で起動しているエンジン）でこの文を読み上げた音声を作り、台本はその長さだけ待つ。
// 英字や記号はうまく読めないので、読み方で書く（Frogel → フローゲル、⌘Enter → コマンドとエンター）。
// 読み違える言葉は、文を仮名に書き換えず、VOICEVOX のユーザー辞書に読みを登録して直す（DICTIONARY。文は字幕と同じ漢字のまま）。
// 一括で仮名に置き換えると「数値」が「数あたい」になるような事故が起きたため（2026-12-10）。
// 撮る前に scripts/video.ts が辞書を登録し、すべての文の読みを READINGS で確かめ、合わなければ止める

/** 声：VOICEVOX の春日部つむぎ（ノーマル）。動画の最後と紹介ページに「VOICEVOX:春日部つむぎ」と書く（利用規約の条件） */
export const SPEAKER = 8;
export const CREDIT = "VOICEVOX:春日部つむぎ";
/** 読む速さと抑揚（1 が VOICEVOX のふつう） */
export const SPEED = 1.045;
export const INTONATION = 1.05;

export const NARRATION = {
  title: "データを壊さない、読みやすい表計算アプリ、フローゲルです。",
  types: "まずは、列の型から。",
  typeIcons: "見出しの横のマークを押すと、列の型を変えられます。",
  typeNumber: "ここは、時間を数字で入れる列です。「30分」、と打つと？",
  typeStop: "入りません。単位がついていますね。合計が合わなくなる前に、理由を示して、止めます。",
  formula: "では、対応費用を出しましょう。",
  formulaHow: "列の名前を使って、時間を六十で割り、時給の三千円を掛けます。",
  formulaDone: "一度書けば、すべての行に。あとから行を足しても、式はそのまま使えます。",
  constant: "時給が変わったら？",
  constantHow: "左の定数に、時給という名前で登録します。",
  constantUse: "さっきの三千を、波かっこで囲んだ時給に変えましょう。",
  constantChange: "これで、時給を一か所直すだけで、費用がまとめて変わります。",
  summary: "合計はどうでしょう。",
  summaryHow: "表のいちばん下に注目してください。費用は合計、時間は平均と、列ごとに選べます。",
  summaryFilter: "担当者で絞り込んでみましょう。表の下にある、合計に注目です。選んだ人の分だけに、変わります。",
  repeats: "担当ごとに見るなら？",
  repeatsHow: "右クリックして、上と同じ値を隠します。",
  repeatsMore: "すっきりしましたね。隠れた名前も、ちゃんと残っています。",
  repeatsSelect: "セルを選ぶと、このとおり。並べ替えもできます。",
  panel: "長いお問い合わせは、右側で読みましょう。",
  panelRead: "セルを選ぶと、右のパネルに全文が出ます。改行もそのままです。",
  panelEdit: "ここで続きを書き足して、コマンドキーを押しながら、エンターで確定します。",
  decode: "このリンク、読めますか？",
  decodeBefore: "日本語のアドレスが、記号と英数字ばかりになること、ありますよね。",
  decodeAfter: "右クリックで、デコード。日本語で読めるようになりました。",
  move: "列の移動も簡単です。",
  moveHow: "列を選んで、見出しをドラッグ。よく見る項目を、左端に持ってきました。",
  transpose: "それでも、横に長いときは？",
  transposeHow: "縦と横を入れ替えて、一件ずつ読めます。",
  transposeNote: "もう一度押せば、元どおり。データは変わりません。",
  end: "フローゲルは無料です。ブラウザで、ぜひお試しください。",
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
  { surface: "フローゲル", kana: "フロオゲル" },
  { surface: "30分", kana: "サンジュップン" },
  { surface: "集計行", kana: "シュウケエギョウ" },
  { surface: "一行", kana: "イチギョウ" },
  { surface: "改行", kana: "カイギョ" },
  { surface: "数値", kana: "スウチ" },
  { surface: "重複", kana: "チョウフク" },
  { surface: "止めます", kana: "トメマス" },
  { surface: "値", kana: "アタイ" },
  { surface: "行", kana: "ギョウ" },
];
