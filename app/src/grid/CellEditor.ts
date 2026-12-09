// セルの入力欄。透明な textarea をいつも選択中のセルの上に置き、キーボードの入力先にしておく。
// こうすると日本語入力（IME）の変換中の文字が最初からセルの位置に出る。
// 文字を打ち始めたら見える入力欄に切り替え、Enter で確定、Esc で取り消す。

import { MAX_TEXT_LENGTH, TEXT_COUNT_SHOWN_FROM, TEXT_COUNT_WARN_FROM, graphemeCount } from "../shared/textLimit";
import type { ChoiceOption, ColumnMeta } from "../shared/schema";
import { applyColumnPick, applySuggestion, argumentHint, columnPickRange, formulaSuggestions, type ColumnPick, type ConstantHint, type FormulaSuggestions, type TableHint } from "../shared/formulaComplete";
import { FORMULA_START } from "../shared/formulaMessages";
import { renderFormulaHighlight } from "./formulaHighlightDom";
import { msg } from "../shared/i18n";

export type Rect = { x: number; y: number; w: number; h: number };
export type CommitResult = { ok: true } | { ok: false; message: string; notInChoices?: boolean };
export type AfterCommit = "down" | "up" | "right" | "left" | "none";

export interface EditorHost {
  /** 選択中のセルの位置（入れ物の中の座標）。見えていなければ null */
  activeRect(): Rect | null;
  activeColumn(): ColumnMeta | null;
  /**
   * 選択中のセルの列で「=」から打つと計算列になるなら（型がまだ決まっていない空の列）、数式の候補に出す列名（その列は除く）。
   * ならなければ null
   */
  formulaColumns(): string[] | null;
  /** 数式の候補に出す定数 */
  formulaConstants(): ConstantHint[];
  /** 数式の候補に出すテーブル */
  formulaTables(): TableHint[];
  /** 選択中のセルを見える位置までスクロールする */
  revealActive(): void;
  loadText(): Promise<string>;
  commit(text: string, addChoice: boolean): Promise<CommitResult>;
  afterCommit(move: AfterCommit): void;
  /** 入力していないときのキー（移動・消去・元に戻すなど）。処理したら true */
  idleKey(event: KeyboardEvent): boolean;
  /** 右のパネルで続けて編集する（改行を含む値のセルと、入力中の Alt+Enter・Ctrl+Enter）。draft が null ならセルの今の値 */
  editInTextPanel(draft: { text: string; caret: number } | null): void;
  paste(text: string): void;
  /** 読み取りのみか（行と列を入れ替えた表示）。そのあいだは入力を始めない */
  readOnly(): boolean;
  /** 選択中のセルが計算列か。そのときは数式（「=」から）だけを直せる */
  formulaColumn(): boolean;
  /** 読み取りのみのときに入力しようとした（理由を出す） */
  blocked(): void;
}

/** 文字を1つ入れるキーか（⌘・Ctrl・⌥ を押していない、1文字の key） */
function isPrintable(e: KeyboardEvent): boolean {
  return !e.metaKey && !e.ctrlKey && !e.altKey && [...e.key].length === 1;
}

const MAX_EDITOR_WIDTH = 480;
const CHOICE_LIST_MAX = 50;

/** この長さ（UTF-16 の単位）を超えたら、文字数は打つのが止まってから数える */
const COUNT_LATER_FROM = 20_000;
const COUNT_DELAY_MS = 150;

export class CellEditor {
  readonly textarea: HTMLTextAreaElement;
  private readonly errorTip: HTMLDivElement;
  /** 長いテキストを打っているときの文字数（「12,340 / 100,000」）。1,000字から出す */
  private readonly counter: HTMLDivElement;
  private countTimer = 0;
  private readonly choiceList: HTMLDivElement;
  private editing = false;
  private busy = false;
  /** 今の確定（待つあいだに打った分を続けて確定し終えるまで）。確定していなければ null */
  private inflight: Promise<boolean> | null = null;
  /** 確定を待つあいだに押された Enter・Tab（end はそのときの入力欄の文字数） */
  private queue: { move: AfterCommit; end: number }[] = [];
  private composing = false;
  private choices: ChoiceOption[] = [];
  private highlighted = -1;
  /** 数式を打っているときの手助け（「すべての行にかかります」の一言と、列名・関数名の候補） */
  private readonly formulaAssist: HTMLDivElement;
  /** 「=」から打つ数式の色分け。入力欄の上に重ね、入力欄の文字は透明にする */
  private readonly highlight: HTMLDivElement;
  private readonly formulaList: HTMLDivElement;
  /** 関数の括弧の中で出す、引数の説明 */
  private readonly formulaHint: HTMLDivElement;
  /** 「=」から打つと計算列になる列なら、候補に出す列名 */
  private formulaColumns: string[] | null = null;
  private formulaConstants: ConstantHint[] = [];
  private formulaTables: TableHint[] = [];
  private suggestions: FormulaSuggestions | null = null;
  private suggestionIndex = 0;
  /** Esc で候補を閉じた（次に打つまで出さない） */
  private suggestionsDismissed = false;
  /** 表を押して入れた列名（続けて押したら置き換える） */
  private lastPick: ColumnPick | null = null;
  private readonly formulaNote: HTMLElement;

