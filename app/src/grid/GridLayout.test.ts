import { describe, expect, it } from "vitest";
import type { TableInfo } from "../shared/protocol";
import { DEFAULT_FORMAT } from "../shared/schema";
import { GridLayout } from "./GridLayout";
import { GHOST_WIDTH, TRANSPOSED_CELL_WIDTH } from "./gridTypes";
import { theme } from "./theme";

const WIDTHS = [100, 150, 60, 200, 120, 180];
const HEADER = theme.headerHeight;
const ROW = theme.rowHeight;
const BAR = theme.scrollbarSize;
const LEFT = 48;

function table(rowCount = 1000, frozenColumns = 0, widths = WIDTHS): TableInfo {
  return {
    id: "t",
    name: "表",
    rowCount,
    frozenColumns,
    readOnly: false,
    rowStripes: false,
    columnStripes: false,
    summary: {},
    columns: widths.map((width, i) => ({ id: `c${i}`, name: `列${i + 1}`, type: "text", format: DEFAULT_FORMAT, options: [], width })),
    undecided: [],
    dataRows: rowCount,
    dataColumns: widths.length,
    revision: 1,
  };
}

/** 画面上で width × height の広さに置いた表 */
function layoutOf(options: { rows?: number; frozen?: number; zoom?: number; transposed?: boolean; width?: number; height?: number } = {}): GridLayout {
  const l = new GridLayout();
  l.setTable(table(options.rows, options.frozen));
  l.setZoom(options.zoom ?? 1);
  if (options.transposed) {
    l.setNameWidth(130);
    l.setTransposed(true);
  }
  l.resize(options.width ?? 500, options.height ?? 400);
  return l;
}

const never = () => false;
const always = () => true;

describe("列の固定・表示倍率・入れ替えの組み合わせ", () => {
  // どの組み合わせでも、描いたセルの場所を押せば、そのセルになる（描く位置と押した位置の計算が食い違わない）
  for (const transposed of [false, true])
    for (const frozen of [0, 2])
      for (const zoom of [0.5, 1, 1.7])
        for (const [sx, sy] of [[0, 0], [130, 45], [1e9, 1e9]] as const)
          it(`入れ替え ${transposed}・固定 ${frozen}列・倍率 ${zoom}・スクロール ${sx}, ${sy}`, () => {
            const l = layoutOf({ rows: 40, frozen, zoom, transposed });
            l.scrollTo(sx, sy);
            const right = l.leftWidth() + l.bodyWidth();
            const bottom = l.topHeight() + l.bodyHeight();
            let shown = 0;
            for (let row = 0; row < l.rows; row++)
              for (let col = 0; col < l.cols; col++) {
                const rect = l.cellRect(row, col);
                if (!rect) continue;
                shown++;
                // 見えている部分の真ん中（固定した列・見出し・画面の端に隠れた部分を除く）
                const x0 = Math.max(rect.x, transposed ? l.nameWidth : col < l.frozen ? l.rowNumberWidth : l.frozenRight());
                const x = (x0 + Math.min(rect.x + rect.w, right)) / 2;
                const y = (Math.max(rect.y, l.topHeight()) + Math.min(rect.y + rect.h, bottom)) / 2;
                expect(l.hitTest(x, y, never)).toEqual({ kind: "cell", row, col });
                expect(l.cellAtPoint(x, y)).toEqual({ row, col });
              }
            expect(shown).toBeGreaterThan(0);
          });
});

