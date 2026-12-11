import type { Book } from "frogel";

// 「売上」を支店ごとに集計し、件数と合計を「支店別」に、合計の大きい順で入れる。
// 支店別の前の行は消してから入れるので、何度動かしても同じ結果になる
export default function (book: Book): void {
  const sales = book.table("売上");
  const branches = sales.column("支店").values();
  const amounts = sales.column("金額").values();

  // 支店の型は、選択肢の名前（"東京" | "大阪" | "福岡"）。空（null）は数えない
  type Branch = Exclude<(typeof branches)[number], null | undefined>;
  const totals = new Map<Branch, { count: number; sum: number }>();
  for (let i = 0; i < sales.rowCount; i++) {
    const branch = branches[i];
    if (branch === null || branch === undefined) continue;
    const total = totals.get(branch) ?? { count: 0, sum: 0 };
    total.count += 1;
    total.sum += amounts[i] ?? 0;
    totals.set(branch, total);
  }

  const out = book.table("支店別");
  out.deleteRows(out.rowsWhere(() => true));
  out.addRows(totals.size);
  const names = [...totals.keys()];
  out.column("支店").setValues(names);
  out.column("件数").setValues(names.map((name) => totals.get(name)!.count));
  out.column("合計").setValues(names.map((name) => totals.get(name)!.sum));
  out.sort([{ column: "合計", direction: "desc" }]);
  console.log(`${names.length} つの支店を集計しました`);
}
