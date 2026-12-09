// 数式の入力欄の上に重ねる文字を作る（列の設定の数式の欄と、セルの入力欄の両方が使う）。
// 種類ごとに色を付け（.fx-*）、空白・タブ・全角の空白には印を重ねる（.ws-*。文字はそのまま残すので幅は変わらない）

import { highlightFormula, splitWhitespace } from "../shared/formulaHighlight";

export function renderFormulaHighlight(target: HTMLElement, text: string): void {
  const nodes: Node[] = [];
  for (const part of highlightFormula(text)) {
    const inner: Node[] = splitWhitespace(part.text).map((piece) => {
      if (piece.ws === null) return document.createTextNode(piece.text);
      const span = document.createElement("span");
      span.className = `ws ws-${piece.ws}`;
      span.textContent = piece.text;
      return span;
    });
    if (part.kind === "plain") {
      nodes.push(...inner);
      continue;
    }
    const span = document.createElement("span");
    span.className = `fx-${part.kind}`;
    span.append(...inner);
    nodes.push(span);
  }
  // 最後が改行なら、その次の行の高さを入力欄とそろえる
  if (text.endsWith("\n")) nodes.push(document.createTextNode(" "));
  target.replaceChildren(...nodes);
}
