import { createRace, EMPTY_BUILD, resolveBuilds, setBuild, type Point, type RaceState } from '@delipake/core';
import { describe, expect, it } from 'vitest';
import { toPx } from '../src/geometry';
import {
  cancelAddsBuild,
  drawBuild,
  followPointer,
  raceBubbleActions,
  recycleAllBuild,
  recycleBuild,
  stepRoute,
  trapBubbleActions,
  trapBuild,
  truncateRoute,
} from '../src/race/draft';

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

  it('offers cancelling every planned line once two or more are planned', () => {
    const s = race();
    const one = drawBuild(s, 'A', EMPTY_BUILD, { a: p(0, 1), b: p(1, 1) });
    const b1 = one.ok ? one.next : EMPTY_BUILD;
    expect(raceBubbleActions(s, 'A', b1, { a: p(0, 1), b: p(1, 1) }).map((a) => a.label)).toEqual(['つなぐのをやめる']);
    const two = drawBuild(s, 'A', b1, { a: p(1, 1), b: p(2, 1) });
    const b2 = two.ok ? two.next : EMPTY_BUILD;
    const labels = raceBubbleActions(s, 'A', b2, { a: p(0, 1), b: p(1, 1) }).map((a) => a.label);
    expect(labels).toEqual(['つなぐのをやめる', '↺ 全部やめる +2']);
    const none = cancelAddsBuild(b2);
    expect(none.ok && none.next.adds).toHaveLength(0);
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

  it('offers recycling for your own line and overpainting for others', () => {
    let s = resolveBuilds(
      (setBuild(race(), 'A', { adds: [[p(2, 0), p(3, 0)], [p(0, 1), p(1, 1)]], removes: [] }) as { state: RaceState }).state,
    );
    s = { ...s, phase: 'build' };
    const own = raceBubbleActions(s, 'A', EMPTY_BUILD, { a: p(2, 0), b: p(3, 0) }).map((a) => a.label);
    expect(own).toEqual(['♻ 回収 +1', '♻ 全部回収 +2']);
    expect(raceBubbleActions(s, 'B', EMPTY_BUILD, { a: p(2, 0), b: p(3, 0) }).map((a) => a.label)).toEqual(['重ね塗り']);
    expect(raceBubbleActions(s, 'A', EMPTY_BUILD, { a: p(1, 1), b: p(2, 1) })[0]!.label).toContain('つなぐ');
    const one = recycleBuild(s, 'A', EMPTY_BUILD, { a: p(2, 0), b: p(3, 0) });
    expect(one.ok && one.next.removes).toHaveLength(1);
    expect(recycleBuild(s, 'B', EMPTY_BUILD, { a: p(2, 0), b: p(3, 0) }).ok).toBe(false);
    const all = recycleAllBuild(s, 'A', one.ok ? one.next : EMPTY_BUILD);
    expect(all.ok && all.next.removes).toHaveLength(2);
  });

  it('places, moves and recycles the trap by tapping points', () => {
    const s = race();
    expect(trapBubbleActions(s, 'A', EMPTY_BUILD, p(1, 1))[0]!.label).toContain('置く');
    const placed = trapBuild(s, 'A', EMPTY_BUILD, p(1, 1));
    expect(placed.ok && placed.next.trap).toEqual(p(1, 1));
    const b = placed.ok ? placed.next : EMPTY_BUILD;
    expect(trapBubbleActions(s, 'A', b, p(2, 1))[0]!.label).toContain('移す');
    expect(trapBubbleActions(s, 'A', b, p(1, 1))[0]!.label).toContain('片づける');
    // 中継局・ゴール（相手のものも）には置けない
    expect(trapBubbleActions(s, 'A', b, p(3, 1))[0]).toMatchObject({ disabled: true });
    expect(trapBuild(s, 'A', b, p(3, 0))).toEqual({ ok: false, notice: '中継局とゴールには検問を置けません' });
    // 下書きのトラップをもう一度押すと、取りやめ（盤面には何もないので下書きから外れる）
    const undone = trapBuild(s, 'A', b, p(1, 1));
    expect(undone.ok && 'trap' in undone.next).toBe(false);

    // 盤面に仕掛けたトラップを押すと回収
    const after = { ...resolveBuilds((setBuild(s, 'A', b) as { state: RaceState }).state), phase: 'build' as const };
    const recycled = trapBuild(after, 'A', EMPTY_BUILD, p(1, 1));
    expect(recycled.ok && recycled.next.trap).toBeNull();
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
