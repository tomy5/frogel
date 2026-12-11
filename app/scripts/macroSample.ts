// マクロを試すサンプル（samples/macros/）の、例のブック（売上.frogel）の中身
//
// .frogel は形式が変わると開けなくなるので、手で作らずここから作る。型定義（frogel.d.ts・book.d.ts）と
// VS Code 用の tsconfig.json・package.json も、npm run macro -- init と同じものをここから作る。
//   作り直す：npm run samples
//   今の版で開けて、型定義がブックと合っていることは tests/unit/macroSample.test.ts が、
//   5つのマクロが思ったとおりに動くことは tests/unit/macro-cli.test.ts が確かめる
// データはすべて架空（会社名・電話番号）

import { Workbook } from "../src/engine/workbook";
import { defaultContext } from "../src/engine/types/values";
import { macroBook } from "../src/macro/api";

export const MACRO_SAMPLE_DIR = "macros";
export const MACRO_SAMPLE_BOOK = "売上.frogel";
/** 手で書いたマクロ（samples/macros/ に置く） */
export const MACRO_SAMPLE_MACROS = ["01_督促リスト.ts", "02_税込を計算.ts", "03_支店別の集計.ts", "04_古い行を消す.ts", "05_電話番号をそろえる.ts"];

/** 売上の行：伝票番号・日付・顧客・支店・金額・状態・期日・電話番号（税込は空のまま。02 のマクロで入れる） */
export const MACRO_SAMPLE_SALES: [string, string, string, string, number, string, string, string][] = [
  ["S-0001", "2024-11-05", "青木商店", "東京", 12000, "入金済み", "2024-12-05", "03-1234-5678"],
  ["S-0002", "2025-01-20", "井上工業", "大阪", 58000, "入金済み", "2025-02-20", "（06）6123-4567"],
  ["S-0003", "2025-03-12", "上田書房", "福岡", 7500, "未入金", "2025-04-12", "092 711 2345"],
  ["S-0004", "2025-06-02", "江藤製作所", "東京", 230000, "入金済み", "2025-07-02", "０３－３２１０－９８７６"],
  ["S-0005", "2025-08-18", "小川食品", "大阪", 18400, "未入金", "2025-09-18", "09012345678"],
  ["S-0006", "2025-10-01", "加藤電機", "福岡", 96000, "入金済み", "2025-10-31", "092-761-0000"],
  ["S-0007", "2025-11-15", "木村薬局", "東京", 4300, "未入金", "2025-12-15", "080 2345 6789"],
  ["S-0008", "2026-01-09", "工藤建設", "大阪", 410000, "入金済み", "2026-02-09", "06-6345-1200"],
  ["S-0009", "2026-03-23", "小林文具", "東京", 15800, "入金済み", "2026-04-23", "(03)5555-0101"],
  ["S-0010", "2026-05-07", "斎藤印刷", "福岡", 33000, "未入金", "2026-06-07", "０９２（７１２）３４５６"],
  ["S-0011", "2026-07-30", "佐々木商会", "東京", 72000, "入金済み", "2026-08-30", "03-6789-0123"],
  ["S-0012", "2026-09-14", "鈴木運輸", "大阪", 125000, "未入金", "2026-10-14", "070-1111-2222"],
  ["S-0013", "2026-10-28", "高橋農園", "福岡", 9800, "入金済み", "2026-11-28", "0927113333"],
  ["S-0014", "2026-11-20", "田中工務店", "東京", 54000, "未入金", "2026-12-20", "03 4444 5555"],
  ["S-0015", "2026-12-05", "中村設計", "大阪", 26500, "未入金", "2027-01-05", "不明"],
];

const BRANCHES = ["東京", "大阪", "福岡"];

/** 例のブック：売上と、マクロが書き込む空の「督促リスト」「支店別」 */
export function buildMacroSampleBook(): Workbook {
  const wb = new Workbook(defaultContext);
  const book = macroBook(wb);
  const sales = book.addTable("売上", [
    { name: "伝票番号", type: "text" },
    { name: "日付", type: "date" },
    { name: "顧客", type: "text" },
    { name: "支店", type: "choice", choices: BRANCHES },
    { name: "金額", type: "currency" },
    { name: "税込", type: "currency" },
    { name: "状態", type: "choice", choices: ["未入金", "入金済み"] },
    { name: "期日", type: "date" },
    { name: "電話番号", type: "text" },
  ]);
  const rows = MACRO_SAMPLE_SALES;
  sales.addRows(rows.length);
  const fill = (name: string, k: number) => sales.column(name).setValues(rows.map((r) => r[k]!));
  ["伝票番号", "日付", "顧客", "支店", "金額"].forEach((name, k) => fill(name, k));
  fill("状態", 5);
  fill("期日", 6);
  fill("電話番号", 7);
  book.addTable("督促リスト", [
    { name: "顧客", type: "text" },
    { name: "金額", type: "currency" },
    { name: "期日", type: "date" },
    { name: "電話番号", type: "text" },
  ]);
  book.addTable("支店別", [
    { name: "支店", type: "choice", choices: BRANCHES },
    { name: "件数", type: "number" },
    { name: "合計", type: "currency" },
  ]);
  wb.history.clear();
  return wb;
}
