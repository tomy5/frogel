// セルの入力欄の下に出す文字数（「12,340 / 100,000」）。
// 1,000字を超えたら出し（短い値では出さない）、1万字を超えたら橙、10万字を超えたら赤にする。
// 置く場所は CellEditor が決める。

import { MAX_TEXT_LENGTH, TEXT_COUNT_SHOWN_FROM, TEXT_COUNT_WARN_FROM, graphemeCount } from "../shared/textLimit";

/** この長さ（UTF-16 の単位）を超えたら、文字数は打つのが止まってから数える */
const COUNT_LATER_FROM = 20_000;
const COUNT_DELAY_MS = 150;

export class TextCounter {
  readonly element: HTMLDivElement;
  private timer = 0;

  /** onShown は、文字数を出したとき（下に出すほかのものの場所がずれるので、位置を合わせ直してもらう） */
  constructor(
    private readonly textarea: HTMLTextAreaElement,
    private readonly onShown: () => void,
  ) {
    this.element = document.createElement("div");
    this.element.className = "edit-count";
    this.element.setAttribute("data-testid", "edit-count");
    this.element.setAttribute("aria-live", "polite");
    this.element.hidden = true;
    this.element.append(document.createElement("span"));
  }

  hide(): void {
    this.element.hidden = true;
  }

  /** 入力中の文字数を出し直す（入力中だけ呼ぶ） */
  update(): void {
    clearTimeout(this.timer);
    const value = this.textarea.value;
    // 長い値を1文字ごとに数え直すと打つのが重くなる（長い絵文字ばかり10万字で約200ms）ので、
    // 2万単位を超えたら、打つのが止まってから数える
    if (value.length > COUNT_LATER_FROM) {
      this.timer = window.setTimeout(() => this.show(value), COUNT_DELAY_MS);
      return;
    }
    this.show(value);
  }

  private show(value: string): void {
    // 待つあいだに打ったり、入力をやめたり（空になる）していたら出さない
    if (value !== this.textarea.value) return;
    // 長さが 1,000 以下なら見た目の文字数も 1,000 以下なので数えない
    const count = value.length > TEXT_COUNT_SHOWN_FROM ? graphemeCount(value) : 0;
    const show = count > TEXT_COUNT_SHOWN_FROM;
    this.element.hidden = !show;
    if (!show) return;
    this.element.firstElementChild!.textContent = `${count.toLocaleString("ja-JP")} / ${MAX_TEXT_LENGTH.toLocaleString("ja-JP")}`;
    this.element.classList.toggle("warn", count > TEXT_COUNT_WARN_FROM && count <= MAX_TEXT_LENGTH);
    this.element.classList.toggle("over", count > MAX_TEXT_LENGTH);
    this.onShown();
  }
}
