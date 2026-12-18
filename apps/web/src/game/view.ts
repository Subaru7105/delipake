import {
  EdgeIndex,
  edgeKey,
  type EdgePair,
  previewPath,
  type Dir,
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

export function hasEdgeAt(game: GameState, slot: Slot): boolean {
  return new EdgeIndex(game.edges).has(slot.a, slot.b);
}

export const pairOf = (slot: Slot): EdgePair => [slot.a, slot.b];

/** 向きを問わず同じ場所の線か */
export const samePair = (x: EdgePair | null, y: EdgePair | null): boolean =>
  x === y || (!!x && !!y && edgeKey(x[0], x[1]) === edgeKey(y[0], y[1]));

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
