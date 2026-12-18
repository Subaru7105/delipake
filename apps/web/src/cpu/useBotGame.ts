import {
  applyAction,
  createStandardGame,
  currentPlayer,
  executeRound,
  type Dir,
  type EditAction,
  type GameState,
  type PlayerId,
  type StepFrame,
} from '@delipake/core';
import { TIMING } from '@delipake/protocol';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GameController } from '../game/controller';
import { usePlayback, usePreviews, useTurnDraft } from '../game/hooks';
import { ACTION_ERROR_TEXT } from '../game/messages';
import { packetsDuringExecution } from '../game/view';
import { PLAYER_STYLES } from '../theme';
import { applied, BOTS, botPlan, type BotPlan } from './bots';
import { usePausableClock, useTicker } from './clock';

// 手番の時間・待機・1歩の演出はオンライン対戦と同じ値（protocol の TIMING）
export const TURN_MS = TIMING.turnMs;
export const STEP_MS = TIMING.stepMs;
/** 自分の番の前の待機時間（心の準備用）。この後に手番タイマーが始まる。 */
export const HANDOVER_MS = TIMING.handoverMs;
/** ボットの番の前の待機時間。待ち時間が長くなりすぎないよう短めにする */
const BOT_HANDOVER_MS = 2_000;
const SETTLE_MS = 250;

/** この端末のプレイヤー。残りの席はボットが操作する */
export const ME: PlayerId = 'P1';

interface Execution {
  readonly key: string;
  readonly base: GameState;
  readonly next: GameState;
  readonly frames: readonly StepFrame[];
}

const NO_ONE: ReadonlySet<string> = new Set();

/**
 * CPU対戦。自分（P1）以外はボットが操作する。ゲーム状態はすべてこの端末で管理する。
 * ボットは考える間を置いてから「つなぐ → 切る → 手番終了」を順に行い、下書きが盤面に見える。
 * 一時停止できる（タブを離れたときも自動で止まる）。
 */
