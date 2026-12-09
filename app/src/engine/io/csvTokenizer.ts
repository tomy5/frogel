// CSV・TSV の字句解析（RFC 4180 準拠＋よくある崩れへの寛容さ）。区切り文字はカンマかタブ。
// 文字列を分割して受け取り、項目ごとに sink を呼ぶ。行の配列は作らない。
// 引用符のない項目と、"" を含まない引用符付きの項目は、元の文字列の範囲（start, end）で渡し、
// 部分文字列を作るかどうかは受け取る側に任せる。

import { msg } from "../../shared/i18n";

export interface CsvSink {
  /** col 番目の項目。値は text.slice(start, end) */
  field(col: number, text: string, start: number, end: number): void;
  /** 行の終わり。fieldCount はその行の項目数。blank は何も書かれていない行（空行）か */
  endRow(fieldCount: number, blank: boolean): void;
}

export class CsvSyntaxError extends Error {
  constructor(
    message: string,
    /** 問題のあったレコードの番号（0 = 見出し行） */
    readonly record: number,
  ) {
    super(message);
  }
}

const QUOTE = 0x22;
/** 区切り文字。CSV はカンマ、TSV はタブ */
export type Delimiter = "," | "\t";
const CR = 0x0d;
const LF = 0x0a;

export class CsvTokenizer {
  private leftover = "";
  private col = 0;
  private record = 0;
  /** 直前のチャンクが CR で終わったので、次のチャンク先頭の LF を読み飛ばす */
  private skipLeadingLf = false;
  /** 直前のチャンクが区切り文字で終わり、次の項目がまだ始まっていない */
  private afterComma = false;
  /** 今の行に、引用符付きの項目か空でない項目があったか */
  private rowHasContent = false;

  private readonly sep: number;

  constructor(
    private readonly sink: CsvSink,
    delimiter: Delimiter = ",",
  ) {
    this.sep = delimiter.charCodeAt(0);
  }

  push(chunk: string): void {
    this.parse(this.leftover + chunk, false);
  }

  end(): void {
    this.parse(this.leftover, true);
    this.leftover = "";
  }

  private endRow(): void {
    this.sink.endRow(this.col + 1, this.col === 0 && !this.rowHasContent);
    this.col = 0;
    this.rowHasContent = false;
    this.record++;
  }

  private parse(buf: string, eof: boolean): void {
    const n = buf.length;
    const SEP = this.sep;
    let i = 0;
    if (this.skipLeadingLf) {
      if (n === 0 && !eof) return;
      this.skipLeadingLf = false;
      if (buf.charCodeAt(0) === LF) i = 1;
    }
    if (i >= n) {
      if (eof && this.afterComma) {
        this.sink.field(this.col, buf, i, i);
        this.endRow();
        this.afterComma = false;
      }
      this.leftover = "";
      return;
    }
    this.afterComma = false;

    while (i < n) {
      const fieldStart = i;
      if (buf.charCodeAt(i) === QUOTE) {
        let j = i + 1;
        let escaped = false;
        let close = -1;
        for (;;) {
          const q = buf.indexOf('"', j);
          if (q === -1) {
            if (eof) throw new CsvSyntaxError(msg.io.unclosedQuote, this.record);
            this.leftover = buf.slice(fieldStart);
            return;
          }
          if (q + 1 >= n && !eof) {
            // 次の文字が "（エスケープ）か区切りかは、次のチャンクを見ないと決まらない
            this.leftover = buf.slice(fieldStart);
            return;
          }
          if (buf.charCodeAt(q + 1) === QUOTE) {
            escaped = true;
            j = q + 2;
            continue;
          }
          close = q;
          break;
        }
        this.rowHasContent = true;
        if (escaped) {
          const value = buf.slice(i + 1, close).replaceAll('""', '"');
          this.sink.field(this.col, value, 0, value.length);
        } else {
          this.sink.field(this.col, buf, i + 1, close);
        }
        i = close + 1;
        if (i < n) {
          const c = buf.charCodeAt(i);
          if (c !== SEP && c !== CR && c !== LF) {
            throw new CsvSyntaxError(msg.io.textAfterQuote, this.record);
          }
        }
      } else {
        let j = i;
        while (j < n) {
          const c = buf.charCodeAt(j);
          if (c === SEP || c === CR || c === LF) break;
          j++;
        }
        if (j === n && !eof) {
          this.leftover = buf.slice(fieldStart);
          return;
        }
        if (j > i) this.rowHasContent = true;
        this.sink.field(this.col, buf, i, j);
        i = j;
      }

      if (i >= n) {
        // eof で、最後の行に改行がない
        this.endRow();
        break;
      }
      const c = buf.charCodeAt(i);
      if (c === SEP) {
        this.col++;
        i++;
        if (i >= n) {
          if (eof) {
            this.sink.field(this.col, buf, i, i);
            this.endRow();
          } else {
            this.afterComma = true;
          }
        }
      } else if (c === CR) {
        this.endRow();
        i++;
        if (i < n) {
          if (buf.charCodeAt(i) === LF) i++;
        } else if (!eof) {
          this.skipLeadingLf = true;
        }
      } else {
        this.endRow();
        i++;
      }
    }
    this.leftover = "";
  }
}
