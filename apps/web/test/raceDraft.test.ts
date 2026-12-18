import { createRace, EMPTY_BUILD, resolveBuilds, setBuild, type Point, type RaceState } from '@delipake/core';
import { describe, expect, it } from 'vitest';
import { toPx } from '../src/geometry';
import { cutBuild, drawBuild, followPointer, raceBubbleActions, stepRoute, truncateRoute } from '../src/race/draft';

const p = (x: number, y: number): Point => ({ x, y });

function race(): RaceState {
  return createRace({
    config: { width: 4, height: 2, stock: 2 },
    players: [
      { id: 'A', start: p(0, 0), checkpoints: [p(3, 0)] },
      { id: 'B', start: p(0, 1), checkpoints: [p(3, 1)] },
    ],
    initialEdges: [
      [p(0, 0), p(1, 0)],
      [p(1, 0), p(2, 0)],
      [p(2, 0), p(2, 1)],
    ],
  });
}

describe('build draft', () => {
  it('adds within the stock and toggles off when drawn again', () => {
    const s = race();
    const slot = { a: p(2, 0), b: p(3, 0) };
    const r = drawBuild(s, 'A', EMPTY_BUILD, slot);
    expect(r.ok && r.next.adds).toHaveLength(1);
    const again = r.ok ? drawBuild(s, 'A', r.next, slot) : r;
    expect(again.ok && again.next.adds).toHaveLength(0);
  });

  it('refuses beyond the stock', () => {
    const s = race();
    let b = EMPTY_BUILD;
    for (const slot of [{ a: p(0, 1), b: p(1, 1) }, { a: p(1, 1), b: p(2, 1) }]) {
      const r = drawBuild(s, 'A', b, slot);
      if (r.ok) b = r.next;
    }
    const r = drawBuild(s, 'A', b, { a: p(2, 0), b: p(3, 0) });
    expect(r.ok).toBe(false);
  });

  it('offers recycling for your own line and cutting for others', () => {
    let s = resolveBuilds((setBuild(race(), 'A', { adds: [[p(2, 0), p(3, 0)]], removes: [] }) as { state: RaceState }).state);
    s = { ...s, phase: 'build' };
    expect(raceBubbleActions(s, 'A', EMPTY_BUILD, { a: p(2, 0), b: p(3, 0) })[0]!.label).toContain('回収');
    expect(raceBubbleActions(s, 'B', EMPTY_BUILD, { a: p(2, 0), b: p(3, 0) })[0]!.label).toContain('切る');
    expect(raceBubbleActions(s, 'A', EMPTY_BUILD, { a: p(0, 1), b: p(1, 1) })[0]!.label).toContain('つなぐ');
    const cut = cutBuild(s, 'A', EMPTY_BUILD, { a: p(2, 0), b: p(3, 0) });
    expect(cut.ok && cut.next.removes).toHaveLength(1);
  });
});

describe('route drawing', () => {
  const s = (): RaceState => ({ ...race(), phase: 'route' });

  it('extends only along lines and steps back when returning', () => {
    const r = s();
    expect(stepRoute(r, [p(0, 0)], p(1, 0))).toEqual([p(0, 0), p(1, 0)]);
    expect(stepRoute(r, [p(0, 0)], p(0, 1))).toBeNull();
    expect(stepRoute(r, [p(0, 0), p(1, 0)], p(0, 0))).toEqual([p(0, 0)]);
  });

  it('follows a fast pointer one node at a time and stops where the line ends', () => {
    const route = followPointer(s(), [p(0, 0)], { x: toPx(3), y: toPx(0) });
    expect(route).toEqual([p(0, 0), p(1, 0), p(2, 0)]);
  });

  it('resumes from a point on the route', () => {
    const route = [p(0, 0), p(1, 0), p(2, 0), p(2, 1)];
    expect(truncateRoute(route, p(1, 0))).toEqual([p(0, 0), p(1, 0)]);
    expect(truncateRoute(route, p(2, 1))).toEqual(route);
    expect(truncateRoute(route, p(3, 1))).toBeNull();
  });
});
