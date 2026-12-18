import { createGame, type PlayerSetup } from './game.js';
import type { GameConfig, GameState, PlayerId, Point } from './types.js';

/** 標準の盤面の大きさ：横長で、左から右へ進む */
export const STANDARD_WIDTH = 9;
export const STANDARD_HEIGHT = 5;

/**
 * 9×5 盤面の標準配置（仮）。
 * - 送信元：左端（中央の行を除く4行）。右を向いて出発する。
 * - 宛先：右端。上の人は下寄りへ、下の人は上寄りへ（行を入れ替えて道筋を交差させる）。
 *   全員、左右 8 + 上下 3 のマンハッタン距離 11 で等しい。
 * - 初期線：中央の行を横切る1本と、中央の列を縦に貫く1本（十字）。
 * 配置は上下対称。座席は配列の順に割り当てるので、2人なら上端と下端、3人以降は内側の行に入る。
 */
const SEATS: readonly Omit<PlayerSetup, 'id'>[] = [
  { source: { x: 0, y: 0 }, heading: 'E', destination: { x: 8, y: 3 } },
  { source: { x: 0, y: 4 }, heading: 'E', destination: { x: 8, y: 1 } },
  { source: { x: 0, y: 1 }, heading: 'E', destination: { x: 8, y: 4 } },
  { source: { x: 0, y: 3 }, heading: 'E', destination: { x: 8, y: 0 } },
];

function centerCross(): [Point, Point][] {
  const edges: [Point, Point][] = [];
  const midY = Math.floor(STANDARD_HEIGHT / 2);
  const midX = Math.floor(STANDARD_WIDTH / 2);
  for (let x = 0; x + 1 < STANDARD_WIDTH; x++) edges.push([{ x, y: midY }, { x: x + 1, y: midY }]);
  for (let y = 0; y + 1 < STANDARD_HEIGHT; y++) edges.push([{ x: midX, y }, { x: midX, y: y + 1 }]);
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
    config: { ...config, width: STANDARD_WIDTH, height: STANDARD_HEIGHT },
    players: playerIds.map((id, i) => ({ id, ...SEATS[i]! })),
    initialEdges: centerCross(),
  });
}
