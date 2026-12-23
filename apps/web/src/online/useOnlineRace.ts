import { isFinished, packetOf, type PlayerId, type Point, type RaceBuild } from '@delipake/core';
import { TIMING } from '@delipake/protocol';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { idleStatus, packetsAt, trapsAt, virusesAt, type RaceController } from '../race/controller';
import { useBuildDraft } from '../race/useBuildDraft';
import { useCountdown, usePlayback } from '../race/timing';
import type { useConnection } from './connection';

type Connection = ReturnType<typeof useConnection>;

/** 道を送る間隔（描いている間に何度も送りすぎない） */
const ROUTE_SEND_MS = 120;

/**
 * サーバーから受け取ったルーム状態をレース画面用のコントローラーに変換する。
 * 構築の下書きと道はこの端末で持ち、変わるたびにサーバーへ送る（締め切りの時点でサーバーにあるものが使われる）。
 */
export function useOnlineRace(conn: Connection): RaceController | null {
  const { send } = conn;
  const view = conn.room?.view ?? null;
  const receivedAt = conn.room?.receivedAt ?? 0;
  const exec = view?.execution ?? null;
  const race = exec ? exec.base : (view?.game ?? null);
  const me: PlayerId = conn.session?.playerId ?? '';
  const open = conn.status === 'open';

  const phase = exec ? 'execute' : (race?.phase ?? null);
  const phaseKey = race ? `${race.turn}-${phase}` : '';
  const myPacket = race ? packetOf(race, me) : undefined;
  const finishedMe = !!race && !!myPacket && isFinished(myPacket, race);
  const done = !!view?.done.includes(me);

  // --- 構築：下書きが変わるたびに丸ごと送る ---
  const sendBuild = useCallback(
    (b: RaceBuild) =>
      send({
        t: 'action',
        action: { type: 'build', adds: b.adds, ...(b.trap !== undefined ? { trap: b.trap } : {}) },
      }),
    [send],
  );
  const canBuild = phase === 'build' && open && !finishedMe && !done;
  const draft = useBuildDraft(race, me, canBuild, phaseKey, sendBuild);

  // --- ルート決定：道はこの端末で描き、少しまとめて送る ---
  const [route, setRouteState] = useState<{ key: string; points: Point[] }>({ key: '', points: [] });
  const start = myPacket?.position;
  const routePoints =
    phase === 'route' && route.key === phaseKey ? route.points : phase === 'route' && start ? [start] : [];
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef<Point[]>([]);
  const flushRoute = useCallback(() => {
    if (pending.current) clearTimeout(pending.current);
    pending.current = null;
    send({ t: 'action', action: { type: 'route', route: latest.current } });
  }, [send]);
  useEffect(() => () => {
    if (pending.current) clearTimeout(pending.current);
  }, []);
  const changeRoute = useCallback(
    (next: Point[]) => {
      if (phase !== 'route' || !open || finishedMe || done) return;
      setRouteState({ key: phaseKey, points: next });
      latest.current = next;
      if (!pending.current) pending.current = setTimeout(flushRoute, ROUTE_SEND_MS);
    },
    [phase, open, finishedMe, done, phaseKey, flushRoute],
  );

  // --- 実行：受信時点の経過時間から再生する（再接続しても位置がずれない）---
  const stepMs = view?.stepMs ?? TIMING.stepMs;
  const execKey = exec ? `exec-${exec.base.turn}` : null;
  const startAt = exec ? Math.min(exec.frames.length, Math.floor(exec.elapsedMs / stepMs)) : 0;
  const played = usePlayback(execKey, exec?.frames ?? [], stepMs, startAt);

  const deadline = view?.phaseRemainingMs != null ? receivedAt + view.phaseRemainingMs : null;
  // 最初の構築は開始の演出の分だけ長い。演出の間は制限時間のまま止めて見せる
  const countdown = useCountdown(deadline);
  const remainingMs = countdown === null || !view ? countdown : Math.min(view.phaseMs, countdown);

  const packets = useMemo(
    () => (!race ? [] : exec ? packetsAt(exec.base, exec.frames, played) : packetsAt(race, [], 0)),
    [race, exec, played],
  );
  const { viruses, infected, virusTrapped, shields, shielded, signatures, signed, vpns, express } = useMemo(
    () =>
      exec
        ? virusesAt(exec.base, exec.frames, played)
        : idleStatus(race),
    [race, exec, played],
  );
  const { sprung, traps } = useMemo(
    () => (exec ? trapsAt(exec.base, exec.frames, played) : { sprung: [], traps: [...(race?.traps ?? [])] }),
    [race, exec, played],
  );
  const routes = useMemo(() => (exec ? new Map(Object.entries(exec.base.routes)) : null), [exec]);
  const names = useMemo(() => new Map<PlayerId, string>(view?.members.map((m) => [m.playerId, m.name]) ?? []), [view]);
  const members = view?.members;
  const cpu = useMemo(() => members?.filter((m) => m.bot || m.cpu).map((m) => m.playerId) ?? [], [members]);
  const offline = useMemo(() => members?.filter((m) => m.cpu).map((m) => m.playerId) ?? [], [members]);
  const left = useMemo(() => members?.filter((m) => m.left).map((m) => m.playerId) ?? [], [members]);

  if (!view || !race) return null;
  const isHost = view.hostId === me;
  return {
    race,
    me,
    names,
    build: draft.build,
    route: routePoints,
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
    routes,
    execution: exec ? { played, total: exec.frames.length } : null,
    record: exec,
    remainingMs,
    phaseMs: view.phaseMs,
    notice: draft.notice ?? conn.error,
    finishedMe,
    waiting: done && (phase === 'build' || phase === 'route'),
    draw: draft.draw,
    stroke: draft.stroke,
    strokeEnd: draft.strokeEnd,
    cancelAdds: draft.cancelAdds,
    trap: draft.trap,
    toggleVpn: draft.toggleVpn,
    undo: draft.undo,
    redo: draft.redo,
    ready: () => {
      if (phase === 'build' && open) send({ t: 'action', action: { type: 'done' } });
    },
    setRoute: changeRoute,
    clearRoute: () => {
      if (start) changeRoute([start]);
    },
    decide: () => {
      if (phase !== 'route' || !open) return;
      // まだ送っていない道があれば、先に届けてから決定する
      if (pending.current) flushRoute();
      send({ t: 'action', action: { type: 'done' } });
    },
    pause: null,
    quit: conn.leave,
    restart: isHost ? () => send({ t: 'start' }) : null,
    waitingRestartText: isHost ? undefined : 'ホストが再戦を始めるのを待っています',
    cpu,
    offline,
    left,
    leave: conn.leave,
    reward: conn.reward,
  };
}
