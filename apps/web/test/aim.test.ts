import { createStandardGame, DIRS, inBounds, step, type GameState } from '@delipake/core';
import { describe, expect, it } from 'vitest';
import { availability } from '../src/game/aim';

const game = createStandardGame(['P1', 'P2']);
const packet = game.packets.find((p) => p.player === 'P1')!;

describe('availability（スティックに出す各方向の状態）', () => {
  it('プレイヤーがいなければ null', () => {
    expect(availability(game, null)).toBeNull();
  });

  it('4方向それぞれについて、盤面の内外を返す', () => {
    const a = availability(game, 'P1')!;
    expect(Object.keys(a).sort()).toEqual([...DIRS].sort());
    for (const d of DIRS) expect(a[d].inBounds).toBe(inBounds(game.config, step(packet.position, d)));
  });

  it('この手番の下書き（つなぐ）を反映する', () => {
    const before = availability(game, 'P1')!;
    // 盤面の中にある、まだ線のない隣をつなぐ予定にする
    const dir = DIRS.find((d) => before[d].inBounds && !before[d].open)!;
    const next = step(packet.position, dir);
    const drafted: GameState = { ...game, turnEdits: { adds: [[packet.position, next]], removes: [] } };
    expect(availability(drafted, 'P1')![dir].open).toBe(true);
  });

  it('この手番の下書き（切る）を反映する', () => {
    const before = availability(game, 'P1')!;
    const dir = DIRS.find((d) => before[d].open);
    if (!dir) return; // 初期配置で線につながっていない席なら確かめようがない
    const next = step(packet.position, dir);
    const drafted: GameState = { ...game, turnEdits: { adds: [], removes: [[packet.position, next]] } };
    expect(availability(drafted, 'P1')![dir].open).toBe(false);
  });
});
