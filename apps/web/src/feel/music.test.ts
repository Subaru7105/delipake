import { describe, expect, it } from 'vitest';
import { eighthNotes, LOOP_EIGHTHS } from './music';

const all = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => eighthNotes(from + i));

describe('対戦の BGM の譜面', () => {
  it('8小節で一回りする（同じ位置なら同じ音）', () => {
    for (let k = 0; k < LOOP_EIGHTHS; k++) expect(eighthNotes(k + LOOP_EIGHTHS)).toEqual(eighthNotes(k));
  });

  it('キックは拍ごと（8小節で32回）、スネアは2・4拍目（16回）', () => {
    const notes = all(0, LOOP_EIGHTHS).flat();
    expect(notes.filter((n) => n.kind === 'kick')).toHaveLength(32);
    expect(notes.filter((n) => n.kind === 'snare')).toHaveLength(16);
  });

  it('メロディ（矩形波）は前半4小節だけ。後半はベースとアルペジオとドラム', () => {
    const melody = (k: number) => eighthNotes(k).filter((n) => n.kind === 'tone' && n.wave === 'square' && n.gain === 0.05);
    expect(all(0, 32).some((_, i) => melody(i).length > 0)).toBe(true);
    for (let k = 32; k < 64; k++) expect(melody(k)).toEqual([]);
  });

  it('音はどれも8分音符の中に収まり、聞こえる高さ', () => {
    for (const n of all(0, LOOP_EIGHTHS).flat()) {
      expect(n.at).toBeGreaterThanOrEqual(0);
      expect(n.at).toBeLessThan(0.25);
      if (n.kind === 'tone') {
        expect(n.freq).toBeGreaterThan(50);
        expect(n.freq).toBeLessThan(4000);
      }
    }
  });
});
