// ヘルプの「数式の書き方」に載せる中身。画面側（HelpDialogs）が使う。
// 使える関数がすべて載っていること、例の結果が本当にそうなることは、src/engine/formula/guide.test.ts で確かめる
// （関数を足したら、ここにも足す。足し忘れるとテストが落ちる）。

/** 例で使う行（ヘルプの初めに表で出す）。名前・型・値 */
export const GUIDE_SAMPLE_ROW: readonly { name: string; type: "text" | "number" | "currency" | "date" | "datetime" | "boolean"; value: string }[] = [
  { name: "商品", type: "text", value: "りんごジュース" },
  { name: "コード", type: "text", value: "ab-012" },
  { name: "単価", type: "currency", value: "980" },
  { name: "数量", type: "number", value: "3" },
  { name: "日付", type: "date", value: "2026-12-09" },
  { name: "納期", type: "date", value: "2026-12-20" },
  { name: "受付", type: "datetime", value: "2026-12-09 09:30:15" },
  { name: "支払済", type: "boolean", value: "FALSE" },
  { name: "備考", type: "text", value: "" },
];

/** 1つの項目。example を GUIDE_SAMPLE_ROW の行で計算すると result になる（TODAY() の今日は 2026-12-09 とする） */
export type GuideEntry = {
  /** 関数名（演算子なら記号） */
  name: string;
  /** 書き方 */
  usage: string;
  description: string;
  example: string;
  /** 例の結果（画面に出す形。通貨は ¥ と桁区切りを付ける。空なら "（空）"） */
  result: string;
};

export type GuideGroup = { title: string; entries: GuideEntry[] };

export const GUIDE_OPERATORS: GuideGroup = {
  title: "計算の記号",
  entries: [
    { name: "+ - * /", usage: "値 + 値", description: "足す・引く・掛ける・割る", example: "[単価] * [数量]", result: "¥2,940" },
    { name: "^", usage: "値 ^ 値", description: "べき乗", example: "[数量] ^ 2", result: "9" },
    { name: "&", usage: "値 & 値", description: "文字をつなぐ。空の値は何もない文字としてつなぐ", example: '[商品] & "×" & [数量]', result: "りんごジュース×3" },
    { name: "= <>", usage: "値 = 値", description: "等しい・等しくない。空どうしは等しい", example: '[備考] = ""', result: "TRUE" },
    { name: "< <= > >=", usage: "値 < 値", description: "大小を比べる", example: "[単価] >= 1000", result: "FALSE" },
    { name: "AND OR NOT", usage: "条件 AND 条件", description: "かつ・または・でない", example: "[数量] > 0 AND NOT [支払済]", result: "TRUE" },
    { name: "日付 ± 数", usage: "日付 + 日数", description: "日数を足す・引く。日付 − 日付は日数", example: "[納期] - [日付]", result: "11" },
  ],
};

