import { createGame, type PlayerSetup } from './game.js';
import type { GameConfig, GameState, PlayerId, Point } from './types.js';

/**
 * 7×7 盤面の標準配置（仮）。
 * - 送信元：各辺の中点。盤面の内側を向いて出発する。
 * - 宛先：送信元から見て反対側の角。全員マンハッタン距離 9 で等しい。
 * - 初期線：中央の十字。
 * 配置は90°回転対称で、直進優先ルール（右折優先）の下でも全員の条件がそろう。
 */
const SEATS: readonly Omit<PlayerSetup, 'id'>[] = [
  { source: { x: 0, y: 3 }, heading: 'E', destination: { x: 6, y: 0 } },
  { source: { x: 3, y: 0 }, heading: 'S', destination: { x: 6, y: 6 } },
  { source: { x: 6, y: 3 }, heading: 'W', destination: { x: 0, y: 6 } },
  { source: { x: 3, y: 6 }, heading: 'N', destination: { x: 0, y: 0 } },
];

function centerCross(): [Point, Point][] {
  const edges: [Point, Point][] = [];
  for (let i = 0; i < 6; i++) {
    edges.push([{ x: i, y: 3 }, { x: i + 1, y: 3 }]);
    edges.push([{ x: 3, y: i }, { x: 3, y: i + 1 }]);
  }
  return edges;
}

/** 2〜4人用の標準ゲームを作る。座席は配列の順に割り当てる。 */
export function createStandardGame(
  playerIds: readonly PlayerId[],
  config?: Partial<Omit<GameConfig, 'width' | 'height'>>,
): GameState {
  if (playerIds.length < 2 || playerIds.length > SEATS.length) {
    throw new Error(`standard game supports 2-${SEATS.length} players`);
  }
  return createGame({
    config: { ...config, width: 7, height: 7 },
    players: playerIds.map((id, i) => ({ id, ...SEATS[i]! })),
    initialEdges: centerCross(),
  });
}
