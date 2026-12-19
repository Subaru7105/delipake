import { describe, expect, it } from 'vitest';
import { TokenBucket, WindowLimiter } from '../src/limits.js';

describe('TokenBucket', () => {
  it('allows a burst up to the capacity, then refills at the given rate', () => {
    let now = 0;
    const b = new TokenBucket(3, 2, () => now);
    expect([b.take(), b.take(), b.take(), b.take()]).toEqual([true, true, true, false]);
    now = 500; // 毎秒2回 → 0.5秒で1回分
    expect(b.take()).toBe(true);
    expect(b.take()).toBe(false);
    now = 10_000; // たまるのは capacity まで
    expect([b.take(), b.take(), b.take(), b.take()]).toEqual([true, true, true, false]);
  });
});

describe('WindowLimiter', () => {
  it('counts per key within the window', () => {
    let now = 0;
    const w = new WindowLimiter(2, 1_000, () => now);
    expect([w.take('a'), w.take('a'), w.take('a')]).toEqual([true, true, false]);
    expect(w.take('b')).toBe(true);
    now = 999;
    expect(w.take('a')).toBe(false);
    now = 1_000;
    expect(w.take('a')).toBe(true);
  });
});
