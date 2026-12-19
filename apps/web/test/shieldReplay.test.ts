import { closeRoutes, createRace, executeRace, isVirusLine, resolveBuilds, setRoute, type EdgePair, type Point, type RaceState } from '@delipake/core';
import { describe, expect, it } from 'vitest';
import { virusesAt } from '../src/race/controller';

const p = (x: number, y: number): Point => ({ x, y });
const row = (y: number, x1: number, x2: number): EdgePair[] =>
  Array.from({ length: x2 - x1 }, (_, i) => [p(x1 + i, y), p(x1 + i + 1, y)]);

function route(s: RaceState, player: string, points: Point[]): RaceState {
  const r = setRoute(s, player, points);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

describe('shield replay', () => {
  it('shows the shield from the trap step, and shows it breaking at the step it stops a virus', () => {
    let s = createRace({
      config: { width: 9, height: 2 },
      players: [
        { id: 'A', start: p(3, 0), checkpoints: [p(8, 1)] },
        { id: 'B', start: p(0, 1), checkpoints: [p(8, 1)] },
      ],
      initialEdges: [...row(0, 0, 7), ...row(1, 0, 8)],
      viruses: [p(7, 0)],
    });
    // A は (4,0) で B の検問に引っかかって盾をもらい、3歩目に動いてきたウイルスを盾で防ぐ
    s = { ...s, traps: [{ owner: 'B', at: p(4, 0), revealed: false }] };
    s = resolveBuilds(s);
    // 締め切りでウイルスが張った線は外して、上の行だけを動かす
    s = { ...s, edges: s.edges.filter((e) => !isVirusLine(e)) };
    s = route(s, 'A', [p(3, 0), p(4, 0), p(5, 0)]);
    s = route(s, 'B', [p(0, 1), p(1, 1), p(2, 1), p(3, 1), p(4, 1)]);
    const base = closeRoutes(s);
    const { frames } = executeRace(base);
    expect(virusesAt(base, frames, 0)).toMatchObject({ shields: [], shielded: [] });
    expect(virusesAt(base, frames, 1)).toMatchObject({ shields: ['A'], shielded: [] });
    expect(virusesAt(base, frames, 2)).toMatchObject({ shields: ['A'], shielded: [] });
    const hit = virusesAt(base, frames, 3);
    expect(hit).toMatchObject({ shields: [], shielded: ['A'], infected: [] });
    // ウイルスは来た点 (5,0) へはじかれている
    expect(hit.viruses[0]).toMatchObject({ at: p(5, 0), prev: p(4, 0), state: 'active' });
  });
});
