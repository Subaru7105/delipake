import { describe, expect, it } from 'vitest';
import {
  checkBuild,
  checkpointsOf,
  closeRoutes,
  createRace,
  createStandardRace,
  STANDARD_COURSE,
  decideRaceBuild,
  decideRaceRoute,
  edgesWithBuild,
  executeRace,
  findRaceEdge,
  isFinished,
  isVirusLine,
  knownTraps,
  raceViewFor,
  packetOf,
  plannedPath,
  raceStock,
  resolveBuilds,
  setBuild,
  setRoute,
  signaturesAfterFrames,
  stockAfter,
  trapOf,
  trapsAfterMoves,
  virusesAfterFrames,
  virusReach,
  VIRUS_LAYER,
  VIRUS_LINES,
  VPN_MAX_CLAIMS,
  usableEdges,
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

function build(s: RaceState, player: string, adds: EdgePair[]): RaceState {
  const r = setBuild(s, player, { adds });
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
    expect(stockAfter(s, 'A', { adds: [e(0, 1, 1, 1)] })).toBe(1);
  });

  it('rejects a build beyond the stock', () => {
    const s = small();
    expect(checkBuild(s, 'A', { adds: [e(0, 0, 1, 0), e(1, 0, 2, 0), e(2, 0, 3, 0)] })).toBeNull();
    expect(checkBuild(s, 'A', { adds: [e(0, 0, 1, 0), e(1, 0, 2, 0), e(2, 0, 3, 0), e(0, 0, 0, 1)] })).toBe('no_stock');
  });

  it('rejects the same edge twice, non-adjacent points, and linking where a line already is', () => {
    let s = small([e(1, 1, 2, 1)]);
    expect(checkBuild(s, 'A', { adds: [e(0, 0, 1, 0), e(1, 0, 0, 0)] })).toBe('same_edge_twice');
    expect(checkBuild(s, 'A', { adds: [e(0, 0, 2, 0)] })).toBe('not_adjacent');
    s = { ...resolveBuilds(build(s, 'B', [e(0, 2, 1, 2)])), phase: 'build' };
    expect(checkBuild(s, 'B', { adds: [e(0, 2, 1, 2)] })).toBe('already_linked');
    // 重ね塗りはない：ほかの人の線にも初期線にもつなげない
    expect(checkBuild(s, 'A', { adds: [e(0, 2, 1, 2)] })).toBe('already_linked');
    expect(checkBuild(s, 'A', { adds: [e(1, 1, 2, 1)] })).toBe('already_linked');
  });
});

describe('simultaneous build', () => {
  it('stacks both players when they link the same empty slot in the same turn', () => {
    let s = small();
    s = build(s, 'A', [e(1, 1, 2, 1)]);
    s = build(s, 'B', [e(1, 1, 2, 1)]);
    s = resolveBuilds(s);
    expect(findRaceEdge(s.edges, p(1, 1), p(2, 1))?.layers).toEqual(['A', 'B']);
    expect(raceStock(s, 'A')).toBe(2);
    expect(raceStock(s, 'B')).toBe(2);
  });

  it('returns every player line to stock when the turn ends, keeping initial and virus lines', () => {
    let s = small([e(1, 1, 2, 1)]);
    s = build(s, 'A', [e(0, 0, 1, 0), e(1, 0, 2, 0)]);
    s = build(s, 'B', [e(0, 2, 1, 2)]);
    s = resolveBuilds(s);
    s = { ...s, edges: [...s.edges, { a: p(3, 2), b: p(3, 1), layers: [VIRUS_LAYER] }] };
    expect(raceStock(s, 'A')).toBe(1);
    const next = executeRace(closeRoutes(s)).state;
    expect(next.phase).toBe('build');
    expect(raceStock(next, 'A')).toBe(3);
    expect(raceStock(next, 'B')).toBe(3);
    expect(next.edges.map((x) => x.layers)).toEqual([[null], [VIRUS_LAYER]]);
  });

  it('shows your own draft only', () => {
    let s = small();
    s = build(s, 'B', [e(0, 2, 1, 2)]);
    const mine = edgesWithBuild(s, 'A', { adds: [e(0, 0, 1, 0)] });
    expect(mine.map((x) => x.layers)).toEqual([['A']]);
  });
});

