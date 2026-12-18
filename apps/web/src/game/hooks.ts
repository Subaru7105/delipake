import {
  addLimit,
  applyAction,
  withTurnEdits,
  type EditAction,
  type GameState,
  type PlayerId,
  type StepFrame,
  type TurnEdits,
} from '@delipake/core';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Slot } from '../geometry';
import { ACTION_ERROR_TEXT } from './messages';
import { hasEdgeAt, pairOf, previewsFor, samePair } from './view';

const EMPTY: TurnEdits = { adds: [], remove: null };
const sameEdits = (x: TurnEdits, y: TurnEdits) =>
  x.adds.length === y.adds.length && x.adds.every((p, i) => samePair(p, y.adds[i]!)) && samePair(x.remove, y.remove);

/**
 * 手番中の編集の下書き（つなぐのは 1 + パスでためた数、切るのは1本）と、元に戻す／やり直しの履歴。
 * 下書きはゲーム状態（turnEdits）にあり、変えるたびに submit で丸ごと送る。手番終了で盤面に反映される。
 * 履歴はこの端末だけが持ち、手番が変わると消える。
 */
export function useTurnDraft(
  game: GameState | null,
  active: PlayerId | null,
  canEdit: boolean,
  submit: (action: EditAction) => void,
) {
  const [history, setHistory] = useState<{ past: TurnEdits[]; future: TurnEdits[] }>({ past: [], future: [] });
  /** 操作できなかった理由 */
  const [notice, setNotice] = useState<string | null>(null);

  const turnKey = game ? `${game.round}-${game.turnIndex}-${game.phase}` : '';
  useEffect(() => {
    setHistory({ past: [], future: [] });
    setNotice(null);
  }, [turnKey]);

  const current = game?.phase === 'edit' ? game.turnEdits : EMPTY;

  const send = useCallback(
    (next: TurnEdits): boolean => {
      if (!game || !active || !canEdit) return false;
      const action: EditAction = { type: 'edit', player: active, adds: next.adds, remove: next.remove };
      const check = applyAction(game, action);
      if (!check.ok) {
        setNotice(ACTION_ERROR_TEXT[check.error]);
        return false;
      }
      setNotice(null);
      submit(action);
      return true;
    },
    [game, active, canEdit, submit],
  );

  /** 新しい下書きにする（やり直しの履歴は消える） */
  const change = useCallback(
    (next: TurnEdits) => {
      if (sameEdits(next, current)) return;
      if (send(next)) setHistory((h) => ({ past: [...h.past, current], future: [] }));
    },
    [current, send],
  );

  /**
   * なぞった場所に線をつなぐ。つなげる本数（1 + ためた数）に達していたら、最後につないだ1本と入れ替える。
   */
  const draw = useCallback(
    (slot: Slot) => {
      if (!game || !active) return;
      if (hasEdgeAt(game, slot)) {
        setNotice('すでに線があります。線を切るときは、その線をタップして「切る」を押してください');
        return;
      }
      const pair = pairOf(slot);
      if (current.adds.some((p) => samePair(p, pair))) {
        setNotice('その線はもうつなぐ予定です');
        return;
      }
      const limit = addLimit(game, active);
      const kept = current.adds.length >= limit ? current.adds.slice(0, limit - 1) : current.adds;
      change({ ...current, adds: [...kept, pair] });
    },
    [game, active, current, change],
  );

  /**
   * 選んだ線を切る予定にする（切るのは1本まで。2本目は前の1本と入れ替え）。
   * 切る予定の線では取りやめ、この手番でつないだ線ではつなぐのを取りやめる（吹き出しの文言もそれに合わせる）。
   */
  const cut = useCallback(
    (slot: Slot) => {
      const pair = pairOf(slot);
      if (samePair(current.remove, pair)) change({ ...current, remove: null });
      else if (current.adds.some((p) => samePair(p, pair))) {
        change({ ...current, adds: current.adds.filter((p) => !samePair(p, pair)) });
      } else change({ ...current, remove: pair });
    },
    [current, change],
  );

  const undo = useCallback(() => {
    const prev = history.past.at(-1);
    if (!prev || !send(prev)) return;
    setHistory((h) => ({ past: h.past.slice(0, -1), future: [current, ...h.future] }));
  }, [history, current, send]);

  const redo = useCallback(() => {
    const next = history.future[0];
    if (!next || !send(next)) return;
    setHistory((h) => ({ past: [...h.past, current], future: h.future.slice(1) }));
  }, [history, current, send]);

  const pass = useCallback(() => {
    if (!active || !canEdit) return;
    submit({ type: 'pass', player: active });
  }, [active, canEdit, submit]);

  const tentative = useMemo(() => (game?.phase === 'edit' ? withTurnEdits(game) : null), [game]);

  return {
    draw,
    cut,
    pass,
    undo: canEdit && history.past.length > 0 ? undo : null,
    redo: canEdit && history.future.length > 0 ? redo : null,
    tentative,
    notice: canEdit ? notice : null,
  };
}

/** 編集フェーズ中の、指定プレイヤーの進路予告（下書きを反映した盤面で計算） */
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
 * paused の間は止まり、再開するとその1歩を待ち直してから進む。
 */
export function usePlayback(
  key: string | null,
  frames: readonly StepFrame[],
  stepMs: number,
  startAt = 0,
  paused = false,
): number {
  const [state, setState] = useState<{ key: string | null; played: number }>({ key, played: startAt });
  const played = state.key === key ? state.played : startAt;

  useEffect(() => {
    if (key === null || paused || played >= frames.length) return;
    const id = setTimeout(() => setState({ key, played: played + 1 }), stepMs);
    return () => clearTimeout(id);
  }, [key, played, frames.length, stepMs, paused]);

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
