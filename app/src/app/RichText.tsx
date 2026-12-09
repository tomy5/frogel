// 文言の表の文に書いた、少しだけの飾りを描く（ヘルプの窓で使う）。
// `…` はコード、**…** は太字、++…++ はキー、[文字](URL) はリンク（新しいタブで開く）。
// HTML としては読まない（文言の表に書いたものだけを、決まった要素にする）

import type { ReactNode } from "react";

const TOKEN = /`([^`]+)`|\*\*(.+?)\*\*|\+\+(.+?)\+\+|\[([^\]]+)\]\(([^)\s]+)\)/g;

export function RichText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const key = parts.length;
    if (m[1] !== undefined) parts.push(<code key={key}>{m[1]}</code>);
    else if (m[2] !== undefined) parts.push(<strong key={key}>{m[2]}</strong>);
    else if (m[3] !== undefined) parts.push(<kbd key={key}>{m[3]}</kbd>);
    else
      parts.push(
        <a key={key} href={m[5]} target="_blank" rel="noopener">
          {m[4]}
        </a>,
      );
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}
