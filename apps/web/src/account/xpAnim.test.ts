import { describe, expect, it } from 'vitest';
import { rankIn } from '../race/useCpuBonus';
import { loadSeenXp, saveSeenXp, xpAnimMs, xpAt, xpStartFor } from './xpAnim';

const memory = () => {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
};

describe('経験値の演出', () => {
  it('始めは前の値、終わりは後の値で、途中は増える一方', () => {
    expect(xpAt(40, 70, 0)).toBe(40);
    expect(xpAt(40, 70, 1)).toBe(70);
    expect(xpAt(40, 70, 2)).toBe(70);
    let prev = 40;
    for (let t = 0; t <= 1; t += 0.05) {
      const v = xpAt(40, 70, t);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it('レベルをまたぐと長めに伸ばす（長くても2.6秒）', () => {
    expect(xpAnimMs(40, 70)).toBeGreaterThan(xpAnimMs(10, 30));
    expect(xpAnimMs(0, 100_000)).toBe(2600);
  });

  it('プロフィールは、同じアカウントで前に見た値が少なければそこから伸ばす', () => {
    const s = memory();
    expect(loadSeenXp('12345678', s)).toBeNull();
    saveSeenXp('12345678', 40, s);
    expect(loadSeenXp('12345678', s)).toBe(40);
    expect(loadSeenXp('99999999', s)).toBeNull();
    expect(xpStartFor(40, 85)).toBe(40);
    expect(xpStartFor(null, 85)).toBe(85);
    // 引継ぎなどで前より少なくなっていたら、伸ばさない
    expect(xpStartFor(120, 85)).toBe(85);
  });

  it('順位表から自分の順位を出す（同着は同じ順位）', () => {
    expect(rankIn([['b'], ['a', 'c'], ['d']], 'a')).toBe(2);
    expect(rankIn([['b'], ['a', 'c'], ['d']], 'd')).toBe(4);
    expect(rankIn(null, 'a')).toBe(0);
  });
});
