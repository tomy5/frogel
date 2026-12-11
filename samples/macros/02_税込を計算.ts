import type { Book } from "frogel";

// 「売上」の金額から税込の金額（1円未満は切り捨て）を計算して、「税込」の列に値として入れる。
// 金額から決まる値は、ふつうは計算列（数式 [金額] * 1.1）で持つ。マクロで値として入れるのは、
// 請求書を出したときの金額を、あとで税率を変えても変わらないように残したいときなど
const TAX_PERCENT = 10;

export default function (book: Book): void {
  const sales = book.table("売上");
  const amounts = sales.column("金額").values();
  // 1.1 を掛けると小数の誤差（1100.0000000000002 など）が出るので、先に整数で掛けてから割る
  const taxIncluded = amounts.map((amount) => (amount === null ? null : Math.floor((amount * (100 + TAX_PERCENT)) / 100)));
  sales.column("税込").setValues(taxIncluded);
  console.log(`${sales.rowCount} 行の税込の金額を入れました（税率 ${TAX_PERCENT}%）`);
}