describe("セルの位置", () => {
  it("固定した列は横にスクロールせず、ほかの列は固定した列の下に隠れたら null", () => {
    const l = layoutOf({ frozen: 1 });
    l.scrollTo(160, 0);
    expect(l.cellRect(0, 0)).toEqual({ x: LEFT, y: HEADER, w: 100, h: ROW });
    expect(l.cellRect(0, 1)).toBeNull();
    expect(l.cellRect(0, 2)).toEqual({ x: LEFT + 100 + 150 - 160, y: HEADER, w: 60, h: ROW });
  });

  it("一番下の空の行・右端の空の列も位置を持つ。入れ替えた表示では持たない", () => {
    const l = layoutOf({ rows: 3, width: 1200 });
    expect(l.cellRect(3, 0)).not.toBeNull();
    expect(l.cellRect(4, 0)).toBeNull();
    expect(l.cellRect(0, WIDTHS.length)?.w).toBe(GHOST_WIDTH);
    l.setTransposed(true);
    expect(l.cellRect(3, 0)).toBeNull();
    expect(l.cellRect(0, WIDTHS.length)).toBeNull();
  });

  it("入れ替えた表示では、元の行が横、元の列が縦に並ぶ", () => {
    const l = layoutOf({ transposed: true, width: 800 });
    expect(l.cellRect(2, 1)).toEqual({ x: 130 + TRANSPOSED_CELL_WIDTH * 2, y: ROW * 2, w: TRANSPOSED_CELL_WIDTH, h: ROW });
  });

  it("表示倍率を上げると、倍率 1 の単位での広さが狭くなる", () => {
    const l = layoutOf({ zoom: 2 });
    expect([l.width, l.height]).toEqual([250, 200]);
    expect(l.bodyHeight()).toBe(200 - HEADER - ROW - BAR);
  });
});

describe("スクロール", () => {
  it("範囲に収め、位置が変わったときだけ true を返す", () => {
    const l = layoutOf();
    expect(l.scrollTo(-10, -10)).toBe(false);
    expect(l.scrollTo(1e9, 1e9)).toBe(true);
    // 右の端・下の端まで（空の列と空の行を含む）
    const total = WIDTHS.reduce((a, b) => a + b, 0) + GHOST_WIDTH;
    expect(l.scrollX).toBe(total - l.bodyWidth());
    expect(l.scrollY).toBe(1001 * ROW - l.bodyHeight());
    expect(l.scrollTo(1e9, 1e9)).toBe(false);
  });

  it("セルが見えるところまで動かす。見えていれば動かさない", () => {
    const l = layoutOf({ frozen: 1 });
    expect(l.reveal({ row: 2, col: 1 })).toBe(false);
    expect(l.reveal({ row: 500, col: 4 })).toBe(true);
    const rect = l.cellRect(500, 4)!;
    expect(rect.y + rect.h).toBe(HEADER + l.bodyHeight());
    expect(rect.x + rect.w).toBe(LEFT + l.bodyWidth());
    expect(l.isColumnShown(4)).toBe(true);
    expect(l.isColumnShown(1)).toBe(false);
    // 左・上へ戻るときは、固定した列のすぐ右・見出しのすぐ下
    l.reveal({ row: 10, col: 1 });
    expect(l.cellRect(10, 1)).toMatchObject({ x: l.frozenRight(), y: HEADER });
  });

  it("固定した列を見せるために、横には動かさない", () => {
    const l = layoutOf({ frozen: 2 });
    l.scrollTo(200, 0);
    expect(l.reveal({ row: 0, col: 0 })).toBe(false);
    expect(l.scrollX).toBe(200);
  });

  it("入れ替えた表示でも、セルが見えるところまで動かす", () => {
    const l = layoutOf({ transposed: true, height: 150 });
    expect(l.reveal({ row: 20, col: 5 })).toBe(true);
    const rect = l.cellRect(20, 5)!;
    expect(rect.x + rect.w).toBe(l.nameWidth + l.bodyWidth());
    expect(rect.y + rect.h).toBe(l.topHeight() + l.bodyHeight());
  });

  it("表が広くなっても横の位置は変えず、左へスクロールした分だけ右の空きを詰める", () => {
    const l = layoutOf();
    l.scrollTo(1e9, 0);
    const x = l.scrollX;
    l.resize(700, 400);
    l.scrollTo(l.scrollX, 0);
    expect(l.scrollX).toBe(x);
    l.scrollTo(x - 50, 0);
    expect(l.scrollX).toBe(x - 50);
    // 詰めた分は、右へ戻しても戻らない
    l.scrollTo(x, 0);
    expect(l.scrollX).toBe(x - 50);
    // 別のテーブルに変えたら、空きはなくなる
    l.resetScroll();
    l.scrollTo(1e9, 0);
    expect(l.scrollX).toBe(x - 200);
  });

  it("つまみを端から端まで動かすと、スクロールも端から端まで動く。中身が収まるときは null", () => {
    const l = layoutOf();
    expect(l.scrollFromThumb("y", 0)).toBe(0);
    expect(l.scrollFromThumb("y", 1e9)).toBe(1001 * ROW - l.bodyHeight());
    l.scrollTo(120, 0);
    expect(l.scrollFromThumb("x", l.horizontalThumb()!.start)).toBeCloseTo(120);
    expect(layoutOf({ rows: 2 }).scrollFromThumb("y", 10)).toBeNull();
  });
});

