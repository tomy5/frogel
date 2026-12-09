// xlsx の中の XML を読むための、小さな XML の読み取り（ライブラリは使わない）。
// 中身を少しずつ渡せるので、100万行のシート（数百MB の XML）でも1つの文字列にまとめずに読める。
// 扱うのは要素の始まり・終わりと文字だけ。名前空間の接頭辞（x:row の x:）は外して、要素の名前だけを渡す。

import { msg } from "../../shared/i18n";

export interface XmlHandler {
  /** 要素の始まり。attrs は属性の部分の文字列（attr() で値を取り出す）。selfClosing は <c/> の形 */
  open(name: string, attrs: string, selfClosing: boolean): void;
  close(name: string): void;
  /** 要素のあいだの文字（&amp; などは直したあと） */
  text(text: string): void;
}

export class XmlError extends Error {}

export class XmlScanner {
  private buffer = "";

  constructor(private readonly handler: XmlHandler) {}

  push(chunk: string): void {
    this.buffer = this.buffer.length === 0 ? chunk : this.buffer + chunk;
    this.scan();
  }

  end(): void {
    this.scan();
    if (this.buffer.trim() !== "") throw new XmlError(msg.io.xmlUnfinished);
  }

  private scan(): void {
    const s = this.buffer;
    const h = this.handler;
    let pos = 0;
    for (;;) {
      const lt = s.indexOf("<", pos);
      if (lt < 0) break;
      if (lt > pos) h.text(decodeXml(s.slice(pos, lt)));
      pos = lt;
      const next = s.charCodeAt(lt + 1);
      if (next === 0x3f /* ? */) {
        const close = s.indexOf("?>", lt + 2);
        if (close < 0) break;
        pos = close + 2;
        continue;
      }
      if (next === 0x21 /* ! */) {
        if (s.startsWith("<!--", lt)) {
          const close = s.indexOf("-->", lt + 4);
          if (close < 0) break;
          pos = close + 3;
        } else if (s.startsWith("<![CDATA[", lt)) {
          const close = s.indexOf("]]>", lt + 9);
          if (close < 0) break;
          h.text(s.slice(lt + 9, close));
          pos = close + 3;
        } else {
          const close = s.indexOf(">", lt + 2);
          if (close < 0) break;
          pos = close + 1;
        }
        continue;
      }
      const gt = s.indexOf(">", lt + 1);
      if (gt < 0) break;
      if (next === 0x2f /* / */) {
        h.close(localName(s.slice(lt + 2, gt).trim()));
      } else {
        const selfClosing = s.charCodeAt(gt - 1) === 0x2f;
        const inner = s.slice(lt + 1, selfClosing ? gt - 1 : gt);
        let nameEnd = 0;
        while (nameEnd < inner.length && !isSpace(inner.charCodeAt(nameEnd))) nameEnd++;
        const name = localName(inner.slice(0, nameEnd));
        const attrs = inner.slice(nameEnd);
        h.open(name, attrs, selfClosing);
        if (selfClosing) h.close(name);
      }
      pos = gt + 1;
    }
    this.buffer = pos === 0 ? s : s.slice(pos);
  }
}

function isSpace(c: number): boolean {
  return c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;
}

function localName(name: string): string {
  const colon = name.indexOf(":");
  return colon < 0 ? name : name.slice(colon + 1);
}

const attrPatterns = new Map<string, RegExp>();

/** 属性の値（&amp; などは直したあと）。なければ null。名前空間の接頭辞は付いていてもいなくてもよい（r:id は "id"） */
export function attr(attrs: string, name: string): string | null {
  let re = attrPatterns.get(name);
  if (!re) {
    re = new RegExp(`(?:^|\\s)(?:[\\w.-]+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
    attrPatterns.set(name, re);
  }
  const m = re.exec(attrs);
  if (!m) return null;
  return decodeXml(m[1] ?? m[2] ?? "");
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** &amp; &lt; &#12354; などを元の文字に直す */
export function decodeXml(s: string): string {
  if (s.indexOf("&") < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
    if (e[0] !== "#") return ENTITIES[e]!;
    const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

/** Excel が XML に書けない文字を _x000D_ の形で書いたものを、元の文字に直す */
export function decodeExcelEscapes(s: string): string {
  if (s.indexOf("_x") < 0) return s;
  return s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}
