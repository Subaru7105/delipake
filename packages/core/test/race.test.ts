import { describe, expect, it } from 'vitest';
import {
  checkBuild,
  checkpointsOf,
  closeRoutes,
  createRace,
  createStandardRace,
  RACE_COURSE_IDS,
  RACE_COURSES,
  decideRaceBuild,
  decideRaceRoute,
  edgesWithBuild,
  executeRace,
  findRaceEdge,
  isFinished,
  isVirusLine,
  knownTraps,
  packetOf,
  raceStock,
  resolveBuilds,
  setBuild,
  setRoute,
  stockAfter,
  trapOf,
  virusReach,
  VIRUS_LAYER,
  type EdgePair,
  type Point,
  type RaceBuild,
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

function setBuildOk(s: RaceState, player: string, b: RaceBuild): RaceState {
  const r = setBuild(s, player, b);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

function route(s: RaceState, player: string, points: Point[]): RaceState {
  const r = setRoute(s, player, points);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

describe('stock', () => {
  it('adding uses stock and recycling your own line gives it back', () => {
    let s = small([e(1, 0, 2, 0)]);
    expect(raceStock(s, 'A')).toBe(3);
    s = build(s, 'A', [e(0, 0, 1, 0)]);
    s = resolveBuilds(s);
    expect(raceStock(s, 'A')).toBe(2);

    s = { ...s, phase: 'build' };
    expect(stockAfter(s, 'A', { adds: [], removes: [e(0, 0, 1, 0)] })).toBe(3);
    s = resolveBuilds(build(s, 'A', [], [e(0, 0, 1, 0)]));
    expect(s.edges).toHaveLength(1);
    expect(raceStock(s, 'A')).toBe(3);
  });

  it('rejects a build beyond the stock, but recycling makes room in the same turn', () => {
    let s = small();
    s = resolveBuilds(build(s, 'A', [e(0, 0, 1, 0), e(1, 0, 2, 0), e(2, 0, 3, 0)]));
    s = { ...s, phase: 'build' };
    expect(checkBuild(s, 'A', { adds: [e(0, 0, 0, 1)], removes: [] })).toBe('no_stock');
    expect(checkBuild(s, 'A', { adds: [e(0, 0, 0, 1)], removes: [e(2, 0, 3, 0)] })).toBeNull();
  });

  it('rejects the same edge twice, removing lines that are not yours, and overpainting your own line', () => {
    let s = small([e(1, 1, 2, 1)]);
    expect(checkBuild(s, 'A', { adds: [e(0, 0, 1, 0), e(1, 0, 0, 0)], removes: [] })).toBe('same_edge_twice');
    expect(checkBuild(s, 'A', { adds: [], removes: [e(0, 0, 1, 0)] })).toBe('edge_not_found');
    expect(checkBuild(s, 'A', { adds: [], removes: [e(1, 1, 2, 1)] })).toBe('not_own');
    expect(checkBuild(s, 'A', { adds: [e(0, 0, 2, 0)], removes: [] })).toBe('not_adjacent');
    s = { ...resolveBuilds(build(s, 'B', [e(0, 2, 1, 2)])), phase: 'build' };
    expect(checkBuild(s, 'B', { adds: [e(0, 2, 1, 2)], removes: [] })).toBe('already_own');
    expect(checkBuild(s, 'A', { adds: [], removes: [e(0, 2, 1, 2)] })).toBe('not_own');
  });
});

describe('simultaneous build', () => {
  it('keeps a line you overpainted when its owner recycles it in the same turn', () => {
    let s = small();
    s = { ...resolveBuilds(build(s, 'B', [e(1, 1, 2, 1)])), phase: 'build' };
    s = build(s, 'A', [e(1, 1, 2, 1)]); // 重ね塗り
    s = build(s, 'B', [], [e(1, 1, 2, 1)]); // 同時に持ち主が回収
    s = resolveBuilds(s);
    expect(findRaceEdge(s.edges, p(1, 1), p(2, 1))?.layers).toEqual(['A']);
    expect(raceStock(s, 'B')).toBe(3);
    expect(raceStock(s, 'A')).toBe(2);
  });

  it('removes a line when its only owner recycles it', () => {
    let s = small();
    s = { ...resolveBuilds(build(s, 'B', [e(1, 1, 2, 1)])), phase: 'build' };
    s = resolveBuilds(build(s, 'B', [], [e(1, 1, 2, 1)]));
    expect(s.edges).toHaveLength(0);
  });

  it('shows your own draft only', () => {
    let s = small();
    s = build(s, 'B', [e(0, 2, 1, 2)]);
    const mine = edgesWithBuild(s, 'A', { adds: [e(0, 0, 1, 0)], removes: [] });
    expect(mine.map((x) => x.layers)).toEqual([['A']]);
  });
});

describe('traps', () => {
  const lines = [e(0, 0, 1, 0), e(1, 0, 2, 0), e(0, 2, 1, 2), e(1, 2, 2, 2), e(2, 0, 2, 1), e(2, 2, 2, 1)];

  it('places, moves and recycles one trap per player', () => {
    let s = small();
    expect(checkBuild(s, 'A', { adds: [], removes: [], trap: null })).toBe('no_trap');
    // 中継局・ゴール（誰のものでも）には置けない
    expect(checkBuild(s, 'A', { adds: [], removes: [], trap: p(2, 1) })).toBe('trap_on_checkpoint');
    expect(checkBuild(s, 'B', { adds: [], removes: [], trap: p(4, 1) })).toBe('trap_on_checkpoint');
    s = resolveBuilds(setBuildOk(s, 'A', { adds: [], removes: [], trap: p(1, 0) }));
    expect(trapOf(s, 'A')).toEqual({ owner: 'A', at: p(1, 0), revealed: false });
    s = resolveBuilds(setBuildOk({ ...s, phase: 'build' }, 'A', { adds: [], removes: [], trap: p(3, 0) }));
    expect(s.traps).toEqual([{ owner: 'A', at: p(3, 0), revealed: false }]);
    s = resolveBuilds(setBuildOk({ ...s, phase: 'build' }, 'A', { adds: [], removes: [], trap: null }));
    expect(s.traps).toEqual([]);
  });

  it("stops someone else's packet on the trap, reveals it and leaves it there; the owner passes freely", () => {
    let s = resolveBuilds(setBuildOk(small(lines), 'A', { adds: [], removes: [], trap: p(1, 2) }));
    expect(knownTraps(s, 'B')).toEqual([]);
    expect(knownTraps(s, 'A')).toHaveLength(1);
    s = route(s, 'B', [p(0, 2), p(1, 2), p(2, 2), p(2, 1)]);
    const { state, frames } = executeRace(closeRoutes(s));
    expect(frames).toHaveLength(1);
    expect(frames[0]!.moves[0]!.trapped).toBe('A');
    expect(packetOf(state, 'B')!.position).toEqual(p(1, 2));
    expect(state.traps).toEqual([{ owner: 'A', at: p(1, 2), revealed: true }]);
    expect(knownTraps(state, 'B')).toHaveLength(1);

    // 仕掛けた本人は踏んでも止まらない
    let t = resolveBuilds(setBuildOk(small(lines), 'A', { adds: [], removes: [], trap: p(1, 0) }));
    t = route(t, 'A', [p(0, 0), p(1, 0), p(2, 0), p(2, 1)]);
    expect(executeRace(closeRoutes(t)).frames).toHaveLength(3);
  });

  it('hides a trap again when it is moved', () => {
    let s = resolveBuilds(setBuildOk(small(lines), 'A', { adds: [], removes: [], trap: p(1, 2) }));
    s = executeRace(closeRoutes(route(s, 'B', [p(0, 2), p(1, 2)]))).state;
    expect(s.traps[0]!.revealed).toBe(true);
    s = resolveBuilds(setBuildOk(s, 'A', { adds: [], removes: [], trap: p(1, 0) }));
    expect(s.traps).toEqual([{ owner: 'A', at: p(1, 0), revealed: false }]);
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
  it.each(RACE_COURSE_IDS)('places checkpoints in random rows of fixed columns, at the same total distance for every seat (%s)', (course) => {
    const layouts = new Set<string>();
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      for (const n of [2, 3, 4]) {
        const ids = ['P1', 'P2', 'P3', 'P4'].slice(0, n);
        const s = createStandardRace(ids, course, undefined, seed);
        expect(s.config.height).toBe(RACE_COURSES[course].height);
        const totals = s.packets.map((x) => {
          const path = [x.position, ...checkpointsOf(s, x.player)];
          return path.slice(1).reduce((t, c, i) => t + Math.abs(c.x - path[i]!.x) + Math.abs(c.y - path[i]!.y), 0);
        });
        expect(new Set(totals).size).toBe(1);
        for (let i = 0; i < 3; i++) {
          // 列はコースのまま、同じ列では人ごとに違う行
          expect(s.players.every((id) => checkpointsOf(s, id)[i]!.x === RACE_COURSES[course].sectionXs[i])).toBe(true);
          expect(new Set(s.players.map((id) => checkpointsOf(s, id)[i]!.y)).size).toBe(n);
        }
        if (n === 4) layouts.add(JSON.stringify(s.checkpoints));
      }
    }
    // 同じ種なら同じ並び、種が違えば並びも変わる
    expect(createStandardRace(['P1', 'P2'], course, undefined, 9).checkpoints).toEqual(createStandardRace(['P1', 'P2'], course, undefined, 9).checkpoints);
    expect(layouts.size).toBeGreaterThan(4);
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

  it.each(RACE_COURSE_IDS)('bots finish within the turn limit, with or without traps (%s)', (course) => {
    for (const aggression of [0, 0.5]) {
      let seed = 7;
      const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      let s = createStandardRace(['P1', 'P2', 'P3', 'P4'], course);
      while (s.phase !== 'finished') {
        for (const id of s.players) {
          if (isFinished(packetOf(s, id)!, s)) continue;
          s = setBuildOk(s, id, decideRaceBuild(s, id, { aggression, random }));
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
        s = setBuildOk(s, id, b);
      }
      s = resolveBuilds(s);
      for (const id of s.players) {
        if (!isFinished(packetOf(s, id)!, s)) s = route(s, id, decideRaceRoute(s, id));
      }
      s = executeRace(closeRoutes(s)).state;
    }
  });
});

describe('viruses', () => {
  const row = (y: number, x1: number, x2: number): EdgePair[] =>
    Array.from({ length: x2 - x1 }, (_, i) => e(x1 + i, y, x1 + i + 1, y));

  it('wakes when a line touches it and sleeps when the lines are gone', () => {
    const base = createRace({
      config: { width: 5, height: 3, stock: 3 },
      players: [{ id: 'A', start: p(0, 0), checkpoints: [p(4, 0)] }],
      viruses: [p(2, 2)],
    });
    expect(resolveBuilds(base).viruses[0]!.state).toBe('dormant');
    const woke = resolveBuilds(build(base, 'A', [e(2, 1, 2, 2)]));
    expect(woke.viruses[0]!.state).toBe('active');
    const asleep = resolveBuilds({ ...build(base, 'A', []), edges: [], viruses: woke.viruses });
    expect(asleep.viruses[0]!.state).toBe('dormant');
  });

  it('moves at most two steps, hits a packet that walks into it, sends it back to the start, then rests a turn', () => {
    let s = createRace({
      config: { width: 7, height: 1 },
      players: [{ id: 'A', start: p(0, 0), checkpoints: [p(6, 0)] }],
      initialEdges: row(0, 0, 6),
      viruses: [p(5, 0)],
    });
    s = resolveBuilds(s);
    expect(s.viruses[0]!.state).toBe('active');
    s = route(s, 'A', [p(0, 0), p(1, 0), p(2, 0), p(3, 0), p(4, 0)]);
    const { state, frames } = executeRace(closeRoutes(s));
    // ウイルスは右が宛先（入れない）なので左へ。1歩目：A(1,0) V(4,0)／2歩目：A(2,0) V(3,0)（2歩で止まる）
    // 3歩目：止まっているウイルスの点に A が入る
    expect(frames[1]!.viruses).toEqual([{ id: 0, from: p(4, 0), to: p(3, 0), hits: [] }]);
    expect(frames[2]!.viruses).toEqual([{ id: 0, from: p(3, 0), to: p(3, 0), hits: ['A'] }]);
    expect(frames.at(-1)!.moves).toEqual([
      { player: 'A', from: p(3, 0), to: p(0, 0), checkpoint: null, finished: false, trapped: null, resend: true },
    ]);
    expect(packetOf(state, 'A')!.position).toEqual(p(0, 0));
    expect(state.viruses[0]).toMatchObject({ state: 'resting', restUntil: 2, at: p(3, 0) });
    // 次のターンは休み、その次の締め切りで目覚め直す
    const t2 = resolveBuilds(state);
    expect(t2.viruses[0]!.state).toBe('resting');
    const t3 = resolveBuilds({ ...t2, phase: 'build', turn: 3 });
    expect(t3.viruses[0]!.state).toBe('active');
  });

  it('sends a packet back to the last checkpoint it passed, and stays out of checkpoints', () => {
    let s = createRace({
      config: { width: 7, height: 2 },
      players: [
        { id: 'A', start: p(0, 0), checkpoints: [p(1, 0), p(6, 0)] },
        { id: 'B', start: p(0, 1), checkpoints: [p(6, 1)] },
      ],
      initialEdges: [...row(0, 0, 6), ...row(1, 0, 6)],
      viruses: [p(5, 0)],
    });
    s = { ...s, packets: s.packets.map((x) => (x.player === 'A' ? { ...x, position: p(3, 0), next: 1 } : x)) };
    s = resolveBuilds(s);
    s = route(s, 'B', [p(0, 1), p(1, 1), p(2, 1)]);
    const { state, frames } = executeRace(closeRoutes(s));
    // ゴール (6,0) には入れないので (4,0) → (3,0) と進み、待っていた A にぶつかる
    expect(frames[1]!.viruses?.[0]?.hits).toEqual(['A']);
    expect(packetOf(state, 'A')).toMatchObject({ position: p(1, 0), next: 1 });
    expect(packetOf(state, 'B')!.position).toEqual(p(2, 1));
  });

  it('stops a virus for the turn when it steps on a checkpoint (trap), and reveals it', () => {
    let s = createRace({
      config: { width: 7, height: 2 },
      players: [
        { id: 'A', start: p(0, 1), checkpoints: [p(6, 1)] },
        { id: 'B', start: p(0, 0), checkpoints: [p(6, 0)] },
      ],
      initialEdges: [...row(0, 0, 6), ...row(1, 0, 6)],
      viruses: [p(5, 0)],
    });
    s = { ...s, traps: [{ owner: 'B', at: p(3, 0), revealed: false }] };
    s = resolveBuilds(s);
    s = route(s, 'A', [p(0, 1), p(1, 1), p(2, 1), p(3, 1), p(4, 1)]);
    const { state, frames } = executeRace(closeRoutes(s));
    // 1歩目 (4,0)、2歩目 (3,0) の検問で止まり、3・4歩目は動かない
    expect(frames[1]!.viruses).toEqual([{ id: 0, from: p(4, 0), to: p(3, 0), hits: [], trapped: 'B' }]);
    expect(frames[2]!.viruses).toBeUndefined();
    expect(frames[3]!.viruses).toBeUndefined();
    expect(state.viruses[0]!.at).toEqual(p(3, 0));
    expect(state.traps).toEqual([{ owner: 'B', at: p(3, 0), revealed: true }]);
  });

  it('awake viruses add one line a turn, never into checkpoints, and their lines neither keep them awake nor can be recycled', () => {
    let s = createRace({
      config: { width: 5, height: 3 },
      players: [{ id: 'A', start: p(0, 1), checkpoints: [p(2, 0), p(4, 1)] }],
      initialEdges: [],
      viruses: [p(2, 1)],
    });
    // A の線で目覚めさせる：左は A の線、上は中継局なので、右か下へ1本つなぐ
    s = { ...s, edges: [{ a: p(1, 1), b: p(2, 1), layers: ['A'] }] };
    const t = resolveBuilds(s);
    expect(t.viruses[0]!.state).toBe('active');
    const added = t.edges.filter(isVirusLine);
    expect(added).toHaveLength(1);
    expect(added[0]!.a).toEqual(p(2, 1));
    expect([p(3, 1), p(2, 2)]).toContainEqual(added[0]!.b);
    expect(added[0]!.layers).toEqual([VIRUS_LAYER]);
    expect(t.seed).not.toBe(s.seed);
    // 誰も回収できない
    const back = { ...t, phase: 'build' as const };
    expect(checkBuild(back, 'A', { adds: [], removes: [[added[0]!.a, added[0]!.b]] })).toBe('not_own');
    // A が自分の線を回収すると、ウイルスの線が残っていても眠る（眠ったら線は増えない）
    const slept = resolveBuilds(setBuildOk(back, 'A', { adds: [], removes: [[p(1, 1), p(2, 1)]] }));
    expect(slept.viruses[0]!.state).toBe('dormant');
    expect(slept.edges.filter(isVirusLine)).toHaveLength(1);
  });

  it('shows the danger area within a few steps of awake viruses', () => {
    const s = createRace({
      config: { width: 6, height: 1 },
      players: [{ id: 'A', start: p(0, 0), checkpoints: [p(5, 0)] }],
      initialEdges: row(0, 0, 5),
      viruses: [p(2, 0)],
    });
    const awake = resolveBuilds(s);
    const reach = virusReach(awake, 2);
    expect([...reach.entries()].sort()).toEqual([['0,0', 2], ['1,0', 1], ['2,0', 0], ['3,0', 1], ['4,0', 2]].sort());
  });

  it('bots recycle their own line to put a nearby awake virus to sleep, depending on caution', () => {
    let s = createRace({
      config: { width: 6, height: 2 },
      players: [{ id: 'A', start: p(0, 0), checkpoints: [p(5, 0)] }],
      initialEdges: row(0, 0, 5),
      viruses: [p(3, 1)],
    });
    s = { ...s, edges: [...s.edges, { a: p(3, 0), b: p(3, 1), layers: ['A'] }] };
    s = executeRace(closeRoutes(resolveBuilds(s))).state;
    expect(s.viruses[0]!.state).toBe('active');
    const careful = decideRaceBuild(s, 'A', { caution: 1, random: () => 0.5 });
    expect(careful.removes).toContainEqual([p(3, 0), p(3, 1)]);
    expect(resolveBuilds(setBuildOk(s, 'A', careful)).viruses[0]!.state).toBe('dormant');
    const bold = decideRaceBuild(s, 'A', { caution: 0, random: () => 0.5 });
    expect(bold.removes).not.toContainEqual([p(3, 0), p(3, 1)]);
  });

  it('bots set their checkpoint where an awake virus they cannot put to sleep will step, depending on caution', () => {
    let s = createRace({
      config: { width: 6, height: 2 },
      players: [
        { id: 'A', start: p(0, 0), checkpoints: [p(5, 0)] },
        // ウイルスの左右は B の中継局（安全地帯）なので、ウイルスは上へしか動けず、線もつながない
        { id: 'B', start: p(0, 1), checkpoints: [p(2, 1), p(4, 1)] },
      ],
      initialEdges: row(0, 0, 5),
      viruses: [p(3, 1)],
    });
    // ウイルスにつながる線は B の線なので、A は回収して眠らせられない
    s = { ...s, edges: [...s.edges, { a: p(3, 0), b: p(3, 1), layers: ['B'] }] };
    s = executeRace(closeRoutes(resolveBuilds(s))).state;
    expect(s.viruses[0]!.state).toBe('active');
    const careful = decideRaceBuild(s, 'A', { caution: 1, aggression: 0, random: () => 0.5 });
    expect(careful.trap).toEqual(p(3, 0));
    const bold = decideRaceBuild(s, 'A', { caution: 0, aggression: 0, random: () => 0.5 });
    expect(bold.trap).toBeUndefined();
    // 置いた検問でウイルスがそのターン止まる
    const t = route(resolveBuilds(setBuildOk(s, 'A', careful)), 'A', [p(0, 0), p(1, 0), p(2, 0)]);
    const { state, frames } = executeRace(closeRoutes(t));
    expect(frames.flatMap((f) => f.viruses ?? []).some((m) => m.trapped === 'A')).toBe(true);
    expect(state.viruses[0]!.at).toEqual(p(3, 0));
  });

  it.each(RACE_COURSE_IDS)('places standard viruses away from checkpoints, starts and initial lines (%s)', (course) => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const s = createStandardRace(['P1', 'P2', 'P3', 'P4'], course, undefined, seed);
      const near = [...Object.values(s.checkpoints).flat(), ...Object.values(s.starts)];
      for (const v of s.viruses) {
        expect(near.every((q) => Math.abs(q.x - v.at.x) + Math.abs(q.y - v.at.y) > 1)).toBe(true);
        expect(s.edges.some((x) => (x.a.x === v.at.x && x.a.y === v.at.y) || (x.b.x === v.at.x && x.b.y === v.at.y))).toBe(false);
      }
    }
  });
});
