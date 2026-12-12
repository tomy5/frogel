// セルで「=」から数式を打っているときの手助け：「すべての行にかかります」の一言、関数の引数の説明、
// 列名・関数名の候補、文字の色分け、表の列を押して列名を入れる操作。
// 入力欄の文字は書き換えるが、確定はしない（確定・取り消し・置く場所は CellEditor が決める）。

import {
  applyColumnPick,
  applySuggestion,
  argumentHint,
  columnPickRange,
  formulaSuggestions,
  type ColumnPick,
  type ConstantHint,
  type FormulaSuggestions,
  type TableHint,
} from "../shared/formulaComplete";
import { FORMULA_START } from "../shared/formulaMessages";
import { msg } from "../shared/i18n";
import { renderFormulaHighlight } from "./formulaHighlightDom";

export interface FormulaAssistHost {
  /** 入力欄の文字を書き換えた（打ったときと同じに扱ってもらう） */
  textChanged(): void;
  showError(message: string): void;
}

export class FormulaAssist {
  /** 一言・引数の説明・候補を入れた枠 */
  readonly panel: HTMLDivElement;
  /** 色分けした文字。入力欄の上に重ね、入力欄の文字は透明にする */
  readonly highlight: HTMLDivElement;
  private readonly note: HTMLElement;
  /** 関数の括弧の中で出す、引数の説明 */
  private readonly hint: HTMLDivElement;
  private readonly list: HTMLDivElement;
  /** 「=」から打つと計算列になる列なら、候補に出す列名。ならない列と、入力していないときは null */
  private columns: string[] | null = null;
  private constants: ConstantHint[] = [];
  private tables: TableHint[] = [];
  private suggestions: FormulaSuggestions | null = null;
  private suggestionIndex = 0;
  /** Esc で候補を閉じた（次に打つまで出さない） */
  private dismissed = false;
  /** 表を押して入れた列名（続けて押したら置き換える） */
  private lastPick: ColumnPick | null = null;

  constructor(
    private readonly textarea: HTMLTextAreaElement,
    private readonly host: FormulaAssistHost,
  ) {
    this.panel = document.createElement("div");
    this.panel.className = "formula-assist";
    this.panel.setAttribute("data-testid", "formula-assist");
    this.panel.hidden = true;
    this.note = document.createElement("p");
    this.note.className = "formula-assist-note";
    this.list = document.createElement("div");
    this.list.className = "formula-suggestions";
    this.list.setAttribute("role", "listbox");
    this.hint = document.createElement("div");
    this.hint.className = "formula-hint";
    this.hint.setAttribute("data-testid", "formula-hint");
    this.hint.hidden = true;
    this.panel.append(this.note, this.hint, this.list);
    // 候補を押しても入力欄からフォーカスを外さない
    this.panel.addEventListener("mousedown", (e) => e.preventDefault());

    this.highlight = document.createElement("div");
    this.highlight.className = "cell-editor-highlight";
    this.highlight.setAttribute("aria-hidden", "true");
    this.highlight.setAttribute("data-testid", "formula-highlight");
    this.highlight.hidden = true;
    textarea.addEventListener("scroll", () => this.syncHighlightScroll());
  }

  applyLabels(): void {
    this.note.textContent = msg.cellEditor.formulaNote;
    this.list.setAttribute("aria-label", msg.cellEditor.formulaSuggestions);
  }

  /** 入力を始めた。columns は、計算列になる列なら候補に出す列名（ならなければ null） */
  begin(columns: string[] | null, constants: ConstantHint[], tables: TableHint[]): void {
    this.columns = columns;
    this.constants = constants;
    this.tables = tables;
    this.dismissed = false;
    this.lastPick = null;
  }

  /** 入力をやめた */
  end(): void {
    this.columns = null;
    this.suggestions = null;
    this.panel.hidden = true;
    this.updateHighlight(false);
  }

  /** セルが見えなくなったので隠す（入力は続いている） */
  hide(): void {
    this.panel.hidden = true;
    this.highlight.hidden = true;
  }

  /** 計算列になる列で、「=」から数式を打っているか */
  get isFormula(): boolean {
    return this.columns !== null && FORMULA_START.test(this.textarea.value.trimStart());
  }

  /** 打った：Esc で閉じた候補も出し直す */
  textInput(): void {
    this.dismissed = false;
    this.update();
  }

  /** 今の文字とカーソルの位置に合わせて、一言・説明・候補・色を出し直す（数式でなければ消す） */
  update(): void {
    const ta = this.textarea;
    const on = this.isFormula;
    this.updateHighlight(on);
    this.panel.hidden = !on;
    this.suggestions = on && !this.dismissed ? formulaSuggestions(ta.value, ta.selectionStart, this.columns!, this.constants, this.tables) : null;
    this.suggestionIndex = 0;
    this.renderSuggestions();
    this.renderHint(on ? argumentHint(ta.value, ta.selectionStart) : null);
  }

