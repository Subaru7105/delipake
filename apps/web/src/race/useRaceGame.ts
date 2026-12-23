import {
  closeRoutes,
  createStandardRace,
  decideRaceBuild,
  decideRaceRoute,
  executeRace,
  isFinished,
  isSigner,
  isVpnUser,
  packetOf,
  resolveBuilds,
  setBuild,
  setRoute,
  type PlayerId,
  type Point,
  type RaceFrame,
  type RaceItem,
  type RaceState,
} from '@delipake/core';
import { RACE_BOTS, TIMING } from '@delipake/protocol';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PLAYER_STYLES } from '../theme';
import { usePausableClock, useTicker } from '../cpu/clock';
import { idleStatus, packetsAt, trapsAt, virusesAt, type RaceController } from './controller';
import { clearCpuGame, saveCpuGame, type CpuSave } from './cpuSave';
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


interface Execution {
  readonly key: string;
  readonly base: RaceState;
  readonly next: RaceState;
  readonly frames: readonly RaceFrame[];
  readonly routes: ReadonlyMap<PlayerId, readonly Point[]>;
}

/**
 * CPU対戦（一斉レース）。自分（P1）以外はボットが操作する。
 * 構築（50秒）→ ルート決定（30秒）→ 実行 を全員同時に繰り返す。
 * ボットは各フェーズの締め切りで、その時点の盤面から決める（自分の下書きは見ない）。
 */
export function useRaceGame() {
  const [race, setRace] = useState<RaceState | null>(null);
  const [match, setMatch] = useState(0);
  const [route, setRouteDraft] = useState<Point[]>([]);
  const [execution, setExecution] = useState<Execution | null>(null);
  const [played, setPlayed] = useState(0);
  const [timerEnabled, setTimerEnabled] = useState(true);
  // チュートリアルの練習試合：CPUは検問を置かず、途中経過も保存しない（「続きから」を上書きしない）
  const [practice, setPractice] = useState(false);
  const practiceRef = useRef(practice);
  practiceRef.current = practice;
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

  /** item は自分（P1）のアイテム。CPUは性格で決まったアイテム（RACE_BOTS の item）を使う。asPractice はチュートリアルの練習試合 */
  const start = useCallback(
    (playerCount: number, withTimer: boolean, item: RaceItem = 'trap', asPractice = false) => {
      const ids = PLAYER_STYLES.slice(0, playerCount).map((p) => p.id);
      const items: Record<PlayerId, RaceItem> = { [ME]: item };
      ids.slice(1).forEach((id, i) => {
        const botItem = RACE_BOTS[i]?.item;
        if (botItem) items[id] = botItem;
      });
      setRace(createStandardRace(ids, undefined, Math.floor(Math.random() * 2 ** 31), items));
      setMatch((m) => m + 1);
      setTimerEnabled(withTimer);
      setPractice(asPractice);
      setRouteDraft([]);
      setExecution(null);
      setPause(false);
    },
    [setPause],
  );

  /** 保存しておいた途中経過から再開する（そのフェーズの最初から。実行の途中なら、その実行を最初から再生する） */
  const resume = useCallback(
    (save: CpuSave) => {
      const me = packetOf(save.race, ME);
      setRace(save.race);
      setMatch((m) => m + 1);
      setTimerEnabled(save.timerEnabled);
      setPractice(false);
      setRouteDraft(save.race.phase === 'route' && me ? [me.position] : []);
      setExecution(
        save.execution
          ? { key: `resume-${save.race.turn}`, base: save.execution.base, next: save.execution.next, frames: save.execution.frames, routes: new Map(save.execution.routes) }
          : null,
      );
      setPlayed(0);
      setPause(false);
    },
    [setPause],
  );

  // 盤面が変わるたびに途中経過を保存し、試合が終わったら消す
  useEffect(() => {
    if (!race || practice) return;
    if (race.phase === 'finished' && !execution) {
      clearCpuGame();
      return;
    }
    saveCpuGame({
      race,
      execution: execution
        ? { base: execution.base, next: execution.next, frames: execution.frames, routes: [...execution.routes] }
        : null,
      timerEnabled,
    });
  }, [race, execution, timerEnabled, practice]);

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
        id === ME
          ? buildRef.current
          : decideRaceBuild(
              cur,
              id,
              practiceRef.current
                ? { aggression: 0, caution: 0 }
                : { aggression: RACE_BOTS[seat - 1]?.aggression ?? 0.3, caution: RACE_BOTS[seat - 1]?.caution ?? 0.7 },
            );
      const r = setBuild(s, id, draft);
      if (r.ok) s = r.state;
    });
    const resolved = resolveBuilds(s);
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

  const { viruses, infected, virusTrapped, shields, shielded, signatures, signed, vpns, express } = useMemo(
    () =>
      execution
        ? virusesAt(execution.base, execution.frames, played)
        : idleStatus(race),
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
        traps,
        sprung,
        packets,
        viruses,
        infected,
        virusTrapped,
        shields,
        shielded,
        signatures,
        signed,
        vpns,
        express,
        routes: execution?.routes ?? null,
        execution: execution ? { played, total: execution.frames.length } : null,
        record: execution,
        remainingMs,
        phaseMs,
        notice: draft.notice,
        finishedMe,
        waiting: false,
        draw: draft.draw,
        stroke: draft.stroke,
        strokeEnd: draft.strokeEnd,
        cancelAdds: draft.cancelAdds,
        trap: draft.trap,
        toggleVpn: draft.toggleVpn,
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
        practice,
        // 練習試合は、上部バーの「おわる」で抜ける（一時停止のメニューは「続きから」の話になるので出さない）
        pause: finished || practice ? null : { paused, toggle: () => setPause(!paused) },
        quit,
        end: () => {
          quit();
          if (!practice) clearCpuGame();
        },
        restart: () => start(race.players.length, timerEnabled, isSigner(race, ME) ? 'signature' : isVpnUser(race, ME) ? 'vpn' : 'trap', practice),
      }
    : null;

  return { controller, start, resume };
}
