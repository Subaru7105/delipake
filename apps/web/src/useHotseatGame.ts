import {
  applyAction,
  createStandardGame,
  currentPlayer,
  executeRound,
  type ActionError,
  type Dir,
  type EditAction,
  type GameState,
  type StepFrame,
} from '@delipake/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GameController } from './game/controller';
import { useCountdown, usePlayback, usePreviews, useSelection } from './game/hooks';
import { packetsDuringExecution } from './game/view';
import { PLAYER_STYLES } from './theme';

export const TURN_MS = 10_000;
export const STEP_MS = 450;
/** 交代時の待機時間（心の準備用）。この後に手番タイマーが始まる。 */
export const HANDOVER_MS = 5_000;
const SETTLE_MS = 250;

export const ACTION_ERROR_TEXT: Record<ActionError, string> = {
  not_edit_phase: '今は編集できません',
  not_your_turn: 'あなたの手番ではありません',
  out_of_bounds: '盤面の外です',
  not_adjacent: '隣り合うノードだけつなげます',
  edge_exists: 'すでに線があります',
  edge_not_found: '線がありません',
  bad_direction: 'その方向は選べません',
};

interface Execution {
  readonly key: string;
  readonly base: GameState;
  readonly next: GameState;
  readonly frames: readonly StepFrame[];
}

const NAMES = new Map(PLAYER_STYLES.map((p) => [p.id, p.name]));
const NO_ONE: ReadonlySet<string> = new Set();

/** 1台の端末で交代しながら遊ぶモード。ゲーム状態はすべてこの端末で管理する。 */
export function useHotseatGame() {
  const [game, setGame] = useState<GameState | null>(null);
  const [execution, setExecution] = useState<Execution | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [timerEnabled, setTimerEnabled] = useState(true);
  const [deadline, setDeadline] = useState<{ key: string; at: number } | null>(null);
  const [readyKey, setReadyKey] = useState<string | null>(null);
  const [handoverDeadline, setHandoverDeadline] = useState<{ key: string; at: number } | null>(null);

  const start = useCallback((playerCount: number, withTimer: boolean) => {
    setGame(createStandardGame(PLAYER_STYLES.slice(0, playerCount).map((p) => p.id)));
    setTimerEnabled(withTimer);
    setReadyKey(null);
    setExecution(null);
    setMessage(null);
  }, []);

  const quit = useCallback(() => {
    setGame(null);
    setExecution(null);
  }, []);

  const submit = useCallback(
    (action: EditAction) => {
      if (!game) return;
      const result = applyAction(game, action);
      if (!result.ok) {
        setMessage(ACTION_ERROR_TEXT[result.error]);
        return;
      }
      setGame(result.state);
      setMessage(null);
    },
    [game],
  );

  const active = game && !execution ? currentPlayer(game) : null;

  // --- 交代の待機：タイマーありのとき、手番ごとに数秒置いてから手番タイマーを始める ---
  const turnKey = game ? `${game.round}-${game.turnIndex}-${game.phase}` : '';
  const timed = timerEnabled && game?.phase === 'edit';
  const inHandover = timed && active !== null && readyKey !== turnKey;
  useEffect(() => {
    setHandoverDeadline(inHandover ? { key: turnKey, at: Date.now() + HANDOVER_MS } : null);
  }, [turnKey, inHandover]);
  const handoverCountdown = useCountdown(handoverDeadline?.at ?? null);
  const handoverRemainingMs = !inHandover
    ? null
    : handoverDeadline?.key === turnKey
      ? Math.min(HANDOVER_MS, handoverCountdown ?? HANDOVER_MS)
      : HANDOVER_MS;
  const endHandover = useCallback(() => setReadyKey(turnKey), [turnKey]);
  useEffect(() => {
    if (handoverRemainingMs === 0) endHandover();
  }, [handoverRemainingMs, endHandover]);

  const canEdit = active !== null && !inHandover;
  const sel = useSelection(game, active, canEdit, submit);

  // --- 実行フェーズ：全員の編集が終わったら計算し、1歩ずつ再生してから確定する ---
  useEffect(() => {
    if (game?.phase === 'execute' && !execution) {
      const { state, frames } = executeRound(game);
      setExecution({ key: `exec-${game.round}`, base: game, next: state, frames });
    }
  }, [game, execution]);

  const played = usePlayback(execution?.key ?? null, execution?.frames ?? [], STEP_MS);
  useEffect(() => {
    if (!execution || played < execution.frames.length) return;
    const id = setTimeout(() => {
      setGame(execution.next);
      setExecution(null);
    }, STEP_MS + SETTLE_MS);
    return () => clearTimeout(id);
  }, [execution, played]);

  // --- 手番タイマー：交代の待機が終わってから始まる。時間切れはパス扱い ---
  useEffect(() => {
    setDeadline(timed && !inHandover ? { key: turnKey, at: Date.now() + TURN_MS } : null);
  }, [turnKey, timed, inHandover]);

  const countdown = useCountdown(deadline?.at ?? null);
  // 手番が切り替わった直後は、新しい期限が設定されるまで満タン扱いにする
  const remainingMs = !timed ? null : deadline?.key === turnKey ? Math.min(TURN_MS, countdown ?? TURN_MS) : TURN_MS;

  const firedFor = useRef<string | null>(null);
  useEffect(() => {
    if (remainingMs === 0 && deadline?.key === turnKey && firedFor.current !== turnKey) {
      firedFor.current = turnKey;
      sel.pass();
    }
  }, [remainingMs, deadline, turnKey, sel]);

  // 矢印：手番の人だけ（交代の待機中も）選べる。予告も手番の人の分だけ出す
  const previews = usePreviews(game, sel.tentative, execution !== null, active);
  const aimPacket = active && game ? game.packets.find((p) => p.player === active) : undefined;
  const setAim = useCallback(
    (dir: Dir) => {
      if (!game || !active) return;
      const r = applyAction(game, { type: 'aim', player: active, dir });
      if (r.ok) setGame(r.state);
    },
    [game, active],
  );
  const packets = useMemo(
    () => (!game ? [] : execution ? packetsDuringExecution(execution.base, execution.frames, played) : game.packets),
    [game, execution, played],
  );

  const controller: GameController | null = game
    ? {
        game,
        names: NAMES,
        me: null,
        disconnected: NO_ONE,
        active,
        canEdit,
        selection: sel.selection,
        selectionIsRemoval: sel.selectionIsRemoval,
        packets,
        previews,
        execution: execution ? { played, total: execution.frames.length } : null,
        remainingMs,
        turnMs: TURN_MS,
        message,
        handover:
          active !== null && handoverRemainingMs !== null
            ? { player: active, isMe: false, remainingMs: handoverRemainingMs, totalMs: HANDOVER_MS, skip: endHandover }
            : null,
        aim:
          game && active && aimPacket
            ? { player: active, dir: game.plans[active] ?? aimPacket.heading, set: setAim }
            : null,
        tapSlot: sel.tapSlot,
        confirm: sel.confirm,
        clearSelection: sel.clearSelection,
        pass: sel.pass,
        quit,
        restart: () => start(game.players.length, timerEnabled),
      }
    : null;

  return { controller, start };
}
