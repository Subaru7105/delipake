import {
  closeRoutes,
  createStandardRace,
  decideRaceBuild,
  decideRaceRoute,
  edgeKey,
  edgesWithBuild,
  EMPTY_BUILD,
  executeRace,
  isFinished,
  packetOf,
  resolveBuilds,
  setBuild,
  setRoute,
  type EdgePair,
  type PlayerId,
  type Point,
  type RaceBuild,
  type RaceFrame,
  type RaceState,
  type RaceTrap,
} from '@delipake/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Slot } from '../geometry';
import { PLAYER_STYLES } from '../theme';
import { usePausableClock, useTicker } from '../cpu/clock';
import { cancelAddsBuild, drawBuild, recycleAllBuild, recycleBuild, trapBuild, type DraftResult } from './draft';
import type { RacePacketView } from './RaceBoard';

/** ルート構築フェーズの制限時間 */
export const BUILD_MS = 30_000;
/** ルート決定フェーズの制限時間 */
export const ROUTE_MS = 10_000;
/** 実行フェーズの1歩の演出時間 */
export const STEP_MS = 280;
/** 実行が終わってから次の構築に入るまでの間 */
const SETTLE_MS = 600;
/** ゴールした後、自分の番を飛ばして進めるまでの間 */
const AUTO_MS = 700;

/** この端末のプレイヤー。残りの席はボットが操作する */
export const ME: PlayerId = 'P1';

/** ボットの名前と性格（トラップで妨害する確率） */
export const RACE_BOTS: readonly { readonly name: string; readonly aggression: number }[] = [
  { name: 'ハコスケ', aggression: 0.3 },
  { name: 'ガムテ', aggression: 0.45 },
  { name: 'クラフト', aggression: 0.2 },
];

interface Execution {
  readonly key: string;
  readonly base: RaceState;
  readonly next: RaceState;
  readonly frames: readonly RaceFrame[];
  readonly routes: ReadonlyMap<PlayerId, readonly Point[]>;
}

export interface RaceController {
  readonly race: RaceState;
  readonly me: PlayerId;
  readonly names: ReadonlyMap<PlayerId, string>;
  readonly build: RaceBuild;
  readonly route: readonly Point[];
  /** 構築の結果、持ち主が回収して消えた線 */
  readonly lost: readonly EdgePair[];
  /** 盤面のトラップ（実行中は、踏まれた時点で見えるようになる） */
  readonly traps: readonly RaceTrap[];
  /** 実行中にトラップを踏んだ人と、そのトラップの持ち主 */
  readonly sprung: readonly { readonly player: PlayerId; readonly owner: PlayerId }[];
  readonly packets: readonly RacePacketView[];
  /** 実行中に見せる全員の道 */
  readonly routes: ReadonlyMap<PlayerId, readonly Point[]> | null;
  readonly execution: { readonly played: number; readonly total: number } | null;
  /** 今のフェーズの残り時間（制限時間なしなら null） */
  readonly remainingMs: number | null;
  readonly phaseMs: number;
  readonly notice: string | null;
  readonly finishedMe: boolean;
  draw(slot: Slot): void;
  recycle(slot: Slot): void;
  recycleAll(): void;
  /** この構築でつなぐ予定の線をすべて取りやめる */
  cancelAdds(): void;
  trap(at: Point): void;
  undo: (() => void) | null;
  redo: (() => void) | null;
  /** 構築を締め切る（準備OK） */
  ready(): void;
  setRoute(route: Point[]): void;
  clearRoute(): void;
  /** 道を決める */
  decide(): void;
  readonly pause: { readonly paused: boolean; toggle(): void } | null;
  quit(): void;
  restart(): void;
}

/** 実行の再生途中のパケット */
function packetsAt(base: RaceState, frames: readonly RaceFrame[], played: number): RacePacketView[] {
  const views = new Map<PlayerId, RacePacketView>(
    base.packets.map((p) => [p.player, { player: p.player, position: p.position, finished: isFinished(p, base) }]),
  );
  for (const frame of frames.slice(0, played)) {
    for (const m of frame.moves) {
      const prev = views.get(m.player);
      if (prev) views.set(m.player, { ...prev, position: m.to, finished: prev.finished || m.finished, trapped: !!m.trapped });
    }
  }
  return [...views.values()];
}

/**
 * CPU対戦（一斉レース）。自分（P1）以外はボットが操作する。
 * 構築（30秒）→ ルート決定（10秒）→ 実行 を全員同時に繰り返す。
 * ボットは各フェーズの締め切りで、その時点の盤面から決める（自分の下書きは見ない）。
 */
