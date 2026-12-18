import { describe, expect, it } from 'vitest';
import {
  checkBuild,
  checkpointsOf,
  closeRoutes,
  createRace,
  createStandardRace,
  decideRaceBuild,
  decideRaceRoute,
  edgesWithBuild,
  executeRace,
  findRaceEdge,
  isFinished,
  packetOf,
  raceStock,
  resolveBuilds,
  setBuild,
  setRoute,
  stockAfter,
  type EdgePair,
  type Point,
  type RaceState,
} from '../src/index.js';

const p = (x: number, y: number): Point => ({ x, y });
const e = (ax: number, ay: number, bx: number, by: number): EdgePair => [p(ax, ay), p(bx, by)];

/** 5×3 の小さなコース。A は (0,0)、B は (0,2) から出て、どちらも (2,1) を通って (4,1) へ */
function small(initial: EdgePair[] = []): RaceState {
  return createRace({
    config: { width: 5, height: 3, stock: 3 },
    players: [
      { id: 'A', start: p(0, 0), checkpoints: [p(2, 1), p(4, 1)] },
      { id: 'B', start: p(0, 2), checkpoints: [p(2, 1), p(4, 1)] },
    ],
    initialEdges: initial,
  });
}

function build(s: RaceState, player: string, adds: EdgePair[], removes: EdgePair[] = []): RaceState {
  const r = setBuild(s, player, { adds, removes });
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

function route(s: RaceState, player: string, points: Point[]): RaceState {
  const r = setRoute(s, player, points);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

describe('stock', () => {
  it('adding uses stock, cutting your own line gives it back, cutting others loses it for good', () => {
    let s = small([e(1, 0, 2, 0)]);
    expect(raceStock(s, 'A')).toBe(3);
    s = build(s, 'A', [e(0, 0, 1, 0)]);
    s = resolveBuilds(s);
    expect(raceStock(s, 'A')).toBe(2);

    s = { ...s, phase: 'build' };
    // 自分の線を回収（+1）して、初期線を切る（-1）
    expect(stockAfter(s, 'A', { adds: [], removes: [e(0, 0, 1, 0), e(1, 0, 2, 0)] })).toBe(2);
    s = resolveBuilds(build(s, 'A', [], [e(0, 0, 1, 0), e(1, 0, 2, 0)]));
    expect(s.edges).toHaveLength(0);
    expect(s.spent.A).toBe(1);
    expect(raceStock(s, 'A')).toBe(2);
  });

  it('rejects a build beyond the stock, but recycling makes room in the same turn', () => {
    let s = small();
    s = resolveBuilds(build(s, 'A', [e(0, 0, 1, 0), e(1, 0, 2, 0), e(2, 0, 3, 0)]));
    s = { ...s, phase: 'build' };
    expect(checkBuild(s, 'A', { adds: [e(0, 0, 0, 1)], removes: [] })).toBe('no_stock');
    expect(checkBuild(s, 'A', { adds: [e(0, 0, 0, 1)], removes: [e(2, 0, 3, 0)] })).toBeNull();
  });

  it('rejects the same edge twice and cutting where there is no line', () => {
    const s = small();
    expect(checkBuild(s, 'A', { adds: [e(0, 0, 1, 0), e(1, 0, 0, 0)], removes: [] })).toBe('same_edge_twice');
    expect(checkBuild(s, 'A', { adds: [], removes: [e(0, 0, 1, 0)] })).toBe('edge_not_found');
    expect(checkBuild(s, 'A', { adds: [e(0, 0, 2, 0)], removes: [] })).toBe('not_adjacent');
  });
});

describe('simultaneous build', () => {
  it('applies every add before any cut, so overpainting saves a line cut in the same turn', () => {
    let s = small([e(1, 1, 2, 1)]);
    s = build(s, 'A', [e(1, 1, 2, 1)]); // 重ね塗り
    s = build(s, 'B', [], [e(1, 1, 2, 1)]); // 同時に切る
    s = resolveBuilds(s);
    const edge = findRaceEdge(s.edges, p(1, 1), p(2, 1));
    expect(edge?.layers).toEqual(['A']);
    expect(s.spent.B).toBe(1);
  });

  it('returns the line to its owner when someone else cuts it', () => {
    let s = small();
    s = resolveBuilds(build(s, 'A', [e(0, 0, 1, 0)]));
    expect(raceStock(s, 'A')).toBe(2);
    s = resolveBuilds(build({ ...s, phase: 'build' }, 'B', [], [e(0, 0, 1, 0)]));
    expect(raceStock(s, 'A')).toBe(3);
    expect(raceStock(s, 'B')).toBe(2);
  });

  it('shows your own draft only', () => {
    let s = small();
    s = build(s, 'B', [e(0, 2, 1, 2)]);
    const mine = edgesWithBuild(s, 'A', { adds: [e(0, 0, 1, 0)], removes: [] });
    expect(mine.map((x) => x.layers)).toEqual([['A']]);
  });
});

describe('route and execution', () => {
  const lines = [e(0, 0, 1, 0), e(1, 0, 1, 1), e(1, 1, 2, 1), e(2, 1, 3, 1), e(3, 1, 4, 1)];

  it('accepts only a connected route that starts where the packet is', () => {
    const s = resolveBuilds(small(lines));
    expect(setRoute(s, 'A', [p(0, 0), p(1, 0), p(1, 1)]).ok).toBe(true);
    expect(setRoute(s, 'A', [p(1, 0), p(1, 1)]).ok).toBe(false);
    expect(setRoute(s, 'A', [p(0, 0), p(0, 1)]).ok).toBe(false);
  });

  it('moves along the whole route, passes checkpoints in order and finishes at the goal', () => {
    let s = resolveBuilds(small(lines));
    s = route(s, 'A', [p(0, 0), p(1, 0), p(1, 1), p(2, 1), p(3, 1), p(4, 1)]);
    const { state, frames } = executeRace(closeRoutes(s));
    expect(frames).toHaveLength(5);
    expect(frames[2]!.moves[0]!.checkpoint).toBe(0);
    expect(frames[4]!.moves[0]!.finished).toBe(true);
    expect(isFinished(packetOf(state, 'A')!, state)).toBe(true);
    expect(state.finishes).toEqual([{ player: 'A', turn: 1, step: 5 }]);
    expect(state.phase).toBe('build');
    expect(state.turn).toBe(2);
  });

  it('does not count the goal before the checkpoints are passed', () => {
    let s = resolveBuilds(small([e(3, 0, 4, 0), e(4, 0, 4, 1)]));
    s = { ...s, packets: s.packets.map((x) => (x.player === 'A' ? { ...x, position: p(3, 0) } : x)) };
    s = route(s, 'A', [p(3, 0), p(4, 0), p(4, 1)]);
    const { state } = executeRace(closeRoutes(s));
    expect(packetOf(state, 'A')!.next).toBe(0);
  });

  it('ranks finishers by turn then step, and the rest by progress', () => {
    const base = small(lines);
    let s = resolveBuilds({ ...base, config: { ...base.config, maxTurns: 1 } });
    s = route(s, 'A', [p(0, 0), p(1, 0), p(1, 1), p(2, 1)]);
    const end = executeRace(closeRoutes(s)).state;
    expect(end.phase).toBe('finished');
    expect(end.ranking).toEqual([['A'], ['B']]);
  });
});

describe('standard race', () => {
  it('gives every seat its own checkpoints at the same distances', () => {
    const s = createStandardRace(['P1', 'P2', 'P3', 'P4']);
    const legs = s.packets.map((x) => {
      const course = [x.position, ...checkpointsOf(s, x.player)];
      return course.slice(1).map((c, i) => Math.abs(c.x - course[i]!.x) + Math.abs(c.y - course[i]!.y)).join();
    });
    expect(new Set(legs).size).toBe(1);
    // 同じ列の地点は、人ごとに違う行
    for (let i = 0; i < 3; i++) {
      expect(new Set(s.players.map((id) => checkpointsOf(s, id)[i]!.y)).size).toBe(4);
    }
  });

  it("passes over someone else's checkpoint without counting it", () => {
    const base = createRace({
      config: { width: 4, height: 2 },
      players: [
        { id: 'A', start: p(0, 0), checkpoints: [p(3, 0)] },
        { id: 'B', start: p(0, 1), checkpoints: [p(1, 0)] },
      ],
      initialEdges: [e(0, 0, 1, 0), e(1, 0, 2, 0)],
    });
    const s = route(resolveBuilds(base), 'A', [p(0, 0), p(1, 0), p(2, 0)]);
    const { state, frames } = executeRace(closeRoutes(s));
    expect(frames.flatMap((f) => f.moves).every((m) => m.checkpoint === null)).toBe(true);
    expect(packetOf(state, 'A')!.next).toBe(0);
  });

  it('bots finish within the turn limit, with or without sabotage', () => {
    for (const aggression of [0, 0.5]) {
      let seed = 7;
      const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      let s = createStandardRace(['P1', 'P2', 'P3', 'P4']);
      while (s.phase !== 'finished') {
        for (const id of s.players) {
          if (isFinished(packetOf(s, id)!, s)) continue;
          const b = decideRaceBuild(s, id, { aggression, random });
          s = build(s, id, [...b.adds], [...b.removes]);
        }
        s = resolveBuilds(s);
        for (const id of s.players) {
          if (!isFinished(packetOf(s, id)!, s)) s = route(s, id, decideRaceRoute(s, id));
        }
        s = executeRace(closeRoutes(s)).state;
      }
      expect(s.finishes).toHaveLength(4);
      expect(s.turn).toBeLessThan(s.config.maxTurns);
    }
  });

  it('bot builds are always valid', () => {
    let seed = 3;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let s = createStandardRace(['P1', 'P2', 'P3', 'P4']);
    for (let turn = 0; turn < 6 && s.phase !== 'finished'; turn++) {
      for (const id of s.players) {
        if (isFinished(packetOf(s, id)!, s)) continue;
        const b = decideRaceBuild(s, id, { aggression: 0.8, random });
        expect(checkBuild(s, id, b)).toBeNull();
        s = build(s, id, [...b.adds], [...b.removes]);
      }
      s = resolveBuilds(s);
      for (const id of s.players) {
        if (!isFinished(packetOf(s, id)!, s)) s = route(s, id, decideRaceRoute(s, id));
      }
      s = executeRace(closeRoutes(s)).state;
    }
  });
});