describe('traps', () => {
  const lines = [e(0, 0, 1, 0), e(1, 0, 2, 0), e(0, 2, 1, 2), e(1, 2, 2, 2), e(2, 0, 2, 1), e(2, 2, 2, 1)];

  it('places, moves and recycles one trap per player', () => {
    let s = small();
    expect(checkBuild(s, 'A', { adds: [], trap: null })).toBe('no_trap');
    // 中継局・ゴール（誰のものでも）には置けない
    expect(checkBuild(s, 'A', { adds: [], trap: p(2, 1) })).toBe('trap_on_checkpoint');
    expect(checkBuild(s, 'B', { adds: [], trap: p(4, 1) })).toBe('trap_on_checkpoint');
    s = resolveBuilds(setBuildOk(s, 'A', { adds: [], trap: p(1, 0) }));
    expect(trapOf(s, 'A')).toEqual({ owner: 'A', at: p(1, 0), revealed: false });
    s = resolveBuilds(setBuildOk({ ...s, phase: 'build' }, 'A', { adds: [], trap: p(3, 0) }));
    expect(s.traps).toEqual([{ owner: 'A', at: p(3, 0), revealed: false }]);
    s = resolveBuilds(setBuildOk({ ...s, phase: 'build' }, 'A', { adds: [], trap: null }));
    expect(s.traps).toEqual([]);
  });

  it("stops someone else's packet on the trap and the owner passes freely; the trap is recalled when the turn ends", () => {
    let s = resolveBuilds(setBuildOk(small(lines), 'A', { adds: [], trap: p(1, 2) }));
    expect(knownTraps(s, 'B')).toEqual([]);
    expect(knownTraps(s, 'A')).toHaveLength(1);
    s = route(s, 'B', [p(0, 2), p(1, 2), p(2, 2), p(2, 1)]);
    const { state, frames } = executeRace(closeRoutes(s));
    expect(frames).toHaveLength(1);
    expect(frames[0]!.moves[0]!.trapped).toBe('A');
    expect(packetOf(state, 'B')!.position).toEqual(p(1, 2));
    // 検問も線と同じく、実行が終わると自動で回収される
    expect(state.traps).toEqual([]);
    // 前のターンに実際に通った道（検問で止まった所まで）は、全員に見える
    expect(state.lastRoutes).toEqual({ B: [p(0, 2), p(1, 2)] });
    expect(raceViewFor(state, 'A').lastRoutes).toEqual({ B: [p(0, 2), p(1, 2)] });

    // 仕掛けた本人は踏んでも止まらない
    let t = resolveBuilds(setBuildOk(small(lines), 'A', { adds: [], trap: p(1, 0) }));
    t = route(t, 'A', [p(0, 0), p(1, 0), p(2, 0), p(2, 1)]);
    expect(executeRace(closeRoutes(t)).frames).toHaveLength(3);
  });

  it('recalls every trap when the turn ends, found or not, so it is set again hidden', () => {
    // A の検問は B に踏まれて見つかり、B の検問は誰にも踏まれない
    let s = setBuildOk(small(lines), 'A', { adds: [], trap: p(1, 2) });
    s = resolveBuilds(setBuildOk(s, 'B', { adds: [], trap: p(3, 0) }));
    s = executeRace(closeRoutes(route(s, 'B', [p(0, 2), p(1, 2)]))).state;
    expect(s.phase).toBe('build');
    expect(s.traps).toEqual([]);
    expect(checkBuild(s, 'A', { adds: [], trap: null })).toBe('no_trap');
    s = resolveBuilds(setBuildOk(s, 'A', { adds: [], trap: p(1, 0) }));
    expect(s.traps).toEqual([{ owner: 'A', at: p(1, 0), revealed: false }]);
  });
});

