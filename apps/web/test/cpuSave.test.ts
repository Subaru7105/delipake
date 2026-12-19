import { closeRoutes, createStandardRace, executeRace, resolveBuilds } from '@delipake/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCpuGame, loadCpuGame, saveCpuGame } from '../src/race/cpuSave';

/** テスト用の localStorage（Node には無いので、メモリに持つ） */
function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
  };
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
});

describe('CPU対戦の途中経過', () => {
  it('盤面と実行の途中を保存して、同じものを読み戻せる', () => {
    const race = resolveBuilds(createStandardRace(['P1', 'P2', 'P3'], undefined, 7));
    const closed = closeRoutes(race);
    const { state: next, frames } = executeRace(closed);
    saveCpuGame({ race: closed, execution: { base: closed, next, frames, routes: [['P1', [{ x: 0, y: 0 }]]] }, timerEnabled: false });
    const loaded = loadCpuGame();
    expect(loaded?.race).toEqual(closed);
    expect(loaded?.execution?.next).toEqual(next);
    expect(loaded?.execution?.frames).toEqual(frames);
    expect(loaded?.execution?.routes).toEqual([['P1', [{ x: 0, y: 0 }]]]);
    expect(loaded?.timerEnabled).toBe(false);
  });

  it('終わった試合・壊れた保存・形の古い保存は読まない', () => {
    const race = createStandardRace(['P1', 'P2'], undefined, 3);
    saveCpuGame({ race: { ...race, phase: 'finished' }, execution: null, timerEnabled: true });
    expect(loadCpuGame()).toBeNull();
    localStorage.setItem('delipake.cpu.v1', '{not json');
    expect(loadCpuGame()).toBeNull();
    localStorage.setItem('delipake.cpu.v1', JSON.stringify({ v: 0, race, execution: null, timerEnabled: true }));
    expect(loadCpuGame()).toBeNull();
    saveCpuGame({ race, execution: null, timerEnabled: true });
    expect(loadCpuGame()?.race.turn).toBe(1);
    clearCpuGame();
    expect(loadCpuGame()).toBeNull();
  });
});
