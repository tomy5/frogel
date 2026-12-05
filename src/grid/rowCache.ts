// 画面側で持つ行の取り置き。Worker から数百行ずつのブロックで受け取り、
// スクロールのたびに Worker を待たなくて済むようにする。古いブロックから捨てる。

export type FetchRows = (start: number, count: number) => Promise<string[][]>;

type Block = string[][] | "pending";

export class RowCache {
  private blocks = new Map<number, Block>();
  private generation = 0;

  constructor(
    private fetchRows: FetchRows,
    private readonly onLoaded: () => void,
    readonly blockSize = 256,
    private readonly maxBlocks = 256,
  ) {}

  /** 取り置いた値を返す。まだなければ undefined（取得の依頼は prefetch で行う） */
  getCell(row: number, col: number): string | undefined {
    const block = this.blocks.get(Math.floor(row / this.blockSize));
    if (block === undefined || block === "pending") return undefined;
    return block[col]?.[row % this.blockSize];
  }

  /**
   * first 行から last 行の手前までが入ったブロックを用意する。
   * 前後に1ブロックずつ余分に読み、スクロールしても空白が出にくくする。
   */
  prefetch(first: number, last: number, rowCount: number): void {
    if (rowCount === 0 || last <= first) return;
    const firstBlock = Math.max(0, Math.floor(first / this.blockSize) - 1);
    const lastBlock = Math.min(Math.floor((rowCount - 1) / this.blockSize), Math.floor((last - 1) / this.blockSize) + 1);
    for (let b = firstBlock; b <= lastBlock; b++) {
      const block = this.blocks.get(b);
      if (block === undefined) this.request(b);
      else {
        // 使った順に並べ直し、古いものから捨てられるようにする
        this.blocks.delete(b);
        this.blocks.set(b, block);
      }
    }
    this.evict();
  }

  /** 取り置きをすべて捨て、別のテーブルの取得に切り替える */
  reset(fetchRows: FetchRows): void {
    this.fetchRows = fetchRows;
    this.blocks.clear();
    this.generation++;
  }

  get size(): number {
    return this.blocks.size;
  }

  private request(block: number): void {
    const generation = this.generation;
    this.blocks.set(block, "pending");
    this.fetchRows(block * this.blockSize, this.blockSize).then(
      (columns) => {
        if (generation !== this.generation || this.blocks.get(block) !== "pending") return;
        this.blocks.set(block, columns);
        this.onLoaded();
      },
      () => {
        // 失敗したら次の prefetch でもう一度取りに行く
        if (generation === this.generation && this.blocks.get(block) === "pending") this.blocks.delete(block);
      },
    );
  }

  private evict(): void {
    for (const key of this.blocks.keys()) {
      if (this.blocks.size <= this.maxBlocks) break;
      this.blocks.delete(key);
    }
  }
}
