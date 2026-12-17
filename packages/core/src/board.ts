import type { Edge, GameConfig, Point } from './types.js';

export const nodeKey = (p: Point): string => `${p.x},${p.y}`;

/** 向きに依存しないエッジのキー */
export function edgeKey(a: Point, b: Point): string {
  const ka = nodeKey(a);
  const kb = nodeKey(b);
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

export const samePoint = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

export function inBounds(config: Pick<GameConfig, 'width' | 'height'>, p: Point): boolean {
  return Number.isInteger(p.x) && Number.isInteger(p.y) &&
    p.x >= 0 && p.y >= 0 && p.x < config.width && p.y < config.height;
}

/** 上下左右に隣接しているか（斜めは不可） */
export function isAdjacent(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;
}

export function manhattan(a: Point, b: Point): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** エッジの存在判定を O(1) で行うための索引 */
export class EdgeIndex {
  private readonly keys: Set<string>;

  constructor(edges: readonly Edge[]) {
    this.keys = new Set(edges.map((e) => edgeKey(e.a, e.b)));
  }

  has(a: Point, b: Point): boolean {
    return this.keys.has(edgeKey(a, b));
  }
}

export function findEdge(edges: readonly Edge[], a: Point, b: Point): Edge | undefined {
  const key = edgeKey(a, b);
  return edges.find((e) => edgeKey(e.a, e.b) === key);
}
