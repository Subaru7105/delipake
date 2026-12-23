import { beforeEach, describe, expect, it } from 'vitest';
import { simulateDemoMatch } from '../title/demoMatch';
import { loadReplay, ReplayRecorder, saveReplay } from './replaySave';

/** テストは Node で動くので、端末の保存先（localStorage）の代わりを置く */
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

const NAMES = new Map([['P1', 'あなた'], ['P2', 'ハコスケ']]);

describe('前回の試合の記録', () => {
  beforeEach(() => {
    globalThis.localStorage = memoryStorage();
  });

  it('1ターン目から最後まで集めた試合を保存して、読み直せる', () => {
    const match = simulateDemoMatch(['P1', 'P2'], 7);
    const rec = new ReplayRecorder();
    for (const t of match) rec.add(t.base, t.frames);
    const final = match.at(-1)!.next;
    const replay = rec.finish(final, 'P1', NAMES, 123)!;
    expect(replay.turns).toHaveLength(match.length);
    expect(replay.rank).toBeGreaterThan(0);
    // 同じ試合で2回は保存しない
    expect(rec.finish(final, 'P1', NAMES, 124)).toBeNull();
    saveReplay(replay);
    const loaded = loadReplay()!;
    expect(loaded.me).toBe('P1');
    expect(loaded.turns).toHaveLength(match.length);
    expect(loaded.turns[0]!.base.turn).toBe(1);
    expect(loaded.names).toEqual([...NAMES.entries()]);
  });

  it('途中から集めた試合は保存しない。再戦が始まると集め直す', () => {
    const match = simulateDemoMatch(['P1', 'P2'], 9);
    const rec = new ReplayRecorder();
    for (const t of match.slice(1)) rec.add(t.base, t.frames);
    expect(rec.finish(match.at(-1)!.next, 'P1', NAMES, 1)).toBeNull();
    // 再戦（1ターン目から）
    for (const t of match) rec.add(t.base, t.frames);
    expect(rec.finish(match.at(-1)!.next, 'P1', NAMES, 2)!.turns).toHaveLength(match.length);
  });

  it('壊れた保存・形の古い保存は読まない', () => {
    localStorage.setItem('delipake.replay.v1', '{oops');
    expect(loadReplay()).toBeNull();
    localStorage.setItem('delipake.replay.v1', JSON.stringify({ v: 0, me: 'P1', names: [], turns: [{}] }));
    expect(loadReplay()).toBeNull();
    localStorage.setItem('delipake.replay.v1', JSON.stringify({ v: 1, me: 'P1', names: [], turns: [{ base: {}, frames: [] }] }));
    expect(loadReplay()).toBeNull();
  });
});
