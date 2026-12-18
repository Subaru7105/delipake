export type PlayerId = string;

/** 盤面上の論理座標。描画座標とは独立。y は下が正。 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** 隣り合う2点の組（線の場所） */
export type EdgePair = readonly [Point, Point];

/** 盤面の大きさ（点の数） */
export interface BoardSize {
  /** 横方向の点の数 */
  readonly width: number;
  /** 縦方向の点の数 */
  readonly height: number;
}
