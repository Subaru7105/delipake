import { DIRS, EdgeIndex, edgesWithTurnEdits, inBounds, step, type Dir, type GameState, type PlayerId } from '@delipake/core';
import type { DirAvailability } from '../components/AimStick';

/** スティックに出す、パケットの今いる場所から見た各方向の状態 */
export function availability(game: GameState, player: PlayerId | null): Record<Dir, DirAvailability> | null {
  const packet = player ? game.packets.find((p) => p.player === player) : undefined;
  if (!packet) return null;
  // この手番の下書き（つなぐ・切る）を反映した盤面で見る
  const edges = new EdgeIndex(edgesWithTurnEdits(game));
  const result = {} as Record<Dir, DirAvailability>;
  for (const d of DIRS) {
    const next = step(packet.position, d);
    result[d] = { inBounds: inBounds(game.config, next), open: edges.has(packet.position, next) };
  }
  return result;
}