export const GUIDE_FUNCTIONS: readonly GuideGroup[] = [
  {
    title: "条件",
    entries: [
      { name: "IF", usage: "IF(条件, 当てはまるとき, 当てはまらないとき)", description: "条件で値を分ける。3つ目を省くと、当てはまらないときは空", example: 'IF([数量] >= 10, "大口", "小口")', result: "小口" },
      { name: "IFS", usage: "IFS(条件1, 値1, 条件2, 値2, …)", description: "前から順に確かめ、最初に当てはまった条件の値。最後に TRUE を置くと「どれでもないとき」になる", example: 'IFS([数量] >= 10, "大", [数量] >= 3, "中", TRUE, "小")', result: "中" },
      { name: "AND", usage: "AND(条件1, 条件2, …)", description: "すべて当てはまれば TRUE", example: "AND([数量] > 0, [単価] < 1000)", result: "TRUE" },
      { name: "OR", usage: "OR(条件1, 条件2, …)", description: "どれか1つでも当てはまれば TRUE", example: '[数量] = 0 OR [備考] = "至急"', result: "FALSE" },
      { name: "NOT", usage: "NOT(条件)", description: "TRUE と FALSE を逆にする", example: "NOT([支払済])", result: "TRUE" },
      { name: "ISBLANK", usage: "ISBLANK(値)", description: "空なら TRUE", example: "ISBLANK([備考])", result: "TRUE" },
      { name: "IFBLANK", usage: "IFBLANK(値, 空のときの値)", description: "空なら代わりの値、空でなければその値", example: 'IFBLANK([備考], "なし")', result: "なし" },
    ],
  },
  {
    title: "数",
    entries: [
      { name: "ROUND", usage: "ROUND(数, 小数の桁数)", description: "四捨五入する。桁数を -1 にすると10の位に丸める", example: "ROUND([単価] * 1.1, 0)", result: "¥1,078" },
      { name: "FLOOR", usage: "FLOOR(数, 単位)", description: "単位の倍数に切り捨てる（単位を省くと 1）", example: "FLOOR([単価], 100)", result: "¥900" },
      { name: "CEILING", usage: "CEILING(数, 単位)", description: "単位の倍数に切り上げる（単位を省くと 1）", example: "CEILING([単価], 100)", result: "¥1,000" },
      { name: "ABS", usage: "ABS(数)", description: "絶対値（マイナスを取る）", example: "ABS([数量] - 10)", result: "7" },
      { name: "MIN", usage: "MIN(値1, 値2, …)", description: "いちばん小さい値（その行の中で比べる）。MIN([数量]) のように1つだけ書くと、列全体の最小（集計。下の「集計」と同じく条件も書ける）", example: "MIN([数量], 2)", result: "2" },
      { name: "SQRT", usage: "SQRT(数)", description: "平方根（[数] ^ 0.5 と同じ）。マイナスの数には使えない", example: "SQRT([数量])", result: "1.7320508076" },
      { name: "PI", usage: "PI()", description: "円周率（3.1415926536）。半径から円の面積なら PI() * [半径] ^ 2", example: "PI() * [数量] ^ 2", result: "28.2743338823" },
      { name: "EXP", usage: "EXP(数)", description: "e（ネイピア数）の何乗か。EXP(1) が e（2.7182818285）", example: "EXP(1)", result: "2.7182818285" },
      { name: "LN", usage: "LN(数)", description: "自然対数（e を底とする対数）。0 以下の数には使えない", example: "LN(EXP(2))", result: "2" },
      { name: "MOD", usage: "MOD(数, 割る数)", description: "割った余り（符号は割る数に合わせる）", example: "MOD([数量], 2)", result: "1" },
      { name: "MAX", usage: "MAX(値1, 値2, …)", description: "いちばん大きい値（その行の中で比べる）。MAX([日付]) のように1つだけ書くと、列全体の最大（集計）", example: "MAX([日付], [納期])", result: "2026-12-20" },
    ],
  },
  {
    title: "文字",
    entries: [
      { name: "LEN", usage: "LEN(テキスト)", description: "文字数", example: "LEN([商品])", result: "7" },
      { name: "LEFT", usage: "LEFT(テキスト, 文字数)", description: "左から何文字か取り出す（文字数を省くと 1）", example: "LEFT([商品], 3)", result: "りんご" },
      { name: "RIGHT", usage: "RIGHT(テキスト, 文字数)", description: "右から何文字か取り出す（文字数を省くと 1）", example: "RIGHT([商品], 4)", result: "ジュース" },
      { name: "MID", usage: "MID(テキスト, 何文字目から, 文字数)", description: "途中から何文字か取り出す", example: "MID([商品], 4, 2)", result: "ジュ" },
      { name: "UPPER", usage: "UPPER(テキスト)", description: "英字を大文字にする", example: "UPPER([コード])", result: "AB-012" },
      { name: "LOWER", usage: "LOWER(テキスト)", description: "英字を小文字にする", example: 'LOWER("ABC")', result: "abc" },
      { name: "TRIM", usage: "TRIM(テキスト)", description: "前後の空白を取り、続いた空白を1つにする", example: 'TRIM("  りんご  ")', result: "りんご" },
      { name: "CONTAINS", usage: "CONTAINS(テキスト, 探す文字)", description: "探す文字が含まれていれば TRUE（大文字と小文字は区別する）", example: 'CONTAINS([商品], "ジュース")', result: "TRUE" },
      { name: "REPLACE", usage: "REPLACE(テキスト, 探す文字, 置き換える文字)", description: '探す文字をすべて置き換える。"" に置き換えると消える。改行は \\n、タブは \\t と書く（\\n は Windows の改行にも当たる）', example: 'REPLACE([コード], "-", "")', result: "ab012" },
      { name: "TEXT", usage: 'TEXT(値, "形")', description: '数や日付を、決めた形の文字にする。形は列の書式と同じ（日付は "yyyy-MM-dd"・"yyyy-MM"・"yyyy" など、数は "0.00"・"#,##0"・"0%" など）', example: 'TEXT([日付], "yyyy-MM")', result: "2026-12" },
    ],
  },
  {
    title: "日付",
    entries: [
      { name: "TODAY", usage: "TODAY()", description: "今日の日付（ブックを開いたときと、表を変えたときに新しくなる）", example: "TODAY()", result: "2026-12-09" },
      { name: "YEAR", usage: "YEAR(日付)", description: "年", example: "YEAR([日付])", result: "2026" },
      { name: "MONTH", usage: "MONTH(日付)", description: "月", example: "MONTH([日付])", result: "12" },
      { name: "DAY", usage: "DAY(日付)", description: "日", example: "DAY([日付])", result: "9" },
      { name: "DATE", usage: "DATE(年, 月, 日)", description: "年・月・日の数から日付を作る", example: "DATE(YEAR([日付]), MONTH([日付]), 1)", result: "2026-12-01" },
      { name: "WEEKDAY", usage: "WEEKDAY(日付)", description: "曜日の番号。月曜が 1、日曜が 7（ISO と同じ）", example: "WEEKDAY([日付])", result: "3" },
      { name: "HOUR", usage: "HOUR(日時)", description: "時（0〜23）", example: "HOUR([受付])", result: "9" },
      { name: "MINUTE", usage: "MINUTE(日時)", description: "分", example: "MINUTE([受付])", result: "30" },
      { name: "SECOND", usage: "SECOND(日時)", description: "秒", example: "SECOND([受付])", result: "15" },
      { name: "DATEADD", usage: 'DATEADD(日付, 足す数, "単位")', description: '日付に足す。単位は "year"・"month"・"day"（日時なら "hour"・"minute"・"second" も）。月末は月末にそろえる', example: 'DATEADD([日付], 1, "month")', result: "2027-01-09" },
      { name: "DATEDIFF", usage: 'DATEDIFF(始め, 終わり, "単位")', description: "終わり − 始め を単位で数える。単位は DATEADD と同じ", example: 'DATEDIFF([日付], [納期], "day")', result: "11" },
    ],
  },
  {
    title: "集計（列全体を1つの値にまとめる）",
    entries: [
      { name: "SUM", usage: "SUM(値[, 条件])", description: "合計。条件を書くと、条件に合う行だけ。空の値は飛ばす", example: "[単価] / SUM([単価])", result: "1" },
      { name: "AVERAGE", usage: "AVERAGE(値[, 条件])", description: "平均（空の値は数えない）", example: "AVERAGE([単価] * [数量])", result: "¥2,940" },
      { name: "MEDIAN", usage: "MEDIAN(値[, 条件])", description: "中央値（数・日付）", example: "MEDIAN([数量])", result: "3" },
      { name: "COUNT", usage: "COUNT(値[, 条件])", description: "空でない行の数。条件（真偽）だけを書くと、条件に合う行の数", example: "COUNT([数量] >= 3)", result: "1" },
    ],
  },
];
