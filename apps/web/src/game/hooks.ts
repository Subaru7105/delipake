import { applyAction, type ActionError, type EditAction, type GameState, type PlayerId, type StepFrame } from '@delipake/core';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Slot } from '../geometry';
import { ACTION_ERROR_TEXT } from './messages';
import { actionForSlot, hasEdgeAt, previewsFor, sameSlot, tentativeState } from './view';

/**
 * 2段階の編集操作：1回目のタップで選択（仮適用した予告を表示）、同じ場所の再タップか確定で送信。
 * submit は確定した操作を実際に適用する（ローカル適用またはサーバー送信）。
 */
export function useSelection(
  game: GameState | null,
  active: PlayerId | null,
  canEdit: boolean,
  submit: (action: EditAction) => void,
) {
  const [selection, setSelection] = useState<Slot | null>(null);
  /** 選べなかった理由（この手番でもう使った枠など） */
  const [rejected, setRejected] = useState<ActionError | null>(null);

  // 手番が変わったら選択を解除する
  const turnKey = game ? `${game.round}-${game.turnIndex}-${game.phase}` : '';
  useEffect(() => {
    setSelection(null);
    setRejected(null);
  }, [turnKey]);

  const tapSlot = useCallback(
    (slot: Slot) => {
      if (!game || !active || !canEdit) return;
      if (sameSlot(selection, slot)) {
        submit(actionForSlot(game, slot, active));
        setSelection(null);
        return;
      }
      // その場所の操作（つなぐ／切る）が今の手番でまだできるかを先に確かめる
      const check = applyAction(game, actionForSlot(game, slot, active));
      if (!check.ok) {
        setRejected(check.error);
        setSelection(null);
        return;
      }
      setRejected(null);
      setSelection(slot);
    },
    [game, active, canEdit, selection, submit],
  );

  const confirm = useCallback(() => {
    if (!game || !active || !canEdit || !selection) return;
    submit(actionForSlot(game, selection, active));
    setSelection(null);
    setRejected(null);
  }, [game, active, canEdit, selection, submit]);

  const pass = useCallback(() => {
    if (!active || !canEdit) return;
    submit({ type: 'pass', player: active });
    setSelection(null);
  }, [active, canEdit, submit]);

  const tentative = useMemo(
    () => (game && canEdit ? tentativeState(game, selection, active) : null),
    [game, selection, active, canEdit],
  );

  return {
    selection: canEdit ? selection : null,
    notice: canEdit && rejected ? ACTION_ERROR_TEXT[rejected] : null,
    selectionIsRemoval: !!(game && selection && hasEdgeAt(game, selection)),
    tentative,
    tapSlot,
    confirm,
    pass,
    clearSelection: () => {
      setSelection(null);
      setRejected(null);
    },
  };
}

/** 編集フェーズ中の、指定プレイヤーの進路予告（選択中なら仮適用後の盤面で計算） */
export function usePreviews(
  game: GameState | null,
  tentative: GameState | null,
  executing: boolean,
  player: PlayerId | null,
) {
  return useMemo(() => {
    if (!game || game.phase !== 'edit' || executing || !player) return new Map();
    return previewsFor(tentative ?? game, player);
  }, [game, tentative, executing, player]);
}

/**
 * 実行フェーズのフレームを stepMs ごとに1つずつ再生する。
 * key が変わると startAt から再生し直す（途中参加・再接続では途中から）。
 */
export function usePlayback(
  key: string | null,
  frames: readonly StepFrame[],
  stepMs: number,
  startAt = 0,
): number {
  const [state, setState] = useState<{ key: string | null; played: number }>({ key, played: startAt });
  const played = state.key === key ? state.played : startAt;

  useEffect(() => {
    if (key === null || played >= frames.length) return;
    const id = setTimeout(() => setState({ key, played: played + 1 }), stepMs);
    return () => clearTimeout(id);
  }, [key, played, frames.length, stepMs]);

  return Math.min(played, frames.length);
}

/** 期限までの残り時間を 100ms ごとに更新する */
export function useCountdown(deadline: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadline === null) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, [deadline]);
  return deadline === null ? null : Math.max(0, deadline - now);
}
