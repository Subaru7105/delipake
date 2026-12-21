import { describe, expect, it } from 'vitest';
import { executionMoods } from './RaceScreen';

const at = (x: number, y: number) => ({ x, y });

describe('実行中のコマの気分', () => {
  const routes = new Map([
    ['P1', [at(0, 0), at(1, 0), at(2, 0)]],
    ['P2', [at(0, 1), at(1, 1), at(2, 1)]],
    ['P3', [at(0, 2), at(1, 2), at(2, 2)]],
    ['P4', [at(0, 3)]],
  ]);

  it('道の終わりまで進めたら ♪、止められたらもやもや、動いている途中と待つ人は出さない', () => {
    const moods = executionMoods(
      [
        { player: 'P1', position: at(2, 0), finished: false },
        { player: 'P2', position: at(1, 1), finished: false, trapped: true },
        { player: 'P3', position: at(1, 2), finished: false },
        { player: 'P4', position: at(0, 3), finished: false },
      ],
      routes,
      [],
    );
    expect([...moods]).toEqual([
      ['P1', 'happy'],
      ['P2', 'grumpy'],
    ]);
  });

  it('ウイルスで再送・盾で止まった人はもやもや、道の途中でゴールした人は ♪', () => {
    const moods = executionMoods(
      [
        { player: 'P1', position: at(1, 0), finished: true },
        { player: 'P2', position: at(0, 1), finished: false },
        { player: 'P3', position: at(1, 2), finished: false },
      ],
      routes,
      ['P2', 'P3'],
    );
    expect(moods.get('P1')).toBe('happy');
    expect(moods.get('P2')).toBe('grumpy');
    expect(moods.get('P3')).toBe('grumpy');
  });

  it('実行中でなければ（道がなければ）何も出さない', () => {
    expect(executionMoods([{ player: 'P1', position: at(2, 0), finished: false }], null, []).size).toBe(0);
  });
});
