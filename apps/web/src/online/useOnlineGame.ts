import { currentPlayer, type Dir, type EditAction, type PlayerId } from '@delipake/core';
import { TIMING, type ClientEditAction } from '@delipake/protocol';
import { useCallback, useMemo } from 'react';
import type { GameController } from '../game/controller';
import { useCountdown, usePlayback, usePreviews, useTurnDraft } from '../game/hooks';
import { packetsDuringExecution } from '../game/view';
import type { useConnection } from './connection';

type Connection = ReturnType<typeof useConnection>;

const toClientAction = (a: EditAction): ClientEditAction =>
  a.type === 'pass'
    ? { type: 'pass' }
    : a.type === 'aim'
      ? { type: 'aim', dir: a.dir }
      : { type: 'edit', adds: a.adds, removes: a.removes };

/** サーバーから受け取ったルーム状態をゲーム画面用のコントローラーに変換する */
export function useOnlineGame(conn: Connection): GameController | null {
  const { send } = conn;
  const view = conn.room?.view ?? null;
  const receivedAt = conn.room?.receivedAt ?? 0;
  const game = view?.game ?? null;
  const me = conn.session?.playerId ?? null;
  const exec = view?.execution ?? null;

  const active = game && !exec ? currentPlayer(game) : null;
  const handoverDeadline = view?.handoverRemainingMs != null && active ? receivedAt + view.handoverRemainingMs : null;
  const handoverMs = useCountdown(handoverDeadline);
  const inHandover = handoverDeadline !== null;
  const canEdit = active !== null && active === me && conn.status === 'open' && !inHandover;

  const submit = useCallback(
    (action: EditAction) => send({ t: 'action', action: toClientAction(action) }),
    [send],
  );
  const draft = useTurnDraft(game, active, canEdit, submit);

  // 実行フェーズは受信時点の経過時間から再生する（再接続しても位置がずれない）
  const stepMs = view?.stepMs ?? TIMING.stepMs;
  const execKey = exec ? `exec-${exec.base.round}` : null;
  const startAt = exec ? Math.min(exec.frames.length, Math.floor(exec.elapsedMs / stepMs)) : 0;
  const played = usePlayback(execKey, exec?.frames ?? [], stepMs, startAt);

  const deadline = view?.turnRemainingMs != null ? receivedAt + view.turnRemainingMs : null;
  const remainingMs = useCountdown(deadline);

  // 矢印は、配送を終えるまで自分の手番でなくても選べる。予告は自分の分だけ
  const previews = usePreviews(game, draft.tentative, exec !== null, me);
  const myPacket = game && me ? game.packets.find((p) => p.player === me) : undefined;
  const canAim =
    game?.phase === 'edit' && !exec && conn.status === 'open' && !!myPacket && myPacket.status !== 'delivered';
  const setAim = useCallback((dir: Dir) => send({ t: 'action', action: { type: 'aim', dir } }), [send]);
  const packets = useMemo(
    () => (!game ? [] : exec ? packetsDuringExecution(exec.base, exec.frames, played) : game.packets),
    [game, exec, played],
  );

  const names = useMemo(() => new Map<PlayerId, string>(view?.members.map((m) => [m.playerId, m.name]) ?? []), [view]);
  const disconnected = useMemo(
    () => new Set<PlayerId>(view?.members.filter((m) => !m.connected).map((m) => m.playerId) ?? []),
    [view],
  );

  if (!view || !game) return null;
  return {
    game,
    names,
    me,
    disconnected,
    active,
    canEdit,
    packets,
    previews,
    execution: exec ? { played, total: exec.frames.length } : null,
    remainingMs,
    handover:
      inHandover && active
        ? {
            player: active,
            isMe: active === me,
            remainingMs: handoverMs ?? 0,
            totalMs: view.handoverMs,
            skip: active === me ? () => send({ t: 'ready' }) : null,
          }
        : null,
    turnMs: view.turnMs,
    message: draft.notice ?? conn.error,
    aim:
      canAim && me && myPacket
        ? { player: me, dir: game.plans[me] ?? myPacket.heading, set: setAim }
        : null,
    draw: draft.draw,
    cut: draft.cut,
    undo: draft.undo,
    redo: draft.redo,
    pass: draft.pass,
    pause: null,
    quit: conn.leave,
    restart: view.hostId === me ? () => conn.send({ t: 'start' }) : null,
  };
}
