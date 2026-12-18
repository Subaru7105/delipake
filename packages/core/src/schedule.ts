import { turnOrderFor } from './game.js';
import type { GameState, PlayerId } from './types.js';

/** 手番の予定の1項目：誰かの手番か、ラウンドの終わり（全員が進む） */
export type ScheduleEntry =
  | { readonly kind: 'turn'; readonly round: number; readonly player: PlayerId }
  | {
      readonly kind: 'roundEnd';
      readonly round: number;
      /** 最終ラウンドの終わり（この後に試合が終わる） */
      readonly last: boolean;
    };

/**
 * 今の手番から先の手番の予定。今のラウンドの残りの手番に続けて、lookahead ラウンド先までの手番順を並べ、
 * 各ラウンドの最後に roundEnd を置く。最終ラウンドより先は含めない。
 * 先のラウンドは今の配送状況から予想した順（座席順をラウンドごとに1つずらし、配送完了者を除く）。
 * 実行フェーズ中は今のラウンドの手番は残っていないので、roundEnd から始まる。試合が終わっていれば空。
 */
export function upcomingTurns(state: GameState, lookahead: number): ScheduleEntry[] {
  if (state.phase === 'finished') return [];
  const delivered = new Set(state.deliveries.map((d) => d.player));
  const { maxRounds } = state.config;
  const lastRound = Math.min(maxRounds, state.round + Math.max(0, lookahead));
  const entries: ScheduleEntry[] = [];
  for (let round = state.round; round <= lastRound; round++) {
    const order =
      round === state.round
        ? state.phase === 'edit'
          ? state.turnOrder.slice(state.turnIndex)
          : []
        : turnOrderFor(state.players, delivered, round);
    for (const player of order) entries.push({ kind: 'turn', round, player });
    entries.push({ kind: 'roundEnd', round, last: round >= maxRounds });
  }
  return entries;
}
