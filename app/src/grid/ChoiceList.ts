// 選択肢の列のセルに入力しているときに、入力欄の下に出す選択肢の一覧。打った文字を含むものだけを出す。
// 置く場所と、どのキーで動かすかは CellEditor が決める。

import { msg } from "../shared/i18n";
import type { ChoiceOption } from "../shared/schema";

const CHOICE_LIST_MAX = 50;

export class ChoiceList {
  readonly element: HTMLDivElement;
  private choices: readonly ChoiceOption[] = [];
  private highlighted = -1;

  /** onPick は、選択肢を押したとき */
  constructor(private readonly onPick: (label: string) => void) {
    this.element = document.createElement("div");
    this.element.className = "choice-list";
    this.element.setAttribute("role", "listbox");
    this.element.hidden = true;
    // 選択肢を押しても入力欄からフォーカスを外さない
    this.element.addEventListener("mousedown", (e) => e.preventDefault());
  }

  applyLabels(): void {
    this.element.setAttribute("aria-label", msg.cellEditor.choices);
  }

  get isShown(): boolean {
    return !this.element.hidden;
  }

  hide(): void {
    this.element.hidden = true;
  }

  /** 入力を始めた列の選択肢を入れる（選択肢の列でなければ空） */
  setChoices(choices: readonly ChoiceOption[]): void {
    this.choices = choices;
  }

  /** 打った文字 text を含む選択肢を出し直す。covered なら（理由を出しているあいだ）隠しておく */
  update(text: string, covered: boolean): void {
    const list = this.element;
    if (this.choices.length === 0) {
      list.hidden = true;
      return;
    }
    const q = text.trim().toLowerCase();
    const matches = this.choices.filter((o) => o.label.toLowerCase().includes(q)).slice(0, CHOICE_LIST_MAX);
    list.replaceChildren();
    this.highlighted = matches.length > 0 && q !== "" ? 0 : -1;
    matches.forEach((o, i) => {
      const item = document.createElement("div");
      item.className = "choice-item";
      item.setAttribute("role", "option");
      item.dataset.label = o.label;
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.textContent = o.label;
      // 色は app.css の変数（明るい画面と暗い画面で入れ替わる）
      chip.style.background = `var(--choice-${o.color}-bg)`;
      chip.style.color = `var(--choice-${o.color}-text)`;
      item.append(chip);
      item.addEventListener("click", () => this.onPick(o.label));
      if (i === this.highlighted) item.setAttribute("aria-selected", "true");
      list.append(item);
    });
    list.hidden = matches.length === 0 || covered;
  }

  /** 選んでいる選択肢を上下に動かす（端まで行ったら反対の端へ） */
  move(delta: number): void {
    const items = [...this.element.children] as HTMLElement[];
    if (items.length === 0) return;
    this.highlighted = (this.highlighted + delta + items.length) % items.length;
    items.forEach((el, i) => el.toggleAttribute("aria-selected", i === this.highlighted));
    items[this.highlighted]!.setAttribute("aria-selected", "true");
    items[this.highlighted]!.scrollIntoView({ block: "nearest" });
  }

  /** 選んでいる選択肢（出していないか、選んでいなければ null） */
  highlightedLabel(): string | null {
    if (this.element.hidden || this.highlighted < 0) return null;
    return (this.element.children[this.highlighted] as HTMLElement | undefined)?.dataset.label ?? null;
  }
}