export function useRaceGame() {
  const [race, setRace] = useState<RaceState | null>(null);
  const [match, setMatch] = useState(0);
  const [build, setBuildDraft] = useState<RaceBuild>(EMPTY_BUILD);
  const [history, setHistory] = useState<{ past: RaceBuild[]; future: RaceBuild[] }>({ past: [], future: [] });
  const [route, setRouteDraft] = useState<Point[]>([]);
  const [lost, setLost] = useState<EdgePair[]>([]);
  const [execution, setExecution] = useState<Execution | null>(null);
  const [played, setPlayed] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [timerEnabled, setTimerEnabled] = useState(true);
  const [deadline, setDeadline] = useState<{ key: string; at: number } | null>(null);
  const { paused, setPause, now } = usePausableClock();

  const players = race?.players.length ?? 0;
  const names = useMemo(() => {
    const map = new Map<PlayerId, string>([[ME, 'YOU']]);
    PLAYER_STYLES.slice(1, players).forEach((p, i) => map.set(p.id, RACE_BOTS[i]!.name));
    return map;
  }, [players]);

  const phase = execution ? 'execute' : (race?.phase ?? null);
  const phaseKey = race ? `${match}-${race.turn}-${phase}` : '';
  const myPacket = race ? packetOf(race, ME) : undefined;
  const finishedMe = !!race && !!myPacket && isFinished(myPacket, race);

  const start = useCallback(
    (playerCount: number, withTimer: boolean) => {
      setRace(createStandardRace(PLAYER_STYLES.slice(0, playerCount).map((p) => p.id)));
      setMatch((m) => m + 1);
      setTimerEnabled(withTimer);
      setBuildDraft(EMPTY_BUILD);
      setHistory({ past: [], future: [] });
      setRouteDraft([]);
      setLost([]);
      setExecution(null);
      setNotice(null);
      setPause(false);
    },
    [setPause],
  );

  const quit = useCallback(() => {
    setRace(null);
    setExecution(null);
    setPause(false);
  }, [setPause]);

  // --- 構築 ---
  const changeBuild = useCallback(
    (next: RaceBuild) => {
      setHistory((h) => ({ past: [...h.past, build], future: [] }));
      setBuildDraft(next);
      setNotice(null);
    },
    [build],
  );
  const canBuild = race?.phase === 'build' && !execution && !paused && !finishedMe;
  const apply = useCallback(
    (edit: (race: RaceState, build: RaceBuild) => DraftResult) => {
      if (!race || !canBuild) return;
      const r = edit(race, build);
      if (r.ok) changeBuild(r.next);
      else setNotice(r.notice);
    },
    [race, canBuild, build, changeBuild],
  );
  const draw = useCallback((slot: Slot) => apply((r, b) => drawBuild(r, ME, b, slot)), [apply]);
  const recycle = useCallback((slot: Slot) => apply((r, b) => recycleBuild(r, ME, b, slot)), [apply]);
  const recycleAll = useCallback(() => apply((r, b) => recycleAllBuild(r, ME, b)), [apply]);
  const cancelAdds = useCallback(() => apply((_, b) => cancelAddsBuild(b)), [apply]);
  const trap = useCallback((at: Point) => apply((r, b) => trapBuild(r, ME, b, at)), [apply]);
  const undo =
    canBuild && history.past.length > 0
      ? () => {
          setHistory((h) => ({ past: h.past.slice(0, -1), future: [build, ...h.future] }));
          setBuildDraft(history.past.at(-1)!);
        }
      : null;
  const redo =
    canBuild && history.future.length > 0
      ? () => {
          setHistory((h) => ({ past: [...h.past, build], future: h.future.slice(1) }));
          setBuildDraft(history.future[0]!);
        }
      : null;

  /** 全員の構築を反映して、ルート決定へ */
  const raceRef = useRef(race);
  raceRef.current = race;
  const buildRef = useRef(build);
  buildRef.current = build;
  const finishBuild = useCallback(() => {
    const cur = raceRef.current;
    if (!cur || cur.phase !== 'build') return;
    let s = cur;
    cur.players.forEach((id, seat) => {
      const packet = packetOf(cur, id)!;
      if (isFinished(packet, cur)) return;
      const draft =
        id === ME ? buildRef.current : decideRaceBuild(cur, id, { aggression: RACE_BOTS[seat - 1]?.aggression ?? 0.3 });
      const r = setBuild(s, id, draft);
      if (r.ok) s = r.state;
    });
    const expected = edgesWithBuild(cur, ME, s.builds[ME] ?? EMPTY_BUILD);
    const resolved = resolveBuilds(s);
    const after = new Set(resolved.edges.map((e) => edgeKey(e.a, e.b)));
    setLost(expected.filter((e) => !after.has(edgeKey(e.a, e.b))).map((e) => [e.a, e.b] as const));
    setRace(resolved);
    setBuildDraft(EMPTY_BUILD);
    setHistory({ past: [], future: [] });
    const me = packetOf(resolved, ME);
    setRouteDraft(me ? [me.position] : []);
    setNotice(null);
  }, []);

  // --- ルート決定 ---
  const routeRef = useRef(route);
  routeRef.current = route;
  const finishRoute = useCallback(() => {
    const cur = raceRef.current;
    if (!cur || cur.phase !== 'route') return;
    let s = cur;
    for (const id of cur.players) {
      const packet = packetOf(cur, id)!;
      if (isFinished(packet, cur)) continue;
      const r = setRoute(s, id, id === ME ? routeRef.current : decideRaceRoute(cur, id));
      if (r.ok) s = r.state;
    }
    const closed = closeRoutes(s);
    const { state: next, frames } = executeRace(closed);
    const routes = new Map(Object.entries(closed.routes));
    setExecution({ key: `${match}-${cur.turn}`, base: closed, next, frames, routes });
    setPlayed(0);
    setLost([]);
  }, [match]);

  const changeRoute = useCallback((next: Point[]) => {
    setRouteDraft(next);
    setNotice(null);
  }, []);
  const clearRoute = useCallback(() => {
    const me = raceRef.current ? packetOf(raceRef.current, ME) : undefined;
    setRouteDraft(me ? [me.position] : []);
  }, []);

  // --- 実行：1歩ずつ再生してから確定する ---
  useEffect(() => {
    if (!execution || paused) return;
    if (played < execution.frames.length) {
      const id = setTimeout(() => setPlayed((n) => n + 1), STEP_MS);
      return () => clearTimeout(id);
    }
    const id = setTimeout(() => {
      setRace(execution.next);
      setExecution(null);
      setPlayed(0);
      setRouteDraft([]);
    }, SETTLE_MS);
    return () => clearTimeout(id);
  }, [execution, played, paused]);

  // --- フェーズの制限時間（一時停止中は止まる）---
  const phaseMs = race?.phase === 'route' ? ROUTE_MS : BUILD_MS;
  const timed = timerEnabled && (phase === 'build' || phase === 'route') && !finishedMe;
  useEffect(() => {
    setDeadline(timed ? { key: phaseKey, at: now() + phaseMs } : null);
  }, [phaseKey, timed, phaseMs, now]);
  useTicker(timed && !paused);
  const remainingMs = !timed
    ? null
    : deadline?.key === phaseKey
      ? Math.min(phaseMs, Math.max(0, deadline.at - now()))
      : phaseMs;

  const firedFor = useRef<string | null>(null);
  useEffect(() => {
    if (remainingMs !== 0 || deadline?.key !== phaseKey || firedFor.current === phaseKey) return;
    firedFor.current = phaseKey;
    if (phase === 'build') finishBuild();
    else if (phase === 'route') finishRoute();
  }, [remainingMs, deadline, phaseKey, phase, finishBuild, finishRoute]);

  // ゴールした後は、自分の番を待たずに進める
  useEffect(() => {
    if (!finishedMe || paused || (phase !== 'build' && phase !== 'route')) return;
    const id = setTimeout(() => (phase === 'build' ? finishBuild() : finishRoute()), AUTO_MS);
    return () => clearTimeout(id);
  }, [finishedMe, paused, phase, phaseKey, finishBuild, finishRoute]);

  const packets = useMemo(
    () =>
      !race
        ? []
        : execution
          ? packetsAt(execution.base, execution.frames, played)
          : packetsAt(race, [], 0),
    [race, execution, played],
  );

  // 実行中は、踏まれたトラップをその歩から見せる
  const sprung = useMemo(
    () =>
      execution
        ? execution.frames
            .slice(0, played)
            .flatMap((f) => f.moves)
            .flatMap((m) => (m.trapped ? [{ player: m.player, owner: m.trapped }] : []))
        : [],
    [execution, played],
  );
  const traps = useMemo(() => {
    if (!execution) return race?.traps ?? [];
    const owners = new Set(sprung.map((x) => x.owner));
    return execution.base.traps.map((t) => (owners.has(t.owner) ? { ...t, revealed: true } : t));
  }, [race, execution, sprung]);

  const finished = race?.phase === 'finished' && !execution;
  const controller: RaceController | null = race
    ? {
        race,
        me: ME,
        names,
        build,
        route,
        lost,
        traps,
        sprung,
        packets,
        routes: execution?.routes ?? null,
        execution: execution ? { played, total: execution.frames.length } : null,
        remainingMs,
        phaseMs,
        notice,
        finishedMe,
        draw,
        recycle,
        recycleAll,
        cancelAdds,
        trap,
        undo,
        redo,
        ready: () => {
          if (!paused && race.phase === 'build' && !execution) finishBuild();
        },
        setRoute: changeRoute,
        clearRoute,
        decide: () => {
          if (!paused && race.phase === 'route' && !execution) finishRoute();
        },
        pause: finished ? null : { paused, toggle: () => setPause(!paused) },
        quit,
        restart: () => start(race.players.length, timerEnabled),
      }
    : null;

  return { controller, start };
}
