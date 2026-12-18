import { currentPlayer, type Dir, type EditAction, type PlayerId } from '@delipake/core';
import type { ClientEditAction } from '@delipake/protocol';
import { useCallback, useMemo } from 'react';
import type { GameController } from '../game/controller';
import { useCountdown, usePlayback, usePreviews, useSelection } from '../game/hooks';
import { packetsDuringExecution } from '../game/view';
import type { useConnection } from './connection';

type Connection = ReturnType<typeof useConnection>;

const toClientAction = (a: EditAction): ClientEditAction =>
  a.type === 'pass'
    ? { type: 'pass' }
    : a.type === 'aim'
      ? { type: 'aim', dir: a.dir }
      : { type: a.type, a: a.a, b: a.b };

/** サーバーから受け取ったルーム状態をゲーム画面用のコントローラーに変換する */
export function useOnlineGame(conn: Connection): GameController | null {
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
    (action: EditAction) => conn.send({ t: 'action', action: toClientAction(action) }),
    [conn.send],
  );
  const sel = useSelection(game, active, canEdit, submit);

  // 実行フェーズは受信時点の経過時間から再生する（再接続しても位置がずれない）
  const stepMs = view?.stepMs ?? 450;
  const execKey = exec ? `exec-${exec.base.round}` : null;
  const startAt = exec ? Math.min(exec.frames.length, Math.floor(exec.elapsedMs / stepMs)) : 0;
  const played = usePlayback(execKey, exec?.frames ?? [], stepMs, startAt);

  const deadline = view?.turnRemainingMs != null ? receivedAt + view.turnRemainingMs : null;
  const remainingMs = useCountdown(deadline);

  // 矢印は自分の手番（と直前の待機）だけ選べる。予告は自分の分だけ
  const myTurn = active !== null && active === me;
  const previews = usePreviews(game, sel.tentative, exec !== null, myTurn ? me : null);
  const myPacket = game && me ? game.packets.find((p) => p.player === me) : undefined;
  const setAim = useCallback((dir: Dir) => conn.send({ t: 'action', action: { type: 'aim', dir } }), [conn.send]);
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
    selection: sel.selection,
    selectionIsRemoval: sel.selectionIsRemoval,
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
            skip: active === me ? () => conn.send({ t: 'ready' }) : null,
          }
        : null,
    turnMs: view.turnMs,
    message: sel.notice ?? conn.error,
    aim:
      myTurn && me && myPacket && conn.status === 'open'
        ? { player: me, dir: game.plans[me] ?? myPacket.heading, set: setAim }
        : null,
    tapSlot: sel.tapSlot,
    confirm: sel.confirm,
    clearSelection: sel.clearSelection,
    pass: sel.pass,
    quit: conn.leave,
    restart: view.hostId === me ? () => conn.send({ t: 'start' }) : null,
  };
}