describe('electronic signature', () => {
  const lines = [e(0, 0, 1, 0), e(1, 0, 2, 0), e(0, 2, 1, 2), e(1, 2, 2, 2), e(2, 0, 2, 1), e(2, 2, 2, 1)];
  /** small() と同じコースで、B がアイテムに電子署名を選んだもの */
  function signed(initial: EdgePair[] = lines): RaceState {
    return createRace({
      config: { width: 5, height: 3, stock: 3 },
      players: [
        { id: 'A', start: p(0, 0), checkpoints: [p(2, 1), p(4, 1)] },
        { id: 'B', start: p(0, 2), checkpoints: [p(2, 1), p(4, 1)], item: 'signature' },
      ],
      initialEdges: initial,
    });
  }

  it('a signer cannot set a trap for the whole match, and everyone sees who holds a signature', () => {
    const s = signed();
    expect(s.signers).toEqual(['B']);
    expect(s.signatures).toEqual(['B']);
    expect(checkBuild(s, 'B', { adds: [], trap: p(1, 0) })).toBe('trap_not_chosen');
    expect(checkBuild(s, 'A', { adds: [], trap: p(1, 2) })).toBeNull();
    expect(raceViewFor(s, 'A').signatures).toEqual(['B']);
    expect(small().signers).toEqual([]);
  });

  it("passes someone else's trap once without stopping or a shield, but loses the last step of that route", () => {
    let s = resolveBuilds(setBuildOk(signed(), 'A', { adds: [], trap: p(1, 2) }));
    s = route(s, 'B', [p(0, 2), p(1, 2), p(2, 2), p(2, 1)]);
    const { state, frames } = executeRace(closeRoutes(s));
    // 検問の点は素通りし、道の最後の1歩（地点 (2,1) へ）だけ進めない
    expect(frames.map((f) => f.moves[0]!.to)).toEqual([p(1, 2), p(2, 2)]);
    expect(frames[0]!.moves[0]).toMatchObject({ trapped: null, signed: 'A' });
    expect(packetOf(state, 'B')!.position).toEqual(p(2, 2));
    expect(state.signatures).toEqual([]);
    expect(state.signers).toEqual(['B']);
    expect(state.shields).toEqual([]);
    // 再生の途中：素通りした歩からは、署名を持っていない
    expect(signaturesAfterFrames(s.signatures!, frames, 0)).toEqual({ signatures: ['B'], signed: [] });
    expect(signaturesAfterFrames(s.signatures!, frames, 1)).toEqual({ signatures: [], signed: [{ player: 'B', owner: 'A' }] });
    // 素通りされた検問も、全員に見えるようになる
    expect(trapsAfterMoves([], frames[0]!.moves)).toEqual([{ owner: 'A', at: p(1, 2), revealed: true }]);

    // 2回目の検問では止まる（1試合1回）
    let t = resolveBuilds(setBuildOk(state, 'A', { adds: [], trap: p(1, 2) }));
    t = route(t, 'B', [p(2, 2), p(1, 2), p(0, 2)]);
    const second = executeRace(closeRoutes(t));
    expect(second.frames[0]!.moves[0]!.trapped).toBe('A');
    expect(second.state.shields).toEqual(['B']);
  });

  it('never moves the packet back when the trap is on the last point of the route', () => {
    let s = resolveBuilds(setBuildOk(signed(), 'A', { adds: [], trap: p(1, 2) }));
    s = route(s, 'B', [p(0, 2), p(1, 2)]);
    const { state, frames } = executeRace(closeRoutes(s));
    expect(frames).toHaveLength(1);
    expect(packetOf(state, 'B')!.position).toEqual(p(1, 2));
    expect(state.signatures).toEqual([]);
  });

  it('keeps the signature through turns without traps', () => {
    let s = resolveBuilds(signed());
    s = route(s, 'B', [p(0, 2), p(1, 2), p(2, 2)]);
    const { state, frames } = executeRace(closeRoutes(s));
    expect(frames).toHaveLength(2);
    expect(state.signatures).toEqual(['B']);
  });

  it('bots that chose a signature never set traps, and other bots do not aim at a rival still holding one', () => {
    let seed = 11;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let s = createStandardRace(['P1', 'P2', 'P3'], { maxTurns: 20 }, 4, { P2: 'signature' });
    expect(s.signatures).toEqual(['P2']);
    while (s.phase !== 'finished') {
      for (const id of s.players) {
        if (isFinished(packetOf(s, id)!, s)) continue;
        const b = decideRaceBuild(s, id, { aggression: 1, caution: 1, random });
        if (id === 'P2') expect(b.trap ?? null).toBeNull();
        expect(checkBuild(s, id, b)).toBeNull();
        s = setBuildOk(s, id, b);
      }
      s = resolveBuilds(s);
      for (const id of s.players) {
        if (!isFinished(packetOf(s, id)!, s)) s = route(s, id, decideRaceRoute(s, id));
      }
      s = executeRace(closeRoutes(s)).state;
    }
    expect(s.finishes).toHaveLength(3);

    const b0 = { ...resolveBuilds(createStandardRace(['P1', 'P2', 'P3'], { maxTurns: 12 }, 5)), phase: 'build' as const };
    const onPath = (state: RaceState, rival: string, at: Point | null | undefined) =>
      !!at && plannedPath(state, rival).slice(2, 6).some((q) => q.x === at.x && q.y === at.y);
    const opts = { aggression: 1, caution: 0, random: () => 0.5 };
    // ふだんは先を行く P2 を狙うが、P2 が署名を持っていれば P3 を狙う
    expect(onPath(b0, 'P2', decideRaceBuild(b0, 'P1', opts).trap)).toBe(true);
    const withSig = { ...b0, signers: ['P2'], signatures: ['P2'] };
    expect(onPath(withSig, 'P3', decideRaceBuild(withSig, 'P1', opts).trap)).toBe(true);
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
  it('places checkpoints in random rows of fixed columns, at the same total distance for every seat', () => {
    const layouts = new Set<string>();
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      for (const n of [2, 3, 4]) {
        const ids = ['P1', 'P2', 'P3', 'P4'].slice(0, n);
        const s = createStandardRace(ids, undefined, seed);
        expect(s.config.height).toBe(STANDARD_COURSE.height);
        const totals = s.packets.map((x) => {
          const path = [x.position, ...checkpointsOf(s, x.player)];
          return path.slice(1).reduce((t, c, i) => t + Math.abs(c.x - path[i]!.x) + Math.abs(c.y - path[i]!.y), 0);
        });
        expect(new Set(totals).size).toBe(1);
        for (let i = 0; i < 3; i++) {
          // 列はコースのまま、同じ列では人ごとに違う行
          expect(s.players.every((id) => checkpointsOf(s, id)[i]!.x === STANDARD_COURSE.sectionXs[i])).toBe(true);
          expect(new Set(s.players.map((id) => checkpointsOf(s, id)[i]!.y)).size).toBe(n);
        }
        if (n === 4) layouts.add(JSON.stringify(s.checkpoints));
      }
    }
    // 同じ種なら同じ並び、種が違えば並びも変わる
    expect(createStandardRace(['P1', 'P2'], undefined, 9).checkpoints).toEqual(createStandardRace(['P1', 'P2'], undefined, 9).checkpoints);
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

  it('bots always reach the goal, with or without traps', () => {
    // 運の悪い試合（ウイルスに何度もぶつかる）は12ターンを越えることがあるので、ここでは行き詰まらないことだけを見る
    for (const aggression of [0, 0.5]) {
      let seed = 7;
      const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      let s = createStandardRace(['P1', 'P2', 'P3', 'P4'], { maxTurns: 20 });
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

  it('bots aim their traps at a rival who already has a shield (catching them gives no new shield)', () => {
    const s = resolveBuilds(createStandardRace(['P1', 'P2', 'P3'], { maxTurns: 12 }, 5));
    const build0 = { ...s, phase: 'build' as const };
    const onPath = (state: RaceState, rival: string, at: Point | null | undefined) =>
      !!at && plannedPath(state, rival).slice(2, 6).some((q) => q.x === at.x && q.y === at.y);
    const opts = { aggression: 1, caution: 0, random: () => 0.5 };
    // 盾がなければ、並んでいる相手のうち先の人（P2）を狙う
    expect(onPath(build0, 'P2', decideRaceBuild(build0, 'P1', opts).trap)).toBe(true);
    // P3 が盾を持っていれば、P3 を先に狙う
    const shielded = { ...build0, shields: ['P3'] };
    expect(onPath(shielded, 'P3', decideRaceBuild(shielded, 'P1', opts).trap)).toBe(true);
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

  it('starts awake even with no lines, and never falls asleep', () => {
    const base = createRace({
      config: { width: 5, height: 3, stock: 3 },
      players: [{ id: 'A', start: p(0, 0), checkpoints: [p(4, 0)] }],
      viruses: [p(2, 2)],
    });
    expect(base.viruses[0]!.state).toBe('active');
    // 線が1本もなくても、自分で回線を張りながら動き続ける
    let s = base;
    for (let turn = 0; turn < 3; turn++) {
      s = resolveBuilds(s);
      expect(s.viruses[0]!.state).toBe('active');
      s = executeRace(closeRoutes(s)).state;
    }
    expect(s.edges.filter(isVirusLine)).toHaveLength(3);
  });

  it('moves at most three steps, hits a packet that walks into it, sends it back to the start, then rests a turn', () => {
    let s = createRace({
      config: { width: 9, height: 1 },
      players: [{ id: 'A', start: p(0, 0), checkpoints: [p(8, 0)] }],
      initialEdges: row(0, 0, 8),
      viruses: [p(7, 0)],
    });
    s = resolveBuilds(s);
    expect(s.viruses[0]!.state).toBe('active');
    s = route(s, 'A', [p(0, 0), p(1, 0), p(2, 0), p(3, 0), p(4, 0), p(5, 0)]);
    const { state, frames } = executeRace(closeRoutes(s));
    // ウイルスは右が宛先（入れない）なので左へ。1歩目：A(1,0) V(6,0)／2歩目：A(2,0) V(5,0)／3歩目：A(3,0) V(4,0)（3歩で止まる）
    // 4歩目：止まっているウイルスの点に A が入る
    expect(frames[2]!.viruses).toEqual([{ id: 0, from: p(5, 0), to: p(4, 0), hits: [] }]);
    expect(frames[3]!.viruses).toEqual([{ id: 0, from: p(4, 0), to: p(4, 0), hits: ['A'] }]);
    expect(frames.at(-1)!.moves).toEqual([
      { player: 'A', from: p(4, 0), to: p(0, 0), checkpoint: null, finished: false, trapped: null, resend: true },
    ]);
    expect(packetOf(state, 'A')!.position).toEqual(p(0, 0));
    expect(state.viruses[0]).toMatchObject({ state: 'resting', restUntil: 2, at: p(4, 0) });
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
    expect(state.traps).toEqual([]);
  });

  it('viruses add up to two lines a turn, never into checkpoints, and nobody can link over their lines', () => {
    const s = createRace({
      config: { width: 5, height: 3 },
      players: [{ id: 'A', start: p(0, 1), checkpoints: [p(2, 0), p(4, 1)] }],
      initialEdges: [],
      viruses: [p(2, 1)],
    });
    // 左は A の線、上は中継局なので、空いている右と下の2本をつなぐ
    const withLine = { ...s, edges: [{ a: p(1, 1), b: p(2, 1), layers: ['A'] }] };
    const t = resolveBuilds(withLine);
    const added = t.edges.filter(isVirusLine);
    expect(added).toHaveLength(VIRUS_LINES);
    for (const e of added) {
      expect(e.a).toEqual(p(2, 1));
      expect(e.layers).toEqual([VIRUS_LAYER]);
    }
    expect(added.map((e) => e.b)).toEqual(expect.arrayContaining([p(3, 1), p(2, 2)]));
    expect(t.seed).not.toBe(withLine.seed);
    // 空きが1本分しかなければ、1本だけ
    const oneLeft = resolveBuilds({ ...withLine, edges: [...withLine.edges, { a: p(2, 1), b: p(2, 2), layers: [null] }] });
    const single = oneLeft.edges.filter(isVirusLine);
    expect(single).toHaveLength(1);
    expect(single[0]!.b).toEqual(p(3, 1));
    // ウイルスの線の上にはつなげない（そのまま通れる）
    const back = { ...t, phase: 'build' as const };
    expect(checkBuild(back, 'A', { adds: [[added[0]!.a, added[0]!.b]] })).toBe('already_linked');
    // 休んでいるあいだは張らない
    const resting = resolveBuilds({ ...withLine, viruses: [{ ...withLine.viruses[0]!, state: 'resting', restUntil: 1 }] });
    expect(resting.edges.filter(isVirusLine)).toHaveLength(0);
  });

  it('gives a shield to a packet caught by a trap, and keeps it until used', () => {
    let s = createRace({
      config: { width: 7, height: 2 },
      players: [
        { id: 'A', start: p(0, 0), checkpoints: [p(6, 0)] },
        { id: 'B', start: p(0, 1), checkpoints: [p(6, 1)] },
      ],
      initialEdges: [...row(0, 0, 6), ...row(1, 0, 6)],
    });
    s = { ...s, traps: [{ owner: 'B', at: p(2, 0), revealed: false }] };
    s = resolveBuilds(s);
    s = route(s, 'A', [p(0, 0), p(1, 0), p(2, 0), p(3, 0)]);
    s = route(s, 'B', [p(0, 1), p(1, 1), p(2, 1)]);
    const { state } = executeRace(closeRoutes(s));
    expect(packetOf(state, 'A')!.position).toEqual(p(2, 0));
    expect(state.shields).toEqual(['A']);
    // 次のターンも持ち越す（検問は消えても盾は残る）
    const next = executeRace(closeRoutes(resolveBuilds(state))).state;
    expect(next.shields).toEqual(['A']);
  });

  it('a shield stops the packet instead of sending it back, and bounces the virus to the point it came from', () => {
    let s = createRace({
      config: { width: 9, height: 1 },
      players: [{ id: 'A', start: p(0, 0), checkpoints: [p(8, 0)] }],
      initialEdges: row(0, 0, 8),
      viruses: [p(7, 0)],
    });
    s = { ...resolveBuilds(s), shields: ['A'] };
    s = route(s, 'A', [p(0, 0), p(1, 0), p(2, 0), p(3, 0), p(4, 0), p(5, 0)]);
    const { state, frames } = executeRace(closeRoutes(s));
    // 3歩で (4,0) に止まったウイルスへ、4歩目で A が入る → 盾で防ぎ、ウイルスは1つ前の (5,0) へはじかれる
    expect(frames[3]!.viruses).toEqual([{ id: 0, from: p(4, 0), to: p(5, 0), hits: [], shielded: ['A'], bounce: p(4, 0) }]);
    // A はそこで止まり（5歩目は動かない）、再送されない
    expect(frames[4]!.moves).toEqual([]);
    expect(frames.flatMap((f) => f.moves).some((m) => m.resend)).toBe(false);
    expect(packetOf(state, 'A')!.position).toEqual(p(4, 0));
    expect(state.shields).toEqual([]);
    // ウイルスは休まず、次は A のいない向きへ動く
    expect(state.viruses[0]).toMatchObject({ state: 'active', at: p(5, 0), prev: p(4, 0) });
    expect(virusesAfterFrames(s.viruses, frames, frames.length, s.turn)[0]).toMatchObject({ at: p(5, 0), prev: p(4, 0) });
  });

  it('a virus walking into a waiting shielded packet is bounced back and stops for the turn', () => {
    let s = createRace({
      config: { width: 7, height: 2 },
      players: [
        { id: 'A', start: p(0, 1), checkpoints: [p(6, 1)] },
        { id: 'B', start: p(0, 1), checkpoints: [p(6, 1)] },
      ],
      initialEdges: [...row(0, 0, 4), ...row(1, 0, 6)],
      viruses: [p(4, 0)],
    });
    s = { ...s, packets: s.packets.map((x) => (x.player === 'A' ? { ...x, position: p(2, 0) } : x)), shields: ['A'] };
    s = resolveBuilds(s);
    // 締め切りでウイルスが張った線は外して、上の行だけを動かす
    s = { ...s, edges: s.edges.filter((e) => !isVirusLine(e)) };
    s = route(s, 'B', [p(0, 1), p(1, 1), p(2, 1), p(3, 1), p(4, 1)]);
    const { state, frames } = executeRace(closeRoutes(s));
    // 1歩目 (3,0)、2歩目 (2,0) で待っていた A にぶつかる → (3,0) へはじかれて、このターンはもう動かない
    expect(frames[1]!.viruses).toEqual([{ id: 0, from: p(3, 0), to: p(3, 0), hits: [], shielded: ['A'], bounce: p(2, 0) }]);
    expect(frames[2]!.viruses).toBeUndefined();
    expect(packetOf(state, 'A')!.position).toEqual(p(2, 0));
    expect(state.viruses[0]).toMatchObject({ state: 'active', at: p(3, 0), prev: p(2, 0) });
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

  it('bots set their checkpoint where a nearby virus will step, depending on caution', () => {
    let s = createRace({
      config: { width: 6, height: 2 },
      players: [
        { id: 'A', start: p(0, 0), checkpoints: [p(5, 0)] },
        // ウイルスの左右は B の中継局（安全地帯）なので、ウイルスは上へしかつなげず、上下にしか動けない
        { id: 'B', start: p(0, 1), checkpoints: [p(2, 1), p(4, 1)] },
      ],
      initialEdges: row(0, 0, 5),
      viruses: [p(3, 1)],
    });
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

  it('places standard viruses away from checkpoints, starts and initial lines', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const s = createStandardRace(['P1', 'P2', 'P3', 'P4'], undefined, seed);
      const near = [...Object.values(s.checkpoints).flat(), ...Object.values(s.starts)];
      for (const v of s.viruses) {
        expect(near.every((q) => Math.abs(q.x - v.at.x) + Math.abs(q.y - v.at.y) > 1)).toBe(true);
        expect(s.edges.some((x) => (x.a.x === v.at.x && x.a.y === v.at.y) || (x.b.x === v.at.x && x.b.y === v.at.y))).toBe(false);
      }
    }
  });
});

describe('edgesWithBuild', () => {
  it('previews your own draft without the lines viruses lay at the deadline', () => {
    for (let seed = 1; seed <= 40; seed++) {
      let s = createStandardRace(['P1', 'P2', 'P3', 'P4'], undefined, seed);
      while (s.phase !== 'finished') {
        for (const id of s.players) {
          if (isFinished(packetOf(s, id)!, s)) continue;
          const r = setBuild(s, id, decideRaceBuild(s, id, { aggression: 0.3, caution: 0.7 }));
          if (r.ok) s = r.state;
        }
        const own = s.builds.P1 ?? { adds: [] };
        const preview = edgesWithBuild(s, 'P1', own);
        // 自分の画面の予想には、締め切りでウイルスが張る線を含めない
        expect(preview.filter(isVirusLine).length).toBe(s.edges.filter(isVirusLine).length);
        s = resolveBuilds(s);
        for (const id of s.players) {
          if (isFinished(packetOf(s, id)!, s)) continue;
          const r = setRoute(s, id, decideRaceRoute(s, id));
          if (r.ok) s = r.state;
        }
        s = executeRace(closeRoutes(s)).state;
      }
    }
  });
});

describe('raceViewFor', () => {
  it('never hands out the random seed, so nobody can foresee the viruses', () => {
    const s = createStandardRace(['P1', 'P2'], undefined, 12345);
    expect(s.seed).not.toBe(0);
    expect(raceViewFor(s, 'P1').seed).toBe(0);
    expect(raceViewFor(s, null, true).seed).toBe(0);
  });
});

describe('VPN', () => {
  const lines = [e(0, 0, 1, 0), e(1, 0, 2, 0), e(0, 2, 1, 2), e(1, 2, 2, 2), e(2, 0, 2, 1), e(2, 2, 2, 1)];
  /** small() と同じコースで、A がアイテムに VPN を選んだもの */
  function vpnRace(): RaceState {
    return createRace({
      config: { width: 5, height: 3, stock: 3 },
      players: [
        { id: 'A', start: p(0, 0), checkpoints: [p(2, 1), p(4, 1)], item: 'vpn' },
        { id: 'B', start: p(0, 2), checkpoints: [p(2, 1), p(4, 1)] },
      ],
      initialEdges: lines,
    });
  }

  it('a VPN user cannot set a trap, may use it once, and can claim only initial lines', () => {
    const s = vpnRace();
    expect(s.vpnUsers).toEqual(['A']);
    expect(s.vpns).toEqual(['A']);
    expect(checkBuild(s, 'A', { adds: [], trap: p(1, 2) })).toBe('trap_not_chosen');
    expect(checkBuild(s, 'B', { adds: [], vpn: [] })).toBe('vpn_not_available');
    expect(checkBuild(s, 'A', { adds: [], vpn: [e(0, 0, 1, 0)] })).toBeNull();
    // 線のない所は、つなぐ（adds）ことで VPN にする
    expect(checkBuild(s, 'A', { adds: [], vpn: [e(3, 0, 4, 0)] })).toBe('vpn_bad_edge');
    expect(checkBuild(s, 'A', { adds: [], vpn: Array.from({ length: VPN_MAX_CLAIMS + 1 }, () => e(0, 0, 1, 0)) })).toBe('vpn_bad_edge');
  });

  it("makes the user's new lines and claimed initial lines private for one turn", () => {
    let s = setBuildOk(vpnRace(), 'A', { adds: [e(2, 1, 3, 1)], vpn: [e(0, 0, 1, 0), e(1, 0, 2, 0), e(2, 0, 2, 1)] });
    s = resolveBuilds(s);
    expect(s.vpns).toEqual([]);
    expect(findRaceEdge(s.edges, p(1, 0), p(2, 0))!.vpn).toBe('A');
    expect(findRaceEdge(s.edges, p(2, 1), p(3, 1))!.vpn).toBe('A');
    expect(findRaceEdge(s.edges, p(0, 2), p(1, 2))!.vpn).toBeUndefined();
    // ほかの人は通れない（ルートに使えない）
    expect(usableEdges(s.edges, 'B').some((x) => x.vpn === 'A')).toBe(false);
    expect(setRoute(s, 'B', [p(0, 2), p(1, 2), p(2, 2), p(2, 1), p(3, 1)]).ok).toBe(false);
    expect(setRoute(s, 'A', [p(0, 0), p(1, 0), p(2, 0), p(2, 1), p(3, 1)]).ok).toBe(true);
    // ターンが終わると VPN は外れ、初期線は残る
    const { state } = executeRace(closeRoutes(route(s, 'A', [p(0, 0), p(1, 0)])));
    expect(state.edges.some((x) => x.vpn !== undefined)).toBe(false);
    expect(findRaceEdge(state.edges, p(1, 0), p(2, 0))).toBeDefined();
    expect(findRaceEdge(state.edges, p(2, 1), p(3, 1))).toBeUndefined();
    // 1試合1回
    expect(checkBuild(state, 'A', { adds: [], vpn: [] })).toBe('vpn_not_available');
  });

  it("is not stopped by someone else's trap on its VPN lines (express)", () => {
    let s = setBuildOk(vpnRace(), 'A', { adds: [], vpn: [e(0, 0, 1, 0), e(1, 0, 2, 0)] });
    s = setBuildOk(s, 'B', { adds: [], trap: p(1, 0) });
    s = route(resolveBuilds(s), 'A', [p(0, 0), p(1, 0), p(2, 0), p(2, 1)]);
    const { state, frames } = executeRace(closeRoutes(s));
    expect(frames[0]!.moves[0]).toMatchObject({ to: p(1, 0), trapped: null, vpn: true });
    // VPN でない線へ出た1歩は、ふつうの1歩
    expect(frames[2]!.moves[0]!.vpn).toBeUndefined();
    expect(packetOf(state, 'A')!.next).toBe(1);
  });

  it('viruses cannot move along VPN lines', () => {
    const row: EdgePair[] = [e(0, 0, 1, 0), e(1, 0, 2, 0), e(2, 0, 3, 0), e(3, 0, 4, 0)];
    let s = createRace({
      config: { width: 5, height: 1 },
      players: [{ id: 'A', start: p(0, 0), checkpoints: [p(4, 0)], item: 'vpn' }],
      initialEdges: row,
      viruses: [p(2, 0)],
    });
    s = resolveBuilds(setBuildOk(s, 'A', { adds: [], vpn: [e(1, 0, 2, 0), e(2, 0, 3, 0)] }));
    expect(virusReach(s).size).toBe(1);
    const { frames } = executeRace(closeRoutes(s));
    expect(frames.flatMap((f) => f.viruses ?? [])).toEqual([]);
  });

  it('a VPN bot never sets traps and uses its VPN once', () => {
    let s = createStandardRace(['P1', 'P2'], undefined, 7, { P2: 'vpn' });
    let used = 0;
    for (let turn = 0; turn < 12 && s.phase === 'build'; turn++) {
      for (const id of s.players) {
        if (isFinished(packetOf(s, id)!, s)) continue;
        const b = decideRaceBuild(s, id, { aggression: 1, caution: 1, random: () => 0.1 });
        if (id === 'P2') {
          expect(b.trap).toBeUndefined();
          if (b.vpn) used += 1;
        }
        s = setBuildOk(s, id, b);
      }
      s = resolveBuilds(s);
      for (const id of s.players) if (!isFinished(packetOf(s, id)!, s)) s = route(s, id, decideRaceRoute(s, id));
      s = executeRace(closeRoutes(s)).state;
    }
    expect(used).toBe(1);
  });
});
