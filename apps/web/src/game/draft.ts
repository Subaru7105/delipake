import { addLimit, type GameState, type PlayerId, type TurnEdits } from '@delipake/core';
import type { Slot } from '../geometry';
import { hasEdgeAt, pairOf, samePair } from './view';

/**
 * 手番の下書き（この手番につなぐ線・切る線）の変え方。画面の操作から呼ぶ純粋な関数。
 * 下書きが本当に有効か（盤面の外・重複など）は、送る前に applyAction で確かめる。
 */

export const EMPTY_EDITS: TurnEdits = { adds: [], remove: null };

export const sameEdits = (x: TurnEdits, y: TurnEdits): boolean =>
  x.adds.length === y.adds.length && x.adds.every((p, i) => samePair(p, y.adds[i]!)) && samePair(x.remove, y.remove);

/** この手番で、つなぐか切るかを1つでも下書きしているか */
export const usedAny = (game: GameState): boolean => game.turnEdits.adds.length > 0 || game.turnEdits.remove !== null;

export type DraftChange = { readonly ok: true; readonly next: TurnEdits } | { readonly ok: false; readonly notice: string };

/**
 * なぞった場所に線をつなぐ下書き。つなげる本数（1 + ためた数）に達していたら、最後につないだ1本と入れ替える。
 * すでに線がある場所や、もうつなぐ予定の場所は理由を返す。
 */
export function drawEdit(game: GameState, player: PlayerId, current: TurnEdits, slot: Slot): DraftChange {
  if (hasEdgeAt(game, slot)) {
    return { ok: false, notice: 'すでに線があります。線を切るときは、その線をタップして「切る」を押してください' };
  }
  const pair = pairOf(slot);
  if (current.adds.some((p) => samePair(p, pair))) return { ok: false, notice: 'その線はもうつなぐ予定です' };
  const limit = addLimit(game, player);
  const kept = current.adds.length >= limit ? current.adds.slice(0, limit - 1) : current.adds;
  return { ok: true, next: { ...current, adds: [...kept, pair] } };
}

/**
 * 選んだ線の吹き出しを押したときの下書き。
 * 切る予定の線なら取りやめ、この手番でつなぐ予定の線ならつなぐのを取りやめ、それ以外は切る予定にする
 * （切るのは1本までなので、前に選んだ1本とは入れ替わる）。
 */
export function cutEdit(current: TurnEdits, slot: Slot): TurnEdits {
  const pair = pairOf(slot);
  if (samePair(current.remove, pair)) return { ...current, remove: null };
  if (current.adds.some((p) => samePair(p, pair))) {
    return { ...current, adds: current.adds.filter((p) => !samePair(p, pair)) };
  }
  return { ...current, remove: pair };
}