  /** 候補を出しているあいだのキー（↑↓ で選び、Enter・Tab で入れ、Esc で閉じる）。使ったら true */
  handleKey(e: KeyboardEvent): boolean {
    const count = this.suggestions?.items.length ?? 0;
    if (count === 0 || e.altKey || e.ctrlKey || e.metaKey) return false;
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp":
        e.preventDefault();
        this.suggestionIndex = (this.suggestionIndex + (e.key === "ArrowDown" ? 1 : -1) + count) % count;
        this.renderSuggestions();
        this.list.children[this.suggestionIndex]?.scrollIntoView({ block: "nearest" });
        return true;
      case "Enter":
      case "Tab":
        e.preventDefault();
        this.acceptSuggestion(this.suggestionIndex);
        return true;
      case "Escape":
        // 1回目の Esc は候補を閉じるだけ（もう一度押すと入力をやめる）
        e.preventDefault();
        this.dismissed = true;
        this.suggestions = null;
        this.renderSuggestions();
        return true;
    }
    return false;
  }

  /**
   * 「=」から数式を打っている途中に表の列を押したとき、その列名を入れる（Excel でセルを押すと A1 が入るのと同じ）。
   * name は押した列の名前（右端の空の列なら null）、self は入力中の列そのものか。
   * 入れたとき（入れずに理由を出したときも）は true。数式でない・値を置けない位置なら false（ふつうに押したことにする）
   */
  pickColumn(name: string | null, self: boolean): boolean {
    if (!this.isFormula) return false;
    const ta = this.textarea;
    const at = columnPickRange(ta.value, ta.selectionStart, ta.selectionEnd, this.lastPick);
    if (!at) return false;
    if (self) {
      this.host.showError(msg.cellEditor.selfReference);
      return true;
    }
    if (name === null) return true;
    const next = applyColumnPick(ta.value, at, name);
    this.replaceText(next);
    this.lastPick = next.pick;
    return true;
  }

  /** 候補を入れる（打っていた言葉と置き換える） */
  private acceptSuggestion(index: number): void {
    const at = this.suggestions;
    const item = at?.items[index];
    if (!at || !item) return;
    this.replaceText(applySuggestion(this.textarea.value, at, item));
  }

  private replaceText(next: { text: string; caret: number }): void {
    this.textarea.value = next.text;
    this.textarea.setSelectionRange(next.caret, next.caret);
    this.host.textChanged();
  }

  // ---- 描く ----

  /** 色分けした文字を、入力欄と同じ場所・大きさ・スクロールに合わせる */
  placeHighlight(): void {
    if (this.highlight.hidden) return;
    const ta = this.textarea;
    this.highlight.style.transform = ta.style.transform;
    this.highlight.style.width = `${ta.offsetWidth}px`;
    this.highlight.style.height = `${ta.offsetHeight}px`;
    this.syncHighlightScroll();
  }

  private syncHighlightScroll(): void {
    this.highlight.scrollLeft = this.textarea.scrollLeft;
    this.highlight.scrollTop = this.textarea.scrollTop;
  }

  /** 色分けした文字を作り直す（数式を打っていなければ消して、入力欄の文字をふつうに見せる） */
  private updateHighlight(on: boolean): void {
    const ta = this.textarea;
    ta.classList.toggle("highlighted", on);
    this.highlight.hidden = !on;
    if (!on) {
      this.highlight.replaceChildren();
      return;
    }
    renderFormulaHighlight(this.highlight, ta.value);
    this.placeHighlight();
  }

  /** 関数の括弧の中なら、その関数の書き方を出す（今打っている引数を太字に） */
  private renderHint(hint: ReturnType<typeof argumentHint>): void {
    const el = this.hint;
    el.hidden = hint === null;
    if (!hint) return;
    const code = document.createElement("code");
    for (const p of hint.parts) {
      const span = document.createElement(p.active ? "strong" : "span");
      span.textContent = p.text;
      code.append(span);
    }
    const description = document.createElement("span");
    description.className = "formula-hint-description";
    description.textContent = hint.description;
    el.replaceChildren(code, description);
  }

  private renderSuggestions(): void {
    const list = this.list;
    list.replaceChildren();
    const items = this.suggestions?.items ?? [];
    items.forEach((item, i) => {
      const el = document.createElement("div");
      el.className = "formula-suggestion";
      el.setAttribute("role", "option");
      if (i === this.suggestionIndex) el.setAttribute("aria-selected", "true");
      const name = document.createElement("span");
      name.className = "formula-suggestion-name";
      name.textContent = item.label;
      const detail = document.createElement("span");
      detail.className = "formula-suggestion-detail";
      detail.textContent = item.detail;
      el.append(name, detail);
      el.addEventListener("click", () => this.acceptSuggestion(i));
      list.append(el);
    });
    list.hidden = items.length === 0;
  }
}
