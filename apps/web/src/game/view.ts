import {
  applyAction,
  EdgeIndex,
  previewPath,
  type Dir,
  type EditAction,
  type GameState,
  type PacketStatus,
  type PlayerId,
  type Point,
  type StepFrame,
} from '@delipake/core';
import type { Slot } from '../geometry';

export interface PacketView {
  readonly player: PlayerId;
  readonly position: Point;
  readonly heading: Dir;
  readonly status: PacketStatus;
}

export const sameSlot = (a: Slot | null, b: Slot | null): boolean =>
  !!a && !!b && a.a.x === b.a.x && a.a.y === b.a.y && a.b.x === b.b.x && a.b.y === b.b.y;

export function hasEdgeAt(game: GameState, slot: Slot): boolean {
  return new EdgeIndex(game.edges).has(slot.a, slot.b);
}

/** その場所をタップしたときの操作：線があれば切断、なければ追加 */
export function actionForSlot(game: GameState, slot: Slot, player: PlayerId): EditAction {
  return hasEdgeAt(game, slot)
    ? { type: 'remove', player, a: slot.a, b: slot.b }
    : { type: 'add', player, a: slot.a, b: slot.b };
}

/** 選択中の操作を仮適用した盤面。適用できなければ null。 */
export function tentativeState(game: GameState, slot: Slot | null, player: PlayerId | null): GameState | null {
  if (!slot || !player || game.phase !== 'edit') return null;
  const r = applyAction(game, actionForSlot(game, slot, player));
  return r.ok ? r.state : null;
}

/**
 * 次の実行で通る点列（現在地を含む）。
 * 矢印（進む方向）は本人にしか見えないため、予告も本人の分だけを出す。
 */
export function previewsFor(state: GameState, player: PlayerId): Map<PlayerId, Point[]> {
  const map = new Map<PlayerId, Point[]>();
  for (const p of state.packets) {
    if (p.player !== player || p.status === 'delivered') continue;
    const run = previewPath(state, p.player);
    map.set(p.player, [p.position, ...run.moves.map((m) => m.to)]);
  }
  return map;
}

/** 実行フェーズの再生途中のパケット表示 */
export function packetsDuringExecution(base: GameState, frames: readonly StepFrame[], played: number): PacketView[] {
  const views = new Map<PlayerId, PacketView>(base.packets.map((p) => [p.player, p]));
  for (const frame of frames.slice(0, played)) {
    for (const m of frame.moves) {
      const prev = views.get(m.player);
      if (!prev) continue;
      const status: PacketStatus =
        m.outcome === 'delivered' ? 'delivered' : m.outcome === 'misdelivered' ? 'misdelivered' : 'moving';
      views.set(m.player, { ...prev, position: m.to, heading: m.heading, status });
    }
  }
  return [...views.values()];
}
