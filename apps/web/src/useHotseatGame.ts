import {
  applyAction,
  createStandardGame,
  currentPlayer,
  EdgeIndex,
  executeRound,
  previewPath,
  type ActionError,
  type Dir,
  type EditAction,
  type GameState,
  type PacketStatus,
  type PlayerId,
  type Point,
  type StepFrame,
} from '@delipake/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Slot } from './geometry';
import { PLAYER_STYLES } from './theme';

export const TURN_MS = 10_000;
export const STEP_MS = 450;

const ERROR_TEXT: Record<ActionError, string> = {
  not_edit_phase: '今は編集できません',
  not_your_turn: 'あなたの手番ではありません',
  out_of_bounds: '盤面の外です',
  not_adjacent: '隣り合うノードだけつなげます',
  edge_exists: 'すでに線があります',
  edge_not_found: '線がありません',
};

interface Execution {
  readonly base: GameState;
  readonly next: GameState;
  readonly frames: readonly StepFrame[];
  /** 再生済みのフレーム数 */
  readonly played: number;
}

export interface PacketView {
  readonly player: PlayerId;
  readonly position: Point;
  readonly heading: Dir;
  readonly status: PacketStatus;
}

export function useHotseatGame() {
  const [game, setGame] = useState<GameState | null>(null);
  const [selection, setSelection] = useState<Slot | null>(null);
  const [execution, setExecution] = useState<Execution | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [timerEnabled, setTimerEnabled] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const [deadline, setDeadline] = useState<{ key: string; at: number } | null>(null);

  const start = useCallback((playerCount: number, withTimer: boolean) => {
    setGame(createStandardGame(PLAYER_STYLES.slice(0, playerCount).map((p) => p.id)));
    setTimerEnabled(withTimer);
    setSelection(null);
    setExecution(null);
    setMessage(null);
  }, []);

  const quit = useCallback(() => {
    setGame(null);
    setExecution(null);
    setSelection(null);
  }, []);

  const active = game ? currentPlayer(game) : null;

  const actionFor = useCallback(
    (g: GameState, slot: Slot, player: PlayerId): EditAction =>
      new EdgeIndex(g.edges).has(slot.a, slot.b)
        ? { type: 'remove', player, a: slot.a, b: slot.b }
        : { type: 'add', player, a: slot.a, b: slot.b },
    [],
  );

  const dispatch = useCallback((g: GameState, action: EditAction) => {
    const result = applyAction(g, action);
    if (!result.ok) {
      setMessage(ERROR_TEXT[result.error]);
      return;
    }
    setGame(result.state);
    setSelection(null);
    setMessage(null);
  }, []);

  const confirm = useCallback(() => {
    if (!game || !active || !selection) return;
    dispatch(game, actionFor(game, selection, active));
  }, [game, active, selection, dispatch, actionFor]);

  const pass = useCallback(() => {
    if (!game || !active) return;
    dispatch(game, { type: 'pass', player: active });
  }, [game, active, dispatch]);

  /** 1回目のタップで選択（予告表示）、同じ場所をもう一度タップで確定 */
  const tapSlot = useCallback(
    (slot: Slot) => {
      if (!game || !active || execution) return;
      const same =
        selection &&
        selection.a.x === slot.a.x && selection.a.y === slot.a.y &&
        selection.b.x === slot.b.x && selection.b.y === slot.b.y;
      if (same) dispatch(game, actionFor(game, slot, active));
      else setSelection(slot);
    },
    [game, active, execution, selection, dispatch, actionFor],
  );

  // --- 実行フェーズ：全員の編集が終わったら計算し、1歩ずつ再生する ---
  useEffect(() => {
    if (game?.phase === 'execute' && !execution) {
      const { state, frames } = executeRound(game);
      setExecution({ base: game, next: state, frames, played: 0 });
    }
  }, [game, execution]);

  useEffect(() => {
    if (!execution) return;
    if (execution.played < execution.frames.length) {
      const id = setTimeout(() => setExecution({ ...execution, played: execution.played + 1 }), STEP_MS);
      return () => clearTimeout(id);
    }
    const id = setTimeout(() => {
      setGame(execution.next);
      setExecution(null);
    }, STEP_MS + 250);
    return () => clearTimeout(id);
  }, [execution]);

  // --- 手番タイマー：時間切れはパス扱い ---
  const turnKey = game ? `${game.round}-${game.turnIndex}-${game.phase}` : '';
  const timed = timerEnabled && game?.phase === 'edit';
  useEffect(() => {
    setDeadline(timed ? { key: turnKey, at: Date.now() + TURN_MS } : null);
    setNow(Date.now());
  }, [turnKey, timed]);

  useEffect(() => {
    if (deadline === null) return;
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, [deadline]);

  const firedFor = useRef<string | null>(null);
  // 手番が切り替わった直後は、新しい期限が設定されるまで満タン扱いにする
  const remainingMs = !timed
    ? null
    : deadline?.key === turnKey
      ? Math.min(TURN_MS, Math.max(0, deadline.at - now))
      : TURN_MS;
  useEffect(() => {
    if (remainingMs === 0 && firedFor.current !== turnKey) {
      firedFor.current = turnKey;
      pass();
    }
  }, [remainingMs, turnKey, pass]);

  // --- 表示用データ ---
  const packets: PacketView[] = useMemo(() => {
    if (!game) return [];
    if (!execution) return [...game.packets];
    const views = new Map<PlayerId, PacketView>(execution.base.packets.map((p) => [p.player, p]));
    for (const frame of execution.frames.slice(0, execution.played)) {
      for (const m of frame.moves) {
        const prev = views.get(m.player);
        if (!prev) continue;
        const status: PacketStatus =
          m.outcome === 'delivered' ? 'delivered' : m.outcome === 'misdelivered' ? 'misdelivered' : 'moving';
        views.set(m.player, { ...prev, position: m.to, heading: m.heading, status });
      }
    }
    return [...views.values()];
  }, [game, execution]);

  /** 選択中の編集を仮適用した盤面（予告表示と線のプレビューに使う） */
  const tentative = useMemo(() => {
    if (!game || !active || !selection || game.phase !== 'edit') return null;
    const r = applyAction(game, actionFor(game, selection, active));
    return r.ok ? r.state : null;
  }, [game, active, selection, actionFor]);

  const previews = useMemo(() => {
    const map = new Map<PlayerId, Point[]>();
    if (!game || game.phase !== 'edit' || execution) return map;
    const base = tentative ?? game;
    for (const p of base.packets) {
      if (p.status === 'delivered') continue;
      const run = previewPath(base, p.player);
      map.set(p.player, [p.position, ...run.moves.map((m) => m.to)]);
    }
    return map;
  }, [game, tentative, execution]);

  const selectionIsRemoval = !!(game && selection && new EdgeIndex(game.edges).has(selection.a, selection.b));

  return {
    game,
    active,
    selection,
    selectionIsRemoval,
    execution,
    packets,
    previews,
    message,
    remainingMs,
    timerEnabled,
    start,
    quit,
    tapSlot,
    clearSelection: () => setSelection(null),
    confirm,
    pass,
  };
}
