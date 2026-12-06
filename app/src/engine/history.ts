// 元に戻す／やり直し。操作ごとに「戻す」「やり直す」の手順を記録する。

export type Command = {
  /** 画面に出す操作の名前（例：セルの編集） */
  label: string;
  undo(): void;
  redo(): void;
};

export const HISTORY_LIMIT = 100;

export class History {
  private undoStack: Command[] = [];
  private redoStack: Command[] = [];

  /** 操作をしたあとに呼ぶ。やり直しの記録は消える */
  push(command: Command): void {
    this.undoStack.push(command);
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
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

  get undoLabel(): string | null {
    return this.undoStack.at(-1)?.label ?? null;
  }

  get redoLabel(): string | null {
    return this.redoStack.at(-1)?.label ?? null;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }
}