  constructor(
    private readonly container: HTMLElement,
    private readonly host: EditorHost,
  ) {
    const ta = document.createElement("textarea");
    ta.className = "cell-editor idle";
    ta.setAttribute("data-testid", "cell-editor");
    ta.spellcheck = false;
    ta.autocomplete = "off";
    ta.wrap = "off";
    this.textarea = ta;

    this.errorTip = document.createElement("div");
    this.errorTip.className = "edit-error";
    this.errorTip.setAttribute("role", "alert");
    this.errorTip.hidden = true;

    this.counter = document.createElement("div");
    this.counter.className = "edit-count";
    this.counter.setAttribute("data-testid", "edit-count");
    this.counter.setAttribute("aria-live", "polite");
    this.counter.hidden = true;
    this.counter.append(document.createElement("span"));

    this.choiceList = document.createElement("div");
    this.choiceList.className = "choice-list";
    this.choiceList.setAttribute("role", "listbox");
    this.choiceList.hidden = true;
    // 選択肢を押しても入力欄からフォーカスを外さない
    this.choiceList.addEventListener("mousedown", (e) => e.preventDefault());
    this.errorTip.addEventListener("mousedown", (e) => e.preventDefault());

    this.formulaAssist = document.createElement("div");
    this.formulaAssist.className = "formula-assist";
    this.formulaAssist.setAttribute("data-testid", "formula-assist");
    this.formulaAssist.hidden = true;
    const note = document.createElement("p");
    note.className = "formula-assist-note";
    this.formulaNote = note;
    this.formulaList = document.createElement("div");
    this.formulaList.className = "formula-suggestions";
    this.formulaList.setAttribute("role", "listbox");
    this.formulaHint = document.createElement("div");
    this.formulaHint.className = "formula-hint";
    this.formulaHint.setAttribute("data-testid", "formula-hint");
    this.formulaHint.hidden = true;
    this.formulaAssist.append(note, this.formulaHint, this.formulaList);
    this.formulaAssist.addEventListener("mousedown", (e) => e.preventDefault());

    this.highlight = document.createElement("div");
    this.highlight.className = "cell-editor-highlight";
    this.highlight.setAttribute("aria-hidden", "true");
    this.highlight.setAttribute("data-testid", "formula-highlight");
    this.highlight.hidden = true;
    ta.addEventListener("scroll", () => this.syncHighlightScroll());
    container.append(ta, this.highlight, this.counter, this.errorTip, this.choiceList, this.formulaAssist);
    this.applyLabels();
    ta.addEventListener("keydown", this.onKeyDown);
    ta.addEventListener("input", this.onInput);
    ta.addEventListener("compositionstart", this.onCompositionStart);
    ta.addEventListener("compositionend", () => {
      this.composing = false;
      // 読み取りのみのあいだに日本語入力で打った文字は捨てる
      if (!this.editing && this.host.readOnly()) this.textarea.value = "";
    });
    ta.addEventListener("paste", this.onPaste);
    // カーソルを動かしたら、数式の候補をその位置の言葉で出し直す
    ta.addEventListener("keyup", (e) => {
      if (this.editing && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) this.updateFormulaAssist();
    });
    ta.addEventListener("mouseup", () => {
      if (this.editing) this.updateFormulaAssist();
    });
    ta.addEventListener("blur", this.onBlur);
  }

  /** 読み上げの名前などの言葉を、今の画面の言語で入れ直す（作ったときと、言語を変えたとき） */
  applyLabels(): void {
    this.textarea.setAttribute("aria-label", msg.cellEditor.input);
    this.choiceList.setAttribute("aria-label", msg.cellEditor.choices);
    this.formulaNote.textContent = msg.cellEditor.formulaNote;
    this.formulaList.setAttribute("aria-label", msg.cellEditor.formulaSuggestions);
  }