describe("表に入りきる列までの固定", () => {
  /** 固定した列の右に、列1つ分がちょうど残る広さ（列 count までの幅の合計 + 行番号 + スクロールバー + 120） */
  const widthFor = (count: number) => LEFT + WIDTHS.slice(0, count).reduce((a, b) => a + b, 0) + GHOST_WIDTH + BAR;

  it("固定していない列のために列1つ分が残る数まで減らし、広くなれば元の数に戻す", () => {
    const l = layoutOf({ frozen: 4, width: widthFor(4) });
    expect([l.frozen, l.unfitFrozen()]).toEqual([4, 0]);
    expect(l.scrollViewWidth()).toBe(GHOST_WIDTH);
    l.resize(widthFor(4) - 1, 400);
    expect([l.frozen, l.unfitFrozen()]).toEqual([3, 1]);
    // 設定を変える前にも、固定できる数が分かる
    expect([l.fittingFrozen(2), l.fittingFrozen(5)]).toEqual([2, 3]);
    expect(l.frozenRight()).toBe(LEFT + 310);
    // 最初の列も入らなければ、固定しない
    l.resize(widthFor(1) - 1, 400);
    expect([l.frozen, l.unfitFrozen()]).toEqual([0, 4]);
    l.resize(widthFor(4), 400);
    expect([l.frozen, l.unfitFrozen()]).toEqual([4, 0]);
  });

  it("固定する列が減っても、横の位置とスクロールできる範囲は変わらない", () => {
    const l = layoutOf({ frozen: 3, width: widthFor(3) });
    l.scrollTo(1e9, 0);
    const right = l.columnX(WIDTHS.length) + GHOST_WIDTH;
    expect(right).toBe(LEFT + l.bodyWidth());
    const x = l.scrollX;
    l.resize(widthFor(3) - 1, 400);
    l.scrollTo(l.scrollX, 0);
    expect(l.frozen).toBe(2);
    expect(l.scrollX).toBe(x);
    l.scrollTo(1e9, 0);
    expect(l.scrollX).toBe(x + 1);
  });

  it("行番号の欄が広がったとき・表示倍率を上げたときも決め直す", () => {
    const l = layoutOf({ frozen: 2, width: widthFor(2) });
    l.setRowNumberWidth(LEFT + 10);
    expect(l.frozen).toBe(1);
    l.setRowNumberWidth(LEFT);
    expect(l.frozen).toBe(2);
    l.setZoom(1.5);
    l.resize(widthFor(2), 400);
    expect(l.frozen).toBe(1);
  });

  it("幅をドラッグしているあいだは変えず、テーブルの情報が届いたら決め直す", () => {
    const l = layoutOf({ frozen: 2, width: widthFor(2) });
    l.setColumnWidth(0, 200);
    expect(l.frozen).toBe(2);
    l.setTable(table(1000, 2, [200, ...WIDTHS.slice(1)]));
    expect(l.frozen).toBe(1);
  });

  it("広さが決まる前は減らさない", () => {
    const l = new GridLayout();
    l.setTable(table(10, 4));
    expect([l.frozen, l.unfitFrozen()]).toEqual([4, 0]);
  });
});

describe("列の幅", () => {
  it("幅を変えると、右の列の位置・固定した列の幅もすぐに変わる。元のテーブルの情報は変えない", () => {
    const l = layoutOf({ frozen: 1 });
    const meta = l.table!.columns[0]!;
    l.setColumnWidth(0, 140);
    expect(l.frozenRight()).toBe(LEFT + 140);
    expect(l.columnX(1)).toBe(LEFT + 140);
    expect(meta.width).toBe(100);
  });
});

