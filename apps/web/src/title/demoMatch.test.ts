import { describe, expect, it } from 'vitest';
import { simulateDemoMatch } from './demoMatch';

describe('タイトルで流すCPUどうしの対戦', () => {
  it('最後まで進み、ターンがつながっている（前のターンの結果が次のターンの元）', () => {
    const turns = simulateDemoMatch(['P1', 'P2', 'P3', 'P4'], 12345);
    expect(turns.length).toBeGreaterThan(1);
    expect(turns.at(-1)!.next.phase).toBe('finished');
    expect(turns.every((t) => t.frames.length > 0 || t === turns.at(-1))).toBe(true);
    for (let i = 1; i < turns.length; i++) expect(turns[i]!.base.turn).toBe(turns[i - 1]!.next.turn);
  });

  it('種が違えば、違う試合になる', () => {
    const a = simulateDemoMatch(['P1', 'P2', 'P3', 'P4'], 1);
    const b = simulateDemoMatch(['P1', 'P2', 'P3', 'P4'], 2);
    expect(JSON.stringify(a[0]!.base.edges)).not.toBe(JSON.stringify(b[0]!.base.edges));
  });
});
