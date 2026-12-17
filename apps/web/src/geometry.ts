import type { GameConfig, Point } from '@delipake/core';

/** 論理座標1マスあたりの SVG ユーザー単位 */
export const CELL = 100;
export const MARGIN = 60;
export const NODE_R = 9;
/** 線のタップ判定の太さ（見た目より広く取る） */
export const HIT_THICKNESS = 64;

export const toPx = (n: number): number => MARGIN + n * CELL;

export function boardSize(config: Pick<GameConfig, 'width' | 'height'>) {
  return {
    width: MARGIN * 2 + (config.width - 1) * CELL,
    height: MARGIN * 2 + (config.height - 1) * CELL,
  };
}

/** 隣接2ノード間の「線を張れる場所」 */
export interface Slot {
  readonly a: Point;
  readonly b: Point;
}

export function allSlots(config: Pick<GameConfig, 'width' | 'height'>): Slot[] {
  const slots: Slot[] = [];
  for (let y = 0; y < config.height; y++) {
    for (let x = 0; x < config.width; x++) {
      if (x + 1 < config.width) slots.push({ a: { x, y }, b: { x: x + 1, y } });
      if (y + 1 < config.height) slots.push({ a: { x, y }, b: { x, y: y + 1 } });
    }
  }
  return slots;
}
