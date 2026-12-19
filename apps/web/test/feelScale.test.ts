import { describe, expect, it } from 'vitest';
import { SCALE_TOP, scaleNote } from '../src/feel/feel';

describe('scaleNote（ルートの歩数で上がる音階）', () => {
  const C = 523.25;
  it('ドレミファソラシド と1歩ごとに上がる', () => {
    const semis = [0, 2, 4, 5, 7, 9, 11, 12].map((s) => C * 2 ** (s / 12));
    semis.forEach((f, n) => expect(scaleNote(C, n)).toBeCloseTo(f, 6));
  });
  it('音は歩くほど高くなり、2オクターブ上のドで頭打ちになる', () => {
    for (let n = 1; n <= SCALE_TOP; n++) expect(scaleNote(C, n)).toBeGreaterThan(scaleNote(C, n - 1));
    expect(scaleNote(C, SCALE_TOP)).toBeCloseTo(C * 4, 6);
    expect(scaleNote(C, SCALE_TOP + 5)).toBe(scaleNote(C, SCALE_TOP));
    expect(scaleNote(C, -3)).toBe(C);
  });
});