  get isEditing(): boolean {
    return this.editing;
  }

  /** 入力中の文字のカーソルの位置に、文字を差し込む（選んでいる文字があれば置き換える） */
  insertText(text: string): void {
    const ta = this.textarea;
    ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, "end");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }

  focus(): void {
    if (document.activeElement !== this.textarea) this.textarea.focus({ preventScroll: true });
  }

  /** グリッドが描き直されたときに、位置を合わせる */
  reposition(): void {
    const rect = this.host.activeRect();
    const ta = this.textarea;
    if (!rect) {
      // 見えないところでも入力は受けられるよう、左上に置いておく
      ta.style.transform = "translate(-10000px, 0)";
      this.errorTip.hidden = true;
      this.choiceList.hidden = true;
      this.formulaAssist.hidden = true;
      this.counter.hidden = true;
      this.highlight.hidden = true;
      return;
    }
    ta.style.transform = `translate(${rect.x}px, ${rect.y}px)`;
    ta.style.minWidth = `${rect.w}px`;
    ta.style.height = `${rect.h}px`;
    if (this.editing) this.autosize(rect);
    else ta.style.width = `${rect.w}px`;
    this.placeHighlight();
    const bottom = rect.y + Math.max(rect.h, ta.offsetHeight);
    // 文字数は入力欄のすぐ下の右端に、理由や選択肢はその下に出す
    this.counter.style.transform = `translate(${rect.x}px, ${bottom}px)`;
    this.counter.style.width = `${ta.offsetWidth}px`;
    const below = `translate(${rect.x}px, ${bottom + (this.counter.hidden ? 0 : this.counter.offsetHeight)}px)`;
    this.errorTip.style.transform = below;
    this.choiceList.style.transform = below;
    // 理由を出しているときは、その下に出す
    this.formulaAssist.style.transform = this.errorTip.hidden ? below : `translate(${rect.x}px, ${bottom + this.errorTip.offsetHeight + 4}px)`;
    this.choiceList.style.minWidth = `${rect.w}px`;
  }

  /** 入力を始める。text を渡せばその文字列で、なければセルの今の値で始める */
  async begin(text?: string): Promise<void> {
    if (this.editing) return;
    if (this.host.readOnly()) {
      if (!this.composing) this.textarea.value = "";
      this.host.blocked();
      return;
    }
    // 計算列のセルで打ち始めたら、「=」からだけ（列の数式を置き換える）。ほかの文字は理由を出して止める
    const formula = this.host.formulaColumn();
    if (formula && text !== undefined && !FORMULA_START.test(text.trimStart())) {
      if (!this.composing) this.textarea.value = "";
      this.host.blocked();
      return;
    }
    const meta = this.host.activeColumn();
    if (!meta) return;
    this.host.revealActive();
    this.editing = true;
    this.textarea.classList.remove("idle");
    this.choices = meta.type === "choice" ? meta.options : [];
    this.formulaColumns = this.host.formulaColumns();
    this.formulaConstants = this.formulaColumns === null ? [] : this.host.formulaConstants();
    this.formulaTables = this.formulaColumns === null ? [] : this.host.formulaTables();
    this.suggestionsDismissed = false;
    this.lastPick = null;
    const value = text ?? (await this.host.loadText());
    if (!this.editing) return;
    // 改行を含む値は、セルの中では1行に縮めて見せているので、右のパネルで編集する
    if (text === undefined && !formula && (value.includes("\n") || value.includes("\r"))) {
      this.cancel();
      this.host.editInTextPanel(null);
      return;
    }
    if (text === undefined) this.textarea.value = value;
    const end = this.textarea.value.length;
    this.textarea.setSelectionRange(end, end);
    this.updateChoices();
    this.updateFormulaAssist();
    this.updateCounter();
    this.reposition();
  }

  /** 入力をやめる（確定しない） */
  cancel(): void {
    this.editing = false;
    this.busy = false;
    this.queue = [];
    this.textarea.value = "";
    this.textarea.classList.add("idle");
    this.textarea.style.width = "";
    this.errorTip.hidden = true;
    this.choiceList.hidden = true;
    this.formulaAssist.hidden = true;
    this.updateHighlight(false);
    this.suggestions = null;
    this.counter.hidden = true;
    this.reposition();
  }

  /** 入力中なら確定する。型に合わなければ入力を続ける（false を返す） */
  async commit(move: AfterCommit, addChoice = false, text = this.textarea.value): Promise<boolean> {
    if (!this.editing) return true;
    if (this.busy) {
      // 確定を待っているあいだに頼まれた「確定だけ」（保存や操作の前の確定）は、今の確定（そのあいだに打った文字と
      // Enter・Tab も含めて）が終わるのを待ってから、残りを確定する。待たずに false を返すと、型に合わないのと
      // 見分けが付かず、保存などが「型に合わない」で止まってしまう
      if (move === "none" && this.inflight) {
        await this.inflight;
        return this.commit("none");
      }
      // 確定を待っているあいだに押した Enter や Tab は、そこまでに打った文字の区切りとして覚え、あとで順に行う
      this.queue.push({ move, end: this.textarea.value.length });
      return false;
    }
    // 一番外の確定（待つあいだに打った分を続けて確定するところまで）を覚え、「確定だけ」の頼みが待てるようにする
    const outer = this.inflight === null;
    const run = this.commitNow(move, addChoice, text);
    if (outer) this.inflight = run;
    try {
      return await run;
    } finally {
      if (outer) this.inflight = null;
    }
  }

  private async commitNow(move: AfterCommit, addChoice: boolean, text: string): Promise<boolean> {
    this.busy = true;
    let result: CommitResult;
    try {
      result = await this.host.commit(text, addChoice);
    } catch (e) {
      result = { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
    this.busy = false;
    const queue = this.queue;
    this.queue = [];
    if (!this.editing) return true;
    if (!result.ok) {
      this.showError(result.message, result.notInChoices ? text : null);
      return false;
    }
    // 確定を待つあいだに打った文字とキーは、移った先のセルで続ける（速く打っても落とさない）
    const typed = this.textarea.value;
    const carried = typed.startsWith(text);
    const rest = carried ? typed.slice(text.length) : "";
    const pending = carried ? queue.map((q) => ({ move: q.move, end: q.end - text.length })) : [];
    this.cancel();
    this.host.afterCommit(move);
    return this.replay(rest, pending);
  }

  /** 確定を待つあいだに打った文字（rest）と、そのあいだの Enter・Tab（end は rest の中の位置）を順に行う */
  private async replay(rest: string, pending: { move: AfterCommit; end: number }[]): Promise<boolean> {
    let text = rest;
    let keys = pending;
    // 文字を打たずに押した Enter・Tab は、移るだけ
    while (keys.length > 0 && keys[0]!.end <= 0) {
      this.host.afterCommit(keys[0]!.move);
      keys = keys.slice(1);
    }
    if (text === "") return true;
    this.textarea.value = text;
    await this.begin(text);
    if (keys.length === 0) return true;
    const [first, ...others] = keys;
    this.queue = others;
    text = text.slice(0, first!.end);
    return this.commit(first!.move, false, text);
  }

  destroy(): void {
    this.textarea.remove();
    this.highlight.remove();
    this.counter.remove();
    this.errorTip.remove();
    this.choiceList.remove();
    this.formulaAssist.remove();
  }

  // ---- 内部 ----

  private showError(message: string, addable: string | null): void {
    const tip = this.errorTip;
    tip.replaceChildren();
    const text = document.createElement("span");
    text.textContent = message;
    tip.append(text);
    if (addable !== null) {
      const add = document.createElement("button");
      add.type = "button";
      add.className = "btn small";
      add.textContent = msg.cellEditor.addChoice(addable.trim());
      add.addEventListener("click", () => void this.commit("down", true, addable));
      tip.append(add);
    }
    tip.hidden = false;
    this.choiceList.hidden = true;
    this.reposition();
  }

  /**
   * 1,000字を超えたら文字数を出す（短い値では出さない）。1万字を超えたら橙、10万字を超えたら赤にする。
   * length が 1,000 以下なら見た目の文字数も 1,000 以下なので数えない
   */
  private updateCounter(): void {
    clearTimeout(this.countTimer);
    const value = this.textarea.value;
    // 長い値を1文字ごとに数え直すと打つのが重くなる（長い絵文字ばかり10万字で約200ms）ので、
    // 2万単位を超えたら、打つのが止まってから数える
    if (this.editing && value.length > COUNT_LATER_FROM) {
      this.countTimer = window.setTimeout(() => this.showCount(value), COUNT_DELAY_MS);
      return;
    }
    this.showCount(value);
  }

  private showCount(value: string): void {
    if (value !== this.textarea.value) return;
    const count = this.editing && value.length > TEXT_COUNT_SHOWN_FROM ? graphemeCount(value) : 0;
    const show = count > TEXT_COUNT_SHOWN_FROM;
    this.counter.hidden = !show;
    if (!show) return;
    this.counter.firstElementChild!.textContent = `${count.toLocaleString("ja-JP")} / ${MAX_TEXT_LENGTH.toLocaleString("ja-JP")}`;
    this.counter.classList.toggle("warn", count > TEXT_COUNT_WARN_FROM && count <= MAX_TEXT_LENGTH);
    this.counter.classList.toggle("over", count > MAX_TEXT_LENGTH);
    this.reposition();
  }

  private autosize(rect: Rect): void {
    const ta = this.textarea;
    ta.style.width = `${rect.w}px`;
    if (ta.scrollWidth > ta.clientWidth) ta.style.width = `${Math.min(MAX_EDITOR_WIDTH, ta.scrollWidth + 16)}px`;
    const lines = ta.value.split("\n").length;
    ta.style.height = `${Math.max(rect.h, lines * 18 + 10)}px`;
  }

  /** 色分けした文字を、入力欄と同じ場所・大きさ・スクロールに合わせる */
  private placeHighlight(): void {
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

  /** 「=」から打っていて、計算列になる列なら、一言と候補を出し、色を付ける */
  private updateFormulaAssist(): void {
    const ta = this.textarea;
    const on = this.editing && this.formulaColumns !== null && FORMULA_START.test(ta.value.trimStart());
    this.updateHighlight(on);
    this.formulaAssist.hidden = !on;
    this.suggestions = on && !this.suggestionsDismissed ? formulaSuggestions(ta.value, ta.selectionStart, this.formulaColumns!, this.formulaConstants, this.formulaTables) : null;
    this.suggestionIndex = 0;
    this.renderSuggestions();
    this.renderHint(on ? argumentHint(ta.value, ta.selectionStart) : null);
  }

  /** 関数の括弧の中なら、その関数の書き方を出す（今打っている引数を太字に） */
  private renderHint(hint: ReturnType<typeof argumentHint>): void {
    const el = this.formulaHint;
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
    const list = this.formulaList;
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

  /**
   * 「=」から数式を打っている途中に表の列を押したとき、その列名を入れる（Excel でセルを押すと A1 が入るのと同じ）。
   * name は押した列の名前（右端の空の列なら null）、self は入力中の列そのものか。
   * 入れたとき（入れずに理由を出したときも）は true。数式でない・値を置けない位置なら false（ふつうに押したことにする）
   */
  pickColumn(name: string | null, self: boolean): boolean {
    const ta = this.textarea;
    if (!this.editing || this.formulaColumns === null || !FORMULA_START.test(ta.value.trimStart())) return false;
    const at = columnPickRange(ta.value, ta.selectionStart, ta.selectionEnd, this.lastPick);
    if (!at) return false;
    if (self) {
      this.showError(msg.cellEditor.selfReference, null);
      return true;
    }
    if (name === null) return true;
    const next = applyColumnPick(ta.value, at, name);
    ta.value = next.text;
    ta.setSelectionRange(next.caret, next.caret);
    this.onInput();
    this.lastPick = next.pick;
    return true;
  }

  /** 候補を入れる（打っていた言葉と置き換える） */
  private acceptSuggestion(index: number): void {
    const at = this.suggestions;
    const item = at?.items[index];
    if (!at || !item) return;
    const next = applySuggestion(this.textarea.value, at, item);
    this.textarea.value = next.text;
    this.textarea.setSelectionRange(next.caret, next.caret);
    this.onInput();
  }

  private updateChoices(): void {
    const list = this.choiceList;
    if (!this.editing || this.choices.length === 0) {
      list.hidden = true;
      return;
    }
    const q = this.textarea.value.trim().toLowerCase();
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
      item.addEventListener("click", () => void this.commit("down", false, o.label));
      if (i === this.highlighted) item.setAttribute("aria-selected", "true");
      list.append(item);
    });
    list.hidden = matches.length === 0 || !this.errorTip.hidden;
  }

  private moveHighlight(delta: number): void {
    const items = [...this.choiceList.children] as HTMLElement[];
    if (items.length === 0) return;
    this.highlighted = (this.highlighted + delta + items.length) % items.length;
    items.forEach((el, i) => el.toggleAttribute("aria-selected", i === this.highlighted));
    items[this.highlighted]!.setAttribute("aria-selected", "true");
    items[this.highlighted]!.scrollIntoView({ block: "nearest" });
  }

  private highlightedLabel(): string | null {
    if (this.choiceList.hidden || this.highlighted < 0) return null;
    return (this.choiceList.children[this.highlighted] as HTMLElement | undefined)?.dataset.label ?? null;
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.isComposing || this.composing || e.keyCode === 229) return;
    // キーの長押し：macOS では長押しで同じ文字が続けて入らず、アクセント付きの文字を選ぶ窓が出る（数字も続けて入らない）。
    // ブラウザから届くくり返しの keydown を受けて、同じ文字を自分で入れる（入力中だけ。日本語入力中は上で除いている）
    if (this.editing && e.repeat && isPrintable(e)) {
      e.preventDefault();
      this.insertText(e.key);
      return;
    }
    if (!this.editing) {
      if (this.host.idleKey(e)) {
        e.preventDefault();
        return;
      }
      // 編集を始めるのは F2（Enter は下へ移る。GridView の idleKey）
      if (e.key === "F2") {
        e.preventDefault();
        void this.begin();
      }
      return;
    }
    const suggesting = (this.suggestions?.items.length ?? 0) > 0;
    if (suggesting && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const count = this.suggestions!.items.length;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        this.suggestionIndex = (this.suggestionIndex + (e.key === "ArrowDown" ? 1 : -1) + count) % count;
        this.renderSuggestions();
        this.formulaList.children[this.suggestionIndex]?.scrollIntoView({ block: "nearest" });
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        this.acceptSuggestion(this.suggestionIndex);
        return;
      }
      if (e.key === "Escape") {
        // 1回目の Esc は候補を閉じるだけ（もう一度押すと入力をやめる）
        e.preventDefault();
        this.suggestionsDismissed = true;
        this.suggestions = null;
        this.renderSuggestions();
        return;
      }
    }
    switch (e.key) {
      case "Escape":
        e.preventDefault();
        this.cancel();
        return;
      case "Enter": {
        if (e.altKey || e.ctrlKey) {
          // セルの中では改行しない。テキストの列なら、打った文字の続きに改行を足して、右のパネルで書き続ける
          e.preventDefault();
          const meta = this.host.activeColumn();
          if (this.formulaColumns !== null && FORMULA_START.test(this.textarea.value.trimStart())) {
            this.showError(msg.cellEditor.formulaNewline, null);
            return;
          }
          if (meta?.type !== "text") {
            this.showError(msg.cellEditor.newlineTextOnly, null);
            return;
          }
          const ta = this.textarea;
          const text = `${ta.value.slice(0, ta.selectionStart)}\n${ta.value.slice(ta.selectionEnd)}`;
          const caret = ta.selectionStart + 1;
          this.cancel();
          this.host.editInTextPanel({ text, caret });
          return;
        }
        e.preventDefault();
        const label = this.highlightedLabel();
        void this.commit(e.shiftKey ? "up" : "down", false, label ?? this.textarea.value);
        return;
      }
      case "Tab":
        e.preventDefault();
        void this.commit(e.shiftKey ? "left" : "right");
        return;
      case "ArrowDown":
      case "ArrowUp":
        if (!this.choiceList.hidden) {
          e.preventDefault();
          this.moveHighlight(e.key === "ArrowDown" ? 1 : -1);
        }
        return;
    }
  };

  private readonly onInput = (): void => {
    if (!this.editing) {
      if (this.composing || this.textarea.value === "") return;
      void this.begin(this.textarea.value);
      return;
    }
    this.errorTip.hidden = true;
    this.suggestionsDismissed = false;
    this.updateChoices();
    this.updateFormulaAssist();
    this.updateCounter();
    this.reposition();
  };

  private readonly onCompositionStart = (): void => {
    this.composing = true;
    if (!this.editing) void this.begin("");
  };

  private readonly onPaste = (e: ClipboardEvent): void => {
    if (this.editing) return; // 入力中はふつうに文字として貼る
    e.preventDefault();
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (text !== "") this.host.paste(text);
  };

  private readonly onBlur = (): void => {
    if (this.editing && !this.busy) void this.commit("none");
  };
}
