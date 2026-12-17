import type { Dir, Point } from './types.js';

/** 時計回りの順 */
export const DIRS: readonly Dir[] = ['N', 'E', 'S', 'W'];

export const DELTA: Readonly<Record<Dir, Point>> = {
  N: { x: 0, y: -1 },
  E: { x: 1, y: 0 },
  S: { x: 0, y: 1 },
  W: { x: -1, y: 0 },
};

function rotate(d: Dir, quarterTurns: number): Dir {
  const i = DIRS.indexOf(d);
  return DIRS[(i + quarterTurns) % 4] as Dir;
}

export const turnRight = (d: Dir): Dir => rotate(d, 1);
export const reverse = (d: Dir): Dir => rotate(d, 2);
export const turnLeft = (d: Dir): Dir => rotate(d, 3);

/** 直進優先ルールの探索順：直進 → 右折 → 左折 → 引き返し */
export function priorityOrder(heading: Dir): readonly Dir[] {
  return [heading, turnRight(heading), turnLeft(heading), reverse(heading)];
}

export function step(p: Point, d: Dir): Point {
  const delta = DELTA[d];
  return { x: p.x + delta.x, y: p.y + delta.y };
}
