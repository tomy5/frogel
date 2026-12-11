// 計算列（数式）を試すサンプル（samples/frogel/15_数式.frogel）の中身
//
// .frogel は形式が変わると開けなくなるので、手で作らずここから作る。
//   作り直す：npm run samples
//   今の版で開けて、計算できない行がわざと入れた行だけであることは tests/unit/formulaSample.test.ts が確かめる
// データはすべて架空（メールは example.com）

import type { ColumnType } from "../src/shared/schema";

export type SampleColumn = { name: string; type: ColumnType; width?: number};
export type SampleFormula = { name: string; formula: string; width?: number; errors: number };
export type SampleTable = { name: string; columns: SampleColumn[]; rows: string[][]; formulas: SampleFormula[] };

export const FORMULA_SAMPLE_FILE = "15_数式.frogel";

export const FORMULA_SAMPLE: SampleTable[] = [
  {
    name: "見積の明細",
    columns: [
      { name: "品名", type: "text", width: 200 },
      { name: "単価", type: "currency" },
      { name: "数量", type: "number", width: 70 },
      { name: "税率", type: "number", width: 70 },
      { name: "注文日", type: "date" },
      { name: "納期", type: "date" },
    ],
    rows: [
      ["コピー用紙 A4 500枚", "480", "20", "0.1", "2026-12-01", "2026-12-04"],
      ["ボールペン 黒 10本", "650", "5", "0.1", "2026-12-01", "2026-12-04"],
      ["クリアファイル 100枚", "1280", "3", "0.1", "2026-12-02", "2026-12-07"],
      ["ホワイトボード 900×600", "8900", "1", "0.1", "2026-12-02", "2026-12-16"],
      ["付箋 75mm 20冊", "1150", "4", "0.1", "2026-12-03", "2026-12-07"],
      ["インスタントコーヒー 2kg", "3980", "2", "0.08", "2026-12-03", "2026-12-05"],
      ["ミネラルウォーター 500ml 24本", "1680", "12", "0.08", "2026-12-04", "2026-12-08"],
      ["プリンターのトナー（取り寄せ）", "", "2", "0.1", "2026-12-04", "2027-01-15"],
      ["電卓 12桁", "2480", "6", "0.1", "2026-12-05", "2026-12-09"],
      ["会議用の机 1800×900", "38500", "2", "0.1", "2026-12-07", "2026-12-25"],
      ["のど飴 80g", "298", "30", "0.08", "2026-12-08", "2026-12-10"],
      ["延長コード 3m", "1580", "8", "0.1", "2026-12-08", "2026-12-11"],
    ],
    formulas: [
      // 単価が空の行（取り寄せ）は計算できず、赤い三角が付く
      { name: "小計", formula: "[単価] * [数量]", errors: 1 },
      { name: "税込", formula: "ROUND([単価] * [数量] * (1 + [税率]), 0)", errors: 1 },
      { name: "納期までの日数", formula: 'DATEDIFF([注文日], [納期], "day")', width: 110, errors: 0 },
      { name: "区分", formula: 'IF([数量] >= 10, "大口", "")', width: 70, errors: 0 },
    ],
  },
  {
    name: "在庫",
    columns: [
      { name: "商品コード", type: "text", width: 100 },
      { name: "商品名", type: "text", width: 180 },
      { name: "在庫数", type: "number", width: 80 },
      { name: "発注点", type: "number", width: 80 },
      { name: "1日の出荷数", type: "number", width: 100 },
      { name: "入荷予定日", type: "date" },
    ],
    rows: [
      ["0012", "コピー用紙 A4", "320", "200", "45", ""],
      ["0013", "コピー用紙 A3", "40", "50", "6", "2026-12-14"],
      ["0101", "ボールペン 黒", "1200", "300", "80", ""],
      ["0102", "ボールペン 赤", "150", "200", "20", "2026-12-12"],
      ["0205", "クリアファイル", "860", "400", "55", ""],
      ["0310", "付箋 75mm", "90", "120", "15", "2026-12-11"],
      ["0311", "付箋 50mm", "240", "120", "12", ""],
      ["0420", "電卓 12桁", "18", "10", "1", ""],
      ["0421", "電卓 10桁", "5", "10", "0", "2026-12-20"],
      ["0530", "延長コード 3m", "64", "30", "4", ""],
      ["0531", "延長コード 5m", "12", "20", "2", "2026-12-18"],
      ["0600", "ホワイトボード用マーカー", "75", "60", "9", ""],
    ],
    formulas: [
      { name: "判定", formula: 'IF([在庫数] < [発注点], "要発注", "")', width: 80, errors: 0 },
      { name: "不足数", formula: "MAX([発注点] - [在庫数], 0)", width: 80, errors: 0 },
      // 出荷が 0 の行（電卓 10桁）は 0 で割るので計算できない
      { name: "何日分あるか", formula: "ROUND([在庫数] / [1日の出荷数], 1)", width: 110, errors: 1 },
      { name: "入荷まで", formula: 'IF(ISBLANK([入荷予定日]), "未定", DATEDIFF(TODAY(), [入荷予定日], "day") & "日")', width: 90, errors: 0 },
    ],
  },
  {
    name: "社員名簿",
    columns: [
      { name: "社員番号", type: "text", width: 80 },
      { name: "氏名", type: "text", width: 110 },
      { name: "部署", type: "choice", width: 90 },
      { name: "入社日", type: "date" },
      { name: "メール", type: "text", width: 220 },
    ],
    rows: [
      ["0001", "山田 太郎", "営業", "2008-04-01", "t.yamada@example.com"],
      ["0002", "佐藤 花子", "総務", "2012-04-01", "h.sato@example.com"],
      ["0005", "鈴木 一郎", "開発", "2015-10-01", "i.suzuki@example.com"],
      ["0008", "高橋 美咲", "営業", "2018-04-01", "m.takahashi@example.com"],
      ["0013", "田中 健", "開発", "2019-07-16", "k.tanaka@example.com"],
      ["0021", "伊藤 さくら", "経理", "2020-04-01", "s.ito@example.com"],
      ["0034", "渡辺 大輔", "開発", "2021-01-12", "d.watanabe@example.com"],
      ["0055", "中村 葵", "総務", "2023-04-01", "a.nakamura@example.com"],
      ["0089", "小林 翔", "営業", "2024-09-02", "s.kobayashi@example.com"],
      ["0144", "加藤 結衣", "経理", "2025-04-01", "y.kato@example.com"],
      ["0233", "Emily Clark", "開発", "2026-11-04", "e.clark@example.com"],
      ["0377", "吉田 蓮", "営業", "", "r.yoshida@example.com"],
    ],
    formulas: [
      // 入社日が空の行（入社の手続き中）は計算できない
      { name: "勤続年数", formula: 'DATEDIFF([入社日], TODAY(), "year")', width: 80, errors: 1 },
      { name: "入社年", formula: "YEAR([入社日])", width: 70, errors: 1 },
      { name: "社員コード", formula: '"E-" & [社員番号]', width: 90, errors: 0 },
      { name: "表示名", formula: '[氏名] & "（" & [部署] & "）"', width: 150, errors: 0 },
      { name: "アカウント", formula: 'UPPER(REPLACE([メール], "@example.com", ""))', width: 130, errors: 0 },
    ],
  },
  {
    // ほかのテーブルから引く（LOOKUP・EXISTS）。在庫と社員名簿を使うので、その2つより後ろに置く
    name: "受注",
    columns: [
      { name: "受注番号", type: "text", width: 90 },
      { name: "受注日", type: "date" },
      { name: "商品コード", type: "text", width: 100 },
      { name: "数量", type: "number", width: 70 },
      { name: "担当", type: "text", width: 70 },
    ],
    rows: [
      ["J-1001", "2026-12-01", "0012", "30", "0001"],
      ["J-1002", "2026-12-01", "0102", "200", "0008"],
      ["J-1003", "2026-12-02", "0310", "20", "0005"],
      ["J-1004", "2026-12-03", "0420", "2", "0089"],
      ["J-1005", "2026-12-04", "0999", "5", "0001"],
      ["J-1006", "2026-12-04", "0531", "15", "0400"],
      ["J-1007", "2026-12-05", "0205", "100", "0034"],
      ["J-1008", "2026-12-08", "0013", "60", "0008"],
    ],
    formulas: [
      // 5行目の商品コード 0999 は在庫にないので計算できない
      { name: "商品名", formula: "LOOKUP([商品コード], 在庫[商品コード], 在庫[商品名])", width: 160, errors: 1 },
      { name: "在庫で足りるか", formula: "LOOKUP([商品コード], 在庫[商品コード], 在庫[在庫数], 0) >= [数量]", width: 110, errors: 0 },
      // 6行目の担当 0400 は社員名簿にないので「（未登録）」
      { name: "担当者", formula: 'LOOKUP([担当], 社員名簿[社員番号], 社員名簿[氏名], "（未登録）")', width: 110, errors: 0 },
      { name: "担当を確認", formula: "EXISTS([担当], 社員名簿[社員番号])", width: 90, errors: 0 },
    ],
  },
];
