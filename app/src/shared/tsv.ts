// クリップボード用のタブ区切りテキスト（Excel・Google スプレッドシートと同じ形式）。
// タブ・改行・引用符を含む値は "…" で囲み、中の " は "" にする。

function needsQuote(value: string): boolean {
  return /[\t\r\n"]/.test(value);
}

/**
 * 行と列の値をタブ区切りテキストにする。末尾には改行を付けない。
 * ただし最後の行が空のセル1つだけなら、改行を1つ足す（貼り付ける側は末尾の改行を無視するので、足さないとその行が抜ける）
 */
export function toTsv(rows: readonly (readonly string[])[]): string {
  const text = rows
    .map((row) => row.map((v) => (needsQuote(v) ? `"${v.replaceAll('"', '""')}"` : v)).join("\t"))
    .join("\n");
  const last = rows.at(-1);
  return last?.length === 1 && last[0] === "" ? `${text}\n` : text;
}

/** タブ区切りテキストを行と列に分ける。末尾の改行は無視する */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;
  const n = text.length;
  if (n === 0) return [];
  for (;;) {
    let value = "";
    if (text[i] === '"') {
      // 引用符で囲んだ値。閉じ引用符のあとに区切りが来なければ、ただの文字として扱う
      let j = i + 1;
      let buf = "";
      let closed = false;
      while (j < n) {
        const q = text.indexOf('"', j);
        if (q === -1) break;
        buf += text.slice(j, q);
        if (text[q + 1] === '"') {
          buf += '"';
          j = q + 2;
          continue;
        }
        const next = text[q + 1];
        if (next === undefined || next === "\t" || next === "\n" || next === "\r") {
          closed = true;
          value = buf;
          i = q + 1;
        }
        break;
      }
      if (!closed) {
        const end = nextDelimiter(text, i);
        value = text.slice(i, end);
        i = end;
      }
    } else {
      const end = nextDelimiter(text, i);
      value = text.slice(i, end);
      i = end;
    }
    row.push(value);
    if (i >= n) {
      rows.push(row);
      break;
    }
    const c = text[i];
    if (c === "\t") {
      i++;
      continue;
    }
    // 改行
    rows.push(row);
    row = [];
    i += c === "\r" && text[i + 1] === "\n" ? 2 : 1;
    if (i >= n) break;
  }
  return rows;
}

function nextDelimiter(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === "\t" || c === "\n" || c === "\r") return i;
  }
  return text.length;
}

/**
 * タブ区切りテキストの行と列を入れ替える（行と列を入れ替えた表示でコピーしたとき、見えているとおりの並びにする）。
 * 短い行は空の値で埋める
 */
export function transposeTsv(text: string): string {
  const rows = parseTsv(text);
  const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
  const out: string[][] = [];
  for (let c = 0; c < width; c++) out.push(rows.map((r) => r[c] ?? ""));
  return toTsv(out);
}
