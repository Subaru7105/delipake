import { addLimit, cutLimit, type EdgePair, type GameState, type PlayerId, type TurnEdits } from '@delipake/core';
import type { Slot } from '../geometry';
import { hasEdgeAt, pairOf, samePair } from './view';

/**
 * 手番の下書き（この手番につなぐ線・切る線）の変え方。画面の操作から呼ぶ純粋な関数。
 * 下書きが本当に有効か（盤面の外・重複など）は、送る前に applyAction で確かめる。
 */

export const EMPTY_EDITS: TurnEdits = { adds: [], removes: [] };

const samePairs = (x: readonly EdgePair[], y: readonly EdgePair[]): boolean =>
  x.length === y.length && x.every((p, i) => samePair(p, y[i]!));

export const sameEdits = (x: TurnEdits, y: TurnEdits): boolean => samePairs(x.adds, y.adds) && samePairs(x.removes, y.removes);

/** この手番で、つなぐか切るかを1つでも下書きしているか */
export const usedAny = (game: GameState): boolean => game.turnEdits.adds.length > 0 || game.turnEdits.removes.length > 0;

export type DraftChange = { readonly ok: true; readonly next: TurnEdits } | { readonly ok: false; readonly notice: string };

/** 本数の上限に達していたら、最後に選んだ1本と入れ替えて加える */
const pushLimited = (list: readonly EdgePair[], pair: EdgePair, limit: number): EdgePair[] => [
  ...(list.length >= limit ? list.slice(0, limit - 1) : list),
  pair,
];

/**
 * なぞった場所に線をつなぐ下書き。すでに線がある場所なら重ね塗り（切られても1回分残る）。
 * つなげる本数（1 + ためた数）に達していたら、最後につないだ1本と入れ替える。
 * もうつなぐ予定の場所・切る予定の場所は理由を返す。
 */
export function drawEdit(game: GameState, player: PlayerId, current: TurnEdits, slot: Slot): DraftChange {
  const pair = pairOf(slot);
  if (current.adds.some((p) => samePair(p, pair))) {
    return { ok: false, notice: hasEdgeAt(game, slot) ? 'その線はもう重ね塗りする予定です' : 'その線はもうつなぐ予定です' };
  }
  if (current.removes.some((p) => samePair(p, pair))) {
    return { ok: false, notice: 'その線は切る予定です。重ね塗りするなら、先に「切るのをやめる」を押してください' };
  }
  return { ok: true, next: { ...current, adds: pushLimited(current.adds, pair, addLimit(game, player)) } };
}

/**
 * 選んだ線の吹き出しを押したときの下書き。
 * 切る予定の線なら取りやめ、この手番でつなぐ（重ね塗りする）予定の線ならそれを取りやめ、それ以外は切る予定にする
 * （切れる本数 = 1 + ためた数 に達していたら、最後に選んだ1本と入れ替わる）。
 */
export function cutEdit(game: GameState, player: PlayerId, current: TurnEdits, slot: Slot): TurnEdits {
  const pair = pairOf(slot);
  if (current.removes.some((p) => samePair(p, pair))) {
    return { ...current, removes: current.removes.filter((p) => !samePair(p, pair)) };
  }
  if (current.adds.some((p) => samePair(p, pair))) {
    return { ...current, adds: current.adds.filter((p) => !samePair(p, pair)) };
  }
  return { ...current, removes: pushLimited(current.removes, pair, cutLimit(game, player)) };
}
