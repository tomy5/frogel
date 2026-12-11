// 性能計測用の大きな CSV を作る。乱数の種を固定しているので、毎回同じ内容になる。
//
//   node scripts/gen-csv.ts [行数] [出力先] [--columns=列数] [--if-missing]
//   既定：1,000,000行、samples/large/売上_100万行.csv（20列、約184MB。どこで実行してもこの場所に作る）
//   --columns=列数：列の数（既定 20）。20列の並びをくり返し、2回目からは列名に「_2」「_3」…を付ける。
//     出力先を指定しなければ samples/large/売上_{行数}行_{列数}列.csv に作る（npm run gen:wide は 10万行×100列）
//   出力先を指定したときは、実行した場所から見たパス
//   --if-missing：出力先がすでにあれば何もしない
//   UTF-8 で、先頭に BOM を付ける（Excel で開いても文字化けしないように）

import { createWriteStream, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";

const args = process.argv.slice(2);
const ifMissing = args.includes("--if-missing");
const positional = args.filter((a) => !a.startsWith("--"));
const rows = Number(positional[0] ?? 1_000_000);
const columnsArg = args.find((a) => a.startsWith("--columns="));
const columns = columnsArg ? Number(columnsArg.slice("--columns=".length)) : 20;
if (!Number.isInteger(columns) || columns < 1) {
  console.error(`列数が正しくありません：${columnsArg}`);
  process.exit(1);
}
// --columns を付けなければ、前と同じ場所（行数によらず 売上_100万行.csv）
const defaultName = columnsArg ? `売上_${rows}行_${columns}列.csv` : "売上_100万行.csv";
const out = positional[1] ?? fileURLToPath(new URL(`../../samples/large/${defaultName}`, import.meta.url));

if (!Number.isInteger(rows) || rows < 1) {
  console.error(`行数が正しくありません：${positional[0]}`);
  process.exit(1);
}
if (ifMissing && existsSync(out)) {
  console.log(`${out} はすでにあるので作りません`);
  process.exit(0);
}

// mulberry32：小さく速い、種を固定できる乱数
let seed = 20261205;
function random(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
const pad = (n: number, width: number) => String(n).padStart(width, "0");

const branches = ["東京", "大阪", "名古屋", "福岡", "札幌", "仙台", "広島", "那覇"];
const families = ["佐藤", "鈴木", "高橋", "田中", "伊藤", "渡辺", "山本", "中村", "小林", "加藤", "吉田", "山田"];
const givens = ["太郎", "花子", "健", "由美", "大輔", "さくら", "翔", "美咲", "誠", "愛", "拓也", "陽菜"];
const products = [
  ["コピー用紙 A4", "用紙", 480],
  ["ボールペン 黒", "筆記具", 110],
  ["クリアファイル", "ファイル", 35],
  ["ホッチキス", "事務用品", 780],
  ["付箋 75mm", "事務用品", 260],
  ["ノート B5", "用紙", 150],
  ["蛍光ペン 5色", "筆記具", 520],
  ["電卓", "事務機器", 1980],
  ["シュレッダー", "事務機器", 12800],
  ["トナー（黒）", "消耗品", 8900],
] as const;
const statuses = ["完了", "対応中", "未入金", "キャンセル"];
const payments = ["振込", "クレジットカード", "請求書払い", "現金"];
const memos = [
  "",
  "",
  "",
  "急ぎ",
  "午前中に配達",
  '"担当者に確認, 折り返し連絡"',
  '"納品書を同封（""再発行""分）"',
  '"2回に分けて納品\n残りは来週"',
];

function date(dayOffset: number): string {
  const d = new Date(Date.UTC(2024, 0, 1) + dayOffset * 86_400_000);
  return `${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1, 2)}/${pad(d.getUTCDate(), 2)}`;
}

const BASE_HEADER = [
  "ID", "日付", "支店", "担当者", "顧客コード", "商品", "カテゴリ", "単価", "数量", "金額",
  "割引率", "税額", "状態", "支払方法", "納期", "郵便番号", "電話番号", "評価", "メモ", "更新日時",
];

/** 20列の並びをくり返して columns 列にする（2回目からは列名に「_2」「_3」…） */
const groups = Math.ceil(columns / BASE_HEADER.length);
const header = Array.from({ length: groups }, (_, g) => BASE_HEADER.map((h) => (g === 0 ? h : `${h}_${g + 1}`)))
  .flat()
  .slice(0, columns);

function row(i: number): string {
  // 20列のときは前と同じ乱数の使い方にする（計測に使う100万行の CSV を、前と同じ中身に保つため）
  if (columns === BASE_HEADER.length) return group(i).join(",");
  const cells: (string | number)[] = [];
  for (let g = 0; g < groups; g++) cells.push(...group(i));
  return cells.slice(0, columns).join(",");
}

/** 20列ぶんの値 */
function group(i: number): (string | number)[] {
  const [name, category, price] = pick(products);
  const qty = int(1, 500);
  const discount = pick([0, 0, 0, 0.05, 0.1]);
  const amount = Math.round(price * qty * (1 - discount));
  const day = int(0, 1069);
  const rating = random() < 0.2 ? "" : String(int(1, 5));
  return [
    i + 1,
    date(day),
    pick(branches),
    pick(families) + " " + pick(givens),
    "C" + pad(int(1, 99999), 6),
    name,
    category,
    price,
    qty,
    amount,
    discount,
    Math.floor(amount * 0.1),
    pick(statuses),
    pick(payments),
    date(day + int(3, 30)),
    `${pad(int(1, 999), 3)}-${pad(int(0, 9999), 4)}`,
    `0${int(3, 9)}-${pad(int(0, 9999), 4)}-${pad(int(0, 9999), 4)}`,
    rating,
    pick(memos),
    `${date(day)} ${pad(int(8, 19), 2)}:${pad(int(0, 59), 2)}`,
  ];
}

mkdirSync(dirname(out), { recursive: true });
const stream = createWriteStream(out);
const started = performance.now();
// 先頭に BOM を付ける（Excel でダブルクリックして開いても、UTF-8 と分かって文字化けしないように）
stream.write("\uFEFF" + header.join(",") + "\n");
const BATCH = 10_000;
for (let i = 0; i < rows; i += BATCH) {
  const lines: string[] = [];
  for (let j = i; j < Math.min(rows, i + BATCH); j++) lines.push(row(j));
  if (!stream.write(lines.join("\n") + "\n")) await once(stream, "drain");
}
stream.end();
await once(stream, "finish");
const mb = statSync(out).size / 1024 / 1024;
console.log(
  `${out} を作りました：${rows.toLocaleString("ja-JP")}行 × ${header.length}列、${mb.toFixed(1)}MB（${((performance.now() - started) / 1000).toFixed(1)}秒）`,
);