describe("押した場所", () => {
  const l = layoutOf({ rows: 5, frozen: 1 });

  it("左上の角・行番号・見出し・境目・集計行・何もないところを見分ける", () => {
    expect(l.hitTest(10, 10, never)).toEqual({ kind: "corner" });
    expect(l.hitTest(10, HEADER + ROW * 2 + 5, never)).toEqual({ kind: "rowHeader", row: 2 });
    expect(l.hitTest(LEFT + 60, 34, never)).toEqual({ kind: "header", col: 0 });
    expect(l.hitTest(LEFT + 100 - 2, 34, never)).toEqual({ kind: "resize", col: 0 });
    expect(l.hitTest(10, l.summaryTop() + 5, never)).toEqual({ kind: "summary", col: -1 });
    expect(l.hitTest(LEFT + 120, l.summaryTop() + 5, never)).toEqual({ kind: "summary", col: 1 });
    expect(l.hitTest(LEFT + 60, HEADER + ROW * 7, never)).toEqual({ kind: "none" });
    expect(l.hitTest(499, HEADER + 5, never)).toEqual({ kind: "none" });
  });

  it("見出しのボタンは、押せるときだけボタンとして返す。狭い列にはない", () => {
    const center = (b: { x: number; y: number; size: number }) => [b.x + b.size / 2, b.y + b.size / 2] as const;
    expect(l.hitTest(...center(l.headerButtonRect(1, "sort")!), always)).toEqual({ kind: "sortButton", col: 1 });
    expect(l.hitTest(...center(l.headerButtonRect(1, "filter")!), always)).toEqual({ kind: "filterButton", col: 1 });
    expect(l.hitTest(...center(l.headerButtonRect(1, "sort")!), never)).toEqual({ kind: "header", col: 1 });
    expect(l.hitTest(...center(l.typeIconRect(1)!), never)).toEqual({ kind: "typeIcon", col: 1 });
    expect(l.headerButtonRect(2, "sort")).toBeNull();
    expect(l.typeIconRect(WIDTHS.length)).toBeNull();
  });

  it("入れ替えた表示では、上の帯が元の行、左の欄が元の列の見出しになる", () => {
    const t = layoutOf({ rows: 2, transposed: true, width: 800 });
    expect(t.hitTest(10, 10, never)).toEqual({ kind: "corner" });
    expect(t.hitTest(130 + TRANSPOSED_CELL_WIDTH + 5, 10, never)).toEqual({ kind: "rowHeader", row: 1 });
    expect(t.hitTest(130 + TRANSPOSED_CELL_WIDTH * 2 + 5, 10, never)).toEqual({ kind: "none" });
    expect(t.hitTest(10, ROW * 3 + 5, never)).toEqual({ kind: "header", col: 2 });
  });

  it("ドラッグで表の外へ出ても、端のセルを返す", () => {
    expect(l.cellAtPoint(-100, -100)).toEqual({ row: 0, col: 0 });
    expect(l.cellAtPoint(1e6, 1e6)).toEqual({ row: 5, col: WIDTHS.length });
    expect(new GridLayout().cellAtPoint(0, 0)).toBeNull();
  });
});

describe("列を移すドラッグ", () => {
  it("列の真ん中より左なら左の境目、右なら右の境目。右端の空の列より右へは落とせない", () => {
    const l = layoutOf({ width: 1200 });
    expect(l.dropGap(0)).toBe(0);
    expect(l.dropGap(LEFT + 40)).toBe(0);
    expect(l.dropGap(LEFT + 60)).toBe(1);
    expect(l.dropGap(1190)).toBe(WIDTHS.length);
    expect(l.gapX(1)).toBe(LEFT + 100);
    expect(l.gapX(WIDTHS.length)).toBe(LEFT + WIDTHS.reduce((a, b) => a + b, 0));
  });

  it("固定した列の下に隠れた境目の線は、固定した列の右端に出す", () => {
    const l = layoutOf({ frozen: 1 });
    l.scrollTo(200, 0);
    expect(l.gapX(2)).toBe(l.frozenRight());
  });
});
