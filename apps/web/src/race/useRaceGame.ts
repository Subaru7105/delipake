import {
  closeRoutes,
  createStandardRace,
  decideRaceBuild,
  decideRaceRoute,
  executeRace,
  isFinished,
  lostEdges,
  packetOf,
  resolveBuilds,
  setBuild,
  setRoute,
  type EdgePair,
  type PlayerId,
  type Point,
  type RaceCourseId,
  type RaceFrame,
  type RaceState,
} from '@delipake/core';
import { TIMING } from '@delipake/protocol';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PLAYER_STYLES } from '../theme';
import { usePausableClock, useTicker } from '../cpu/clock';
import { packetsAt, trapsAt, virusesAt, type RaceController } from './controller';
import { useBuildDraft } from './useBuildDraft';

/** ルート構築フェーズの制限時間 */
export const BUILD_MS = TIMING.buildMs;
/** ルート決定フェーズの制限時間 */
export const ROUTE_MS = TIMING.routeMs;
/** 実行フェーズの1歩の演出時間 */
export const STEP_MS = TIMING.stepMs;
/** 試合開始の演出の時間 */
export const INTRO_MS = TIMING.introMs;
/** 実行が終わってから次の構築に入るまでの間 */
const SETTLE_MS = 600;
/** ゴールした後、自分の番を飛ばして進めるまでの間 */
const AUTO_MS = 700;

/** この端末のプレイヤー。残りの席はボットが操作する */
export const ME: PlayerId = 'P1';

/** ボットの名前と性格（検問で妨害する確率・目覚めたウイルスを眠らせる確率） */
export const RACE_BOTS: readonly { readonly name: string; readonly aggression: number; readonly caution: number }[] = [
  { name: 'ハコスケ', aggression: 0.3, caution: 0.7 },
  { name: 'ガムテ', aggression: 0.45, caution: 0.4 },
  { name: 'クラフト', aggression: 0.2, caution: 0.9 },
];

interface Execution {
  readonly key: string;
  readonly base: RaceState;
  readonly next: RaceState;
  readonly frames: readonly RaceFrame[];
  readonly routes: ReadonlyMap<PlayerId, readonly Point[]>;
}

/**
 * CPU対戦（一斉レース）。自分（P1）以外はボットが操作する。
 * 構築（40秒）→ ルート決定（20秒）→ 実行 を全員同時に繰り返す。
 * ボットは各フェーズの締め切りで、その時点の盤面から決める（自分の下書きは見ない）。
 */
export function useRaceGame() {
  const [race, setRace] = useState<RaceState | null>(null);
  const [match, setMatch] = useState(0);
  const [route, setRouteDraft] = useState<Point[]>([]);
  const [lost, setLost] = useState<EdgePair[]>([]);
  const [execution, setExecution] = useState<Execution | null>(null);
  const [played, setPlayed] = useState(0);
  const [timerEnabled, setTimerEnabled] = useState(true);
  const [course, setCourse] = useState<RaceCourseId>('normal');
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
    (playerCount: number, withTimer: boolean, courseId: RaceCourseId) => {
      setRace(createStandardRace(PLAYER_STYLES.slice(0, playerCount).map((p) => p.id), courseId, undefined, Math.floor(Math.random() * 2 ** 31)));
      setCourse(courseId);
      setMatch((m) => m + 1);
      setTimerEnabled(withTimer);
      setRouteDraft([]);
      setLost([]);
      setExecution(null);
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
  const canBuild = race?.phase === 'build' && !execution && !paused && !finishedMe;
  const draft = useBuildDraft(race, ME, canBuild, phaseKey);
  const { buildRef, setNotice } = draft;

  /** 全員の構築を反映して、ルート決定へ */
  const raceRef = useRef(race);
  raceRef.current = race;
  const finishBuild = useCallback(() => {
    const cur = raceRef.current;
    if (!cur || cur.phase !== 'build') return;
    let s = cur;
    cur.players.forEach((id, seat) => {
      const packet = packetOf(cur, id)!;
      if (isFinished(packet, cur)) return;
      const draft =
        id === ME ? buildRef.current : decideRaceBuild(cur, id, {
              aggression: RACE_BOTS[seat - 1]?.aggression ?? 0.3,
              caution: RACE_BOTS[seat - 1]?.caution ?? 0.7,
            });
      const r = setBuild(s, id, draft);
      if (r.ok) s = r.state;
    });
    const resolved = resolveBuilds(s);
    setLost(lostEdges(s, resolved, ME));
    setRace(resolved);
    const me = packetOf(resolved, ME);
    setRouteDraft(me ? [me.position] : []);
  }, [buildRef]);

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

  const changeRoute = useCallback(
    (next: Point[]) => {
      setRouteDraft(next);
      setNotice(null);
    },
    [setNotice],
  );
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
    // 最初の構築は開始の演出（INTRO_MS）が終わってから減り始める（表示は phaseMs で頭打ち）
    const intro = race?.turn === 1 && race.phase === 'build' ? INTRO_MS : 0;
    setDeadline(timed ? { key: phaseKey, at: now() + phaseMs + intro } : null);
  }, [phaseKey, timed, phaseMs, now]); // eslint-disable-line react-hooks/exhaustive-deps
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
  const { sprung, traps } = useMemo(
    () => (execution ? trapsAt(execution.base, execution.frames, played) : { sprung: [], traps: [...(race?.traps ?? [])] }),
    [race, execution, played],
  );

  const { viruses, infected, virusTrapped } = useMemo(
    () => (execution ? virusesAt(execution.base, execution.frames, played) : { viruses: [...(race?.viruses ?? [])], infected: [], virusTrapped: [] }),
    [race, execution, played],
  );

  const finished = race?.phase === 'finished' && !execution;
  const controller: RaceController | null = race
    ? {
        race,
        me: ME,
        names,
        build: draft.build,
        route,
        lost,
        traps,
        sprung,
        packets,
        viruses,
        infected,
        virusTrapped,
        routes: execution?.routes ?? null,
        execution: execution ? { played, total: execution.frames.length } : null,
        remainingMs,
        phaseMs,
        notice: draft.notice,
        finishedMe,
        waiting: false,
        draw: draft.draw,
        recycle: draft.recycle,
        recycleAll: draft.recycleAll,
        cancelAdds: draft.cancelAdds,
        trap: draft.trap,
        undo: draft.undo,
        redo: draft.redo,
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
        restart: () => start(race.players.length, timerEnabled, course),
      }
    : null;

  return { controller, start };
}
