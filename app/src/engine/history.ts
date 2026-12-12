// 元に戻す／やり直し。操作ごとに「戻す」「やり直す」の手順を記録する。

export type Command = {
  /** 画面に出す操作の名前（例：セルの編集） */
  label: string;
  undo(): void;
  redo(): void;
  /**
   * 中身を変えない操作（空の行・列・テーブルを足す・消すだけ）。保存するときに空のものは消すので、
   * こういう操作だけなら「保存していない変更」に数えない
   */
  neutral?: boolean;
};

export const HISTORY_LIMIT = 100;

export class History {
  private undoStack: Command[] = [];
  private redoStack: Command[] = [];
  /** 操作ごとに付ける番号（中身を変えた操作を見分けるため） */
  private ids = new WeakMap<Command, number>();
  private nextId = 1;
  /** 上限を超えて捨てた操作のうち、中身を変えた、いちばん新しいものの番号（なければ 0）。捨てた操作はもう戻せないので、中身に残り続ける */
  private droppedMark = 0;

  /** 操作をしたあとに呼ぶ。やり直しの記録は消える */
  push(command: Command): void {
    this.ids.set(command, this.nextId++);
    this.undoStack.push(command);
    if (this.undoStack.length > HISTORY_LIMIT) {
      const dropped = this.undoStack.shift()!;
      if (!dropped.neutral) this.droppedMark = this.ids.get(dropped)!;
    }
    this.redoStack = [];
  }

  undo(): Command | null {
    const command = this.undoStack.pop();
    if (!command) return null;
    command.undo();
    this.redoStack.push(command);
    return command;
  }

  redo(): Command | null {
    const command = this.redoStack.pop();
    if (!command) return null;
    command.redo();
    this.undoStack.push(command);
    return command;
  }

  /** 次に元に戻す操作（取り出さない） */
  get nextUndo(): Command | null {
    return this.undoStack.at(-1) ?? null;
  }

  /** 次にやり直す操作（取り出さない） */
  get nextRedo(): Command | null {
    return this.redoStack.at(-1) ?? null;
  }

  get undoLabel(): string | null {
    return this.undoStack.at(-1)?.label ?? null;
  }

  get redoLabel(): string | null {
    return this.redoStack.at(-1)?.label ?? null;
  }

  /**
   * 今の状態までにした、中身を変えた操作のうち、いちばん新しいものの番号（なければ 0）。
   * 記録に残っていなければ、上限を超えて捨てた操作の番号を返す（捨てた操作の変更も中身に残っているため）。
   * 記録は上から積む・取り出すだけなので、この番号が同じなら、中身を変えた操作の並びも同じ（中身が同じ）と言える
   */
  contentMark(): number {
    for (let i = this.undoStack.length - 1; i >= 0; i--) {
      const command = this.undoStack[i]!;
      if (!command.neutral) return this.ids.get(command)!;
    }
    return this.droppedMark;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.droppedMark = 0;
  }
}
