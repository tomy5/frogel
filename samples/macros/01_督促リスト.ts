import type { Book } from "frogel";

// 「売上」のうち状態が「未入金」の行を、「督促リスト」に期日の早い順で写す。
// 督促リストの前の行は置き換わるので、何度動かしても同じ結果になる
export default function (book: Book): void {
  const sales = book.table("売上");
  const state = sales.column("状態").values();
  const unpaid = sales.rowsWhere((i) => state[i] === "未入金");

  const list = book.table("督促リスト");
  list.replaceRows(sales, unpaid, ["顧客", "金額", "期日", "電話番号"]);
  list.sort([{ column: "期日" }]);
  console.log(`未入金の ${unpaid.length} 件を督促リストに写しました`);
}