export function useBotGame() {
  const [game, setGame] = useState<GameState | null>(null);
  /** 何試合目か。再戦で手番のキーが前の試合と重ならないようにする */
  const [match, setMatch] = useState(0);
  const [execution, setExecution] = useState<Execution | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [timerEnabled, setTimerEnabled] = useState(true);
  const [deadline, setDeadline] = useState<{ key: string; at: number } | null>(null);
  const [readyKey, setReadyKey] = useState<string | null>(null);
  const [handoverDeadline, setHandoverDeadline] = useState<{ key: string; at: number } | null>(null);
  const { paused, setPause, now } = usePausableClock();

  const players = game?.players.length ?? 0;
  const names = useMemo(() => {
    const map = new Map<PlayerId, string>([[ME, 'YOU']]);
    PLAYER_STYLES.slice(1, players).forEach((p, i) => map.set(p.id, BOTS[i]!.name));
    return map;
  }, [players]);

  const start = useCallback(
    (playerCount: number, withTimer: boolean) => {
      setGame(createStandardGame(PLAYER_STYLES.slice(0, playerCount).map((p) => p.id)));
      setMatch((m) => m + 1);
      setTimerEnabled(withTimer);
      setReadyKey(null);
      setExecution(null);
      setMessage(null);
      setPause(false);
    },
    [setPause],
  );

  const quit = useCallback(() => {
    setGame(null);
    setExecution(null);
    setPause(false);
  }, [setPause]);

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
  const finished = game?.phase === 'finished' && !execution;

  // タブを離れたら自動で一時停止する（スマホで別のアプリに切り替えたときなど）
  useEffect(() => {
    if (!game || finished) return;
    const onHide = () => {
      if (document.hidden) setPause(true);
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [game, finished, setPause]);

  // --- 交代の待機：タイマーありのとき、手番ごとに数秒置いてから手番タイマーを始める ---
  const turnKey = game ? `${match}-${game.round}-${game.turnIndex}-${game.phase}` : '';
  const timed = timerEnabled && game?.phase === 'edit';
  const handoverMs = myTurn ? HANDOVER_MS : BOT_HANDOVER_MS;
  const inHandover = timed && active !== null && readyKey !== turnKey;
  useEffect(() => {
    setHandoverDeadline(inHandover ? { key: turnKey, at: now() + handoverMs } : null);
  }, [turnKey, inHandover, handoverMs, now]);
  useTicker(!paused && (inHandover || timed));
  const handoverRemainingMs = !inHandover
    ? null
    : handoverDeadline?.key === turnKey
      ? Math.min(handoverMs, Math.max(0, handoverDeadline.at - now()))
      : handoverMs;
  const endHandover = useCallback(() => setReadyKey(turnKey), [turnKey]);
  useEffect(() => {
    if (handoverRemainingMs === 0) endHandover();
  }, [handoverRemainingMs, endHandover]);

  const canEdit = myTurn && !inHandover && !paused;
  const draft = useTurnDraft(game, active, canEdit, submit);

  // --- ボットの手番：考える間を置いて、矢印（秘密）→ つなぐ → 切る → 手番終了 を1つずつ行う ---
  // 一時停止中は止め、再開するとその操作の待ち時間から続ける
  const botTurn = botActive && !inHandover && game?.phase === 'edit' ? turnKey : null;
  const gameRef = useRef(game);
  gameRef.current = game;
  const plan = useRef<BotPlan | null>(null);
  const [botTick, setBotTick] = useState(0);
  useEffect(() => {
    const g = gameRef.current;
    if (!botTurn || !g || !botActive || paused) return;
    if (plan.current?.key !== botTurn) plan.current = botPlan(botTurn, g, botActive);
    const p = plan.current;
    const step = p.steps[p.next];
    if (!step) return;
    const id = setTimeout(() => {
      p.next += 1;
      setGame(applied(step[1]));
      setBotTick((t) => t + 1);
    }, step[0]);
    return () => clearTimeout(id);
  }, [botTurn, botActive, paused, botTick]);

  // --- 実行フェーズ：全員の編集が終わったら計算し、1歩ずつ再生してから確定する ---
  useEffect(() => {
    if (game?.phase === 'execute' && !execution) {
      const { state, frames } = executeRound(game);
      setExecution({ key: `exec-${match}-${game.round}`, base: game, next: state, frames });
    }
  }, [game, execution, match]);

  const played = usePlayback(execution?.key ?? null, execution?.frames ?? [], STEP_MS, 0, paused);
  useEffect(() => {
    if (!execution || paused || played < execution.frames.length) return;
    const id = setTimeout(() => {
      setGame(execution.next);
      setExecution(null);
    }, STEP_MS + SETTLE_MS);
    return () => clearTimeout(id);
  }, [execution, played, paused]);

  // --- 手番タイマー：交代の待機が終わってから始まる。時間切れはパス扱い ---
  useEffect(() => {
    setDeadline(timed && !inHandover ? { key: turnKey, at: now() + TURN_MS } : null);
  }, [turnKey, timed, inHandover, now]);

  // 手番が切り替わった直後は、新しい期限が設定されるまで満タン扱いにする
  const remainingMs = !timed
    ? null
    : deadline?.key === turnKey
      ? Math.min(TURN_MS, Math.max(0, deadline.at - now()))
      : TURN_MS;

  const firedFor = useRef<string | null>(null);
  useEffect(() => {
    if (remainingMs === 0 && deadline?.key === turnKey && firedFor.current !== turnKey) {
      firedFor.current = turnKey;
      if (myTurn) submit({ type: 'pass', player: ME });
      else if (botActive) setGame(applied({ type: 'pass', player: botActive }));
    }
  }, [remainingMs, deadline, turnKey, submit, myTurn, botActive]);

  // 矢印は、配送を終えるまで自分の手番でなくても選べる。予告は自分の分だけ
  const previews = usePreviews(game, draft.tentative, execution !== null, ME);
  const myPacket = game?.packets.find((p) => p.player === ME);
  const canAim = game?.phase === 'edit' && !execution && !paused && !!myPacket && myPacket.status !== 'delivered';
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
                skip: myTurn && !paused ? endHandover : null,
              }
            : null,
        aim:
          canAim && myPacket ? { player: ME, dir: game.plans[ME] ?? myPacket.heading, set: setAim } : null,
        draw: draft.draw,
        cut: draft.cut,
        undo: draft.undo,
        redo: draft.redo,
        pass: draft.pass,
        pause: finished ? null : { paused, toggle: () => setPause(!paused) },
        quit,
        restart: () => start(game.players.length, timerEnabled),
      }
    : null;

  return { controller, start };
}
