import type { BoardSize, Point } from './types.js';

export const nodeKey = (p: Point): string => `${p.x},${p.y}`;

/** 向きに依存しない線のキー */
export function edgeKey(a: Point, b: Point): string {
  const ka = nodeKey(a);
  const kb = nodeKey(b);
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

export const samePoint = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

export function inBounds(size: BoardSize, p: Point): boolean {
  return Number.isInteger(p.x) && Number.isInteger(p.y) && p.x >= 0 && p.y >= 0 && p.x < size.width && p.y < size.height;
}

/** 上下左右に隣接しているか（斜めは不可） */
export function isAdjacent(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;
}

export function manhattan(a: Point, b: Point): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}
