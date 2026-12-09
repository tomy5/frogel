// 画面側で持つ行の取り置き。Worker から数百行ずつのブロックで受け取り、
// スクロールのたびに Worker を待たなくて済むようにする。古いブロックから捨てる。
// 編集のあとは invalidate で「古い」印を付け、新しい値が届くまでは古い値を見せる（ちらつかせない）。

/**
 * columns[列][行] は表示用の文字列。repeats[隠す列][行] は「重複データ非表示」列ごとに、上の行と同じ値なら 1。
 * rowNumbers[行] は絞り込み中だけ、絞り込む前の行番号（protocol の getRows と同じ）
 */
export type RowBlock = {
  columns: string[][];
  repeats?: Uint8Array[];
  rowNumbers?: number[];
  /** 計算列で計算できない行の理由（エラーのある列だけ。col は左からの列の番号、messages は行ごとの理由か null） */
  errors?: { col: number; messages: (string | null)[] }[];
};

export type FetchRows = (start: number, count: number) => Promise<RowBlock>;

type Block = {
  data: string[][] | null;
  repeats: Uint8Array[] | undefined;
  rowNumbers?: number[] | undefined;
  /** 列の番号 → 行ごとの計算できない理由 */
  errors?: Map<number, (string | null)[]> | undefined;
  /** 取得中 */
  pending: boolean;
  /** 値が古い（取り直す） */
  stale: boolean;
};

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
    return block?.data?.[col]?.[row % this.blockSize];
  }

  /** 行 row で、rank 番目の「重複データ非表示」列が上の行と同じ値か。まだ届いていなければ false（隠さない） */
  isRepeat(row: number, rank: number): boolean {
    const block = this.blocks.get(Math.floor(row / this.blockSize));
    return block?.repeats?.[rank]?.[row % this.blockSize] === 1;
  }

  /** 絞り込み中の、絞り込む前の行番号。まだ届いていなければ undefined */
  getRowNumber(row: number): number | undefined {
    const block = this.blocks.get(Math.floor(row / this.blockSize));
    return block?.rowNumbers?.[row % this.blockSize];
  }

  /** 計算列のセルが計算できなかった理由。なければ（まだ届いていなければ）null */
  getError(row: number, col: number): string | null {
    const block = this.blocks.get(Math.floor(row / this.blockSize));
    return block?.errors?.get(col)?.[row % this.blockSize] ?? null;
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
      if (block === undefined) this.request(b, { data: null, repeats: undefined, pending: true, stale: false });
      else {
        if (block.stale && !block.pending) this.request(b, block);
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

  /** 値が変わったので取り直す。届くまでは古い値を返す */
  invalidate(): void {
    this.generation++;
    for (const [key, block] of this.blocks) {
      if (!block.data) this.blocks.delete(key);
      else {
        block.stale = true;
        block.pending = false;
      }
    }
  }

  /** 確定した入力を、取り直しを待たずに見せる（取り置いていない行なら何もしない） */
  patch(row: number, col: number, value: string): void {
    const column = this.blocks.get(Math.floor(row / this.blockSize))?.data?.[col];
    if (column) column[row % this.blockSize] = value;
  }

  get size(): number {
    return this.blocks.size;
  }

  private request(index: number, block: Block): void {
    const generation = this.generation;
    block.pending = true;
    this.blocks.set(index, block);
    this.fetchRows(index * this.blockSize, this.blockSize).then(
      ({ columns, repeats, rowNumbers, errors }) => {
        if (generation !== this.generation || this.blocks.get(index) !== block) return;
        block.data = columns;
        block.repeats = repeats;
        block.rowNumbers = rowNumbers;
        block.errors = errors && new Map(errors.map((e) => [e.col, e.messages]));
        block.pending = false;
        block.stale = false;
        this.onLoaded();
      },
      () => {
        // 失敗したら次の prefetch でもう一度取りに行く
        if (generation !== this.generation || this.blocks.get(index) !== block) return;
        block.pending = false;
        if (!block.data) this.blocks.delete(index);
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
