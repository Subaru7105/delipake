import { createRace, EMPTY_BUILD, resolveBuilds, setBuild, type Point, type RaceState } from '@delipake/core';
import { describe, expect, it } from 'vitest';
import { toPx } from '../src/geometry';
import {
  cancelAddsBuild,
  drawBuild,
  followPointer,
  followStroke,
  planToNextCheckpoint,
  raceBubbleActions,
  recycleAllBuild,
  recycleBuild,
  returnAllBuild,
  stepRoute,
  stepStroke,
  strokeBuild,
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

  it('offers recycling for your own line, and no overpainting on lines that are already there', () => {
    let s = resolveBuilds(
      (setBuild(race(), 'A', { adds: [[p(2, 0), p(3, 0)], [p(0, 1), p(1, 1)]], removes: [] }) as { state: RaceState }).state,
    );
    s = { ...s, phase: 'build' };
    const own = raceBubbleActions(s, 'A', EMPTY_BUILD, { a: p(2, 0), b: p(3, 0) }).map((a) => a.label);
    expect(own).toEqual(['♻ 回収 +1', '♻ 全部回収 +2']);
    expect(raceBubbleActions(s, 'B', EMPTY_BUILD, { a: p(2, 0), b: p(3, 0) }).map((a) => a.label)).toEqual(['もう線があります（そのまま通れます）']);
    expect(raceBubbleActions(s, 'B', EMPTY_BUILD, { a: p(2, 0), b: p(3, 0) })[0]!.disabled).toBe(true);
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

describe('one-stroke build', () => {
  it('adds lines only where there are none, passing over existing lines for free', () => {
    const s = race();
    // (0,1) → (0,0) は空き、(0,0) → (1,0) → (2,0) は初期線、(2,0) → (3,0) は空き
    const path = [p(0, 1), p(0, 0), p(1, 0), p(2, 0), p(3, 0)];
    const b = strokeBuild(s, EMPTY_BUILD, path);
    expect(b.adds.map(([a, c]) => `${a.x},${a.y}-${c.x},${c.y}`)).toEqual(['0,0-0,1', '2,0-3,0']);
  });

  it('stops when the stock runs out, and stepping back takes the last line off', () => {
    const s = race(); // 手持ち 2本
    let path: Point[] = [p(0, 1)];
    for (const to of [p(1, 1), p(2, 1)]) {
      const next = stepStroke(s, 'A', EMPTY_BUILD, path, to);
      expect(Array.isArray(next)).toBe(true);
      path = next as Point[];
    }
    // 3本目は線のない所なので進めない。(2,1) → (2,0) は初期線なので通れる
    expect(stepStroke(s, 'A', EMPTY_BUILD, path, p(3, 1))).toBe('no_stock');
    expect(stepStroke(s, 'A', EMPTY_BUILD, path, p(2, 0))).toHaveLength(4);
    const back = stepStroke(s, 'A', EMPTY_BUILD, path, p(1, 1)) as Point[];
    expect(strokeBuild(s, EMPTY_BUILD, back).adds).toHaveLength(1);
  });

  it('does not walk onto a line planned for recycling', () => {
    const s0 = race();
    const r = setBuild(s0, 'A', { adds: [[p(0, 1), p(1, 1)]], removes: [] });
    const s = r.ok ? resolveBuilds(r.state) : s0;
    const base = { adds: [], removes: [[p(0, 1), p(1, 1)]] as [Point, Point][] };
    expect(stepStroke({ ...s, phase: 'build' }, 'A', base, [p(0, 1)], p(1, 1))).toBeNull();
  });

  it('follows a fast finger one cell at a time and reports running out of stock', () => {
    const s = race();
    const { path, noStock } = followStroke(s, 'A', EMPTY_BUILD, [p(0, 1)], { x: toPx(3), y: toPx(1) });
    expect(path).toEqual([p(0, 1), p(1, 1), p(2, 1)]);
    expect(noStock).toBe(true);
  });
});

describe('return all lines', () => {
  it('cancels the lines drawn this turn and recycles the ones already on the board', () => {
    const s0 = race();
    const placed = setBuild(s0, 'A', { adds: [[p(0, 1), p(1, 1)]], removes: [] });
    const s = placed.ok ? { ...resolveBuilds(placed.state), phase: 'build' as const } : s0;
    const r = returnAllBuild(s, 'A', { adds: [[p(2, 0), p(3, 0)]], removes: [] });
    expect(r.ok && r.next.adds).toEqual([]);
    expect(r.ok && r.next.removes).toEqual([[p(0, 1), p(1, 1)]]);
  });
});

describe('planToNextCheckpoint（構築中の目安）', () => {
  it('counts the missing lines and the steps to the next checkpoint, including the draft', () => {
    const s = race();
    // A：(0,0)-(1,0)-(2,0) は線がある。(2,0)-(3,0) が1本足りない
    expect(planToNextCheckpoint(s, 'A', EMPTY_BUILD)).toEqual({ label: 'ゴール', missing: 1, steps: 3 });
    expect(planToNextCheckpoint(s, 'A', { adds: [[p(2, 0), p(3, 0)]], removes: [] })).toEqual({ label: 'ゴール', missing: 0, steps: 3 });
    // B：まっすぐなら3本足りない。上の線を回り道に使えば2本で済む（歩数は増えても、足りない本数が少ない道を選ぶ）
    expect(planToNextCheckpoint(s, 'B', EMPTY_BUILD)).toEqual({ label: 'ゴール', missing: 2, steps: 5 });
  });

  it('names the intermediate checkpoint and returns null after finishing', () => {
    const s = createRace({
      config: { width: 4, height: 1 },
      players: [{ id: 'A', start: p(0, 0), checkpoints: [p(2, 0), p(3, 0)] }],
    });
    expect(planToNextCheckpoint(s, 'A', EMPTY_BUILD)).toEqual({ label: '地点 1', missing: 2, steps: 2 });
    const done = { ...s, packets: [{ player: 'A', position: p(3, 0), next: 2 }] };
    expect(planToNextCheckpoint(done, 'A', EMPTY_BUILD)).toBeNull();
  });
});
