import {
  applyAction,
  createStandardGame,
  currentPlayer,
  decideBotMove,
  executeRound,
  type Dir,
  type EditAction,
  type GameState,
  type PlayerId,
  type StepFrame,
} from '@delipake/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GameController } from './game/controller';
import { useCountdown, usePlayback, usePreviews, useTurnDraft } from './game/hooks';
import { ACTION_ERROR_TEXT } from './game/messages';
import { packetsDuringExecution } from './game/view';
import { PLAYER_STYLES } from './theme';

export const TURN_MS = 10_000;
export const STEP_MS = 450;
/** 自分の番の前の待機時間（心の準備用）。この後に手番タイマーが始まる。 */
export const HANDOVER_MS = 5_000;
/** ボットの番の前の待機時間。待ち時間が長くなりすぎないよう短めにする */
const BOT_HANDOVER_MS = 2_000;
const SETTLE_MS = 250;

/** この端末のプレイヤー。残りの席はボットが操作する */
export const ME: PlayerId = 'P1';

/** ボットの名前と性格（邪魔をする確率）。オンライン対戦の相手のように見せる */
const BOTS: readonly { readonly name: string; readonly aggression: number }[] = [
  { name: 'ハコスケ', aggression: 0.55 },
  { name: 'ガムテ', aggression: 0.7 },
  { name: 'クラフト', aggression: 0.4 },
];

interface Execution {
  readonly key: string;
  readonly base: GameState;
  readonly next: GameState;
  readonly frames: readonly StepFrame[];
}

const NO_ONE: ReadonlySet<string> = new Set();
const between = (min: number, max: number) => min + Math.random() * (max - min);

/** 状態に1手を適用する（無効な手は無視） */
const applied = (action: EditAction) => (g: GameState | null) => {
  if (!g) return g;
  const r = applyAction(g, action);
  return r.ok ? r.state : g;
};

/**
 * CPU対戦。自分（P1）以外はボットが操作する。ゲーム状態はすべてこの端末で管理する。
 * ボットは考える間を置いてから「つなぐ → 切る → 手番終了」を順に行い、下書きが盤面に見える。
 */
export function useBotGame() {
  const [game, setGame] = useState<GameState | null>(null);
  const [execution, setExecution] = useState<Execution | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [timerEnabled, setTimerEnabled] = useState(true);
  const [deadline, setDeadline] = useState<{ key: string; at: number } | null>(null);
  const [readyKey, setReadyKey] = useState<string | null>(null);
  const [handoverDeadline, setHandoverDeadline] = useState<{ key: string; at: number } | null>(null);

  const players = game?.players.length ?? 0;
  const names = useMemo(() => {
    const map = new Map<PlayerId, string>([[ME, 'YOU']]);
    PLAYER_STYLES.slice(1, players).forEach((p, i) => map.set(p.id, BOTS[i]!.name));
    return map;
  }, [players]);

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
  const myTurn = active === ME;
  const botActive = active !== null && !myTurn ? active : null;

  // --- 交代の待機：タイマーありのとき、手番ごとに数秒置いてから手番タイマーを始める ---
  const turnKey = game ? `${game.round}-${game.turnIndex}-${game.phase}` : '';
  const timed = timerEnabled && game?.phase === 'edit';
  const handoverMs = myTurn ? HANDOVER_MS : BOT_HANDOVER_MS;
  const inHandover = timed && active !== null && readyKey !== turnKey;
  useEffect(() => {
    setHandoverDeadline(inHandover ? { key: turnKey, at: Date.now() + handoverMs } : null);
  }, [turnKey, inHandover, handoverMs]);
  const handoverCountdown = useCountdown(handoverDeadline?.at ?? null);
  const handoverRemainingMs = !inHandover
    ? null
    : handoverDeadline?.key === turnKey
      ? Math.min(handoverMs, handoverCountdown ?? handoverMs)
      : handoverMs;
  const endHandover = useCallback(() => setReadyKey(turnKey), [turnKey]);
  useEffect(() => {
    if (handoverRemainingMs === 0) endHandover();
  }, [handoverRemainingMs, endHandover]);

  const canEdit = myTurn && !inHandover;
  const draft = useTurnDraft(game, active, canEdit, submit);

  // --- ボットの手番：考える間を置いて、矢印（秘密）→ つなぐ → 切る → 手番終了 を順に行う ---
  const botTurn = botActive && !inHandover && game?.phase === 'edit' ? turnKey : null;
  const gameRef = useRef(game);
  gameRef.current = game;
  useEffect(() => {
    const g = gameRef.current;
    if (!botTurn || !g || !botActive) return;
    const player = botActive;
    const seat = g.players.indexOf(player) - 1;
    const move = decideBotMove(g, player, { aggression: BOTS[seat]?.aggression ?? 0.5 });
    const plan: [number, EditAction][] = [];
    let at = between(900, 1900);
    if (move) {
      plan.push([at, { type: 'aim', player, dir: move.aim }]);
      if (move.add) {
        plan.push([at, { type: 'edit', player, add: move.add, remove: null }]);
        at += between(500, 1100);
      }
      if (move.remove) {
        plan.push([at, { type: 'edit', player, add: move.add, remove: move.remove }]);
        at += between(600, 1200);
      }
    }
    plan.push([at, { type: 'pass', player }]);
    const ids = plan.map(([ms, action]) => setTimeout(() => setGame(applied(action)), ms));
    return () => ids.forEach(clearTimeout);
  }, [botTurn, botActive]);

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
      if (myTurn) draft.pass();
      else if (botActive) setGame(applied({ type: 'pass', player: botActive }));
    }
  }, [remainingMs, deadline, turnKey, draft, myTurn, botActive]);

  // 矢印は自分の手番（と直前の待機）だけ選べる。予告も自分の分だけ
  const previews = usePreviews(game, draft.tentative, execution !== null, myTurn ? ME : null);
  const myPacket = game?.packets.find((p) => p.player === ME);
  const setAim = useCallback((dir: Dir) => setGame(applied({ type: 'aim', player: ME, dir })), []);
  const packets = useMemo(
    () => (!game ? [] : execution ? packetsDuringExecution(execution.base, execution.frames, played) : game.packets),
    [game, execution, played],
  );

  const controller: GameController | null = game
    ? {
        game,
        names,
        me: ME,
        disconnected: NO_ONE,
        active,
        canEdit,
        packets,
        previews,
        execution: execution ? { played, total: execution.frames.length } : null,
        remainingMs,
        turnMs: TURN_MS,
        message: draft.notice ?? message,
        handover:
          active !== null && handoverRemainingMs !== null
            ? {
                player: active,
                isMe: myTurn,
                remainingMs: handoverRemainingMs,
                totalMs: handoverMs,
                skip: myTurn ? endHandover : null,
              }
            : null,
        aim: myTurn && myPacket ? { player: ME, dir: game.plans[ME] ?? myPacket.heading, set: setAim } : null,
        draw: draft.draw,
        press: draft.press,
        undo: draft.undo,
        redo: draft.redo,
        pass: draft.pass,
        quit,
        restart: () => start(game.players.length, timerEnabled),
      }
    : null;

  return { controller, start };
}
