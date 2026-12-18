import { applyAction, decideBotMove, type EditAction, type GameState, type PlayerId } from '@delipake/core';

/** ボットの名前と性格（邪魔をする確率）。オンライン対戦の相手のように見せる */
export const BOTS: readonly { readonly name: string; readonly aggression: number }[] = [
  { name: 'ハコスケ', aggression: 0.55 },
  { name: 'ガムテ', aggression: 0.7 },
  { name: 'クラフト', aggression: 0.4 },
];

/** ボットの1手番の予定：各操作の前に待つ時間と操作 */
export interface BotPlan {
  readonly key: string;
  readonly steps: readonly (readonly [number, EditAction])[];
  next: number;
}

/** 状態に1手を適用する（無効な手は無視） */
export const applied = (action: EditAction) => (g: GameState | null) => {
  if (!g) return g;
  const r = applyAction(g, action);
  return r.ok ? r.state : g;
};

/**
 * ボットの1手番の予定を立てる：考える間を置いて矢印（秘密）→ つなぐ線を1本ずつ → 切る → 手番終了。
 * rng は待ち時間と判断のゆらぎに使う（テストでは固定の値を渡す）。
 */
export function botPlan(key: string, game: GameState, player: PlayerId, rng: () => number = Math.random): BotPlan {
  const between = (min: number, max: number) => min + rng() * (max - min);
  const seat = game.players.indexOf(player) - 1;
  const move = decideBotMove(game, player, { aggression: BOTS[seat]?.aggression ?? 0.5, rng });
  const steps: [number, EditAction][] = [];
  let wait = between(900, 1900); // 考える間
  if (move) {
    steps.push([wait, { type: 'aim', player, dir: move.aim }]);
    wait = 0;
    // つなぐ線は1本ずつ増やして見せる（ためた分があると複数本）
    for (let i = 1; i <= move.adds.length; i++) {
      steps.push([wait, { type: 'edit', player, adds: move.adds.slice(0, i), removes: [] }]);
      wait = between(500, 1100);
    }
    for (let i = 1; i <= move.removes.length; i++) {
      steps.push([wait, { type: 'edit', player, adds: move.adds, removes: move.removes.slice(0, i) }]);
      wait = between(600, 1200);
    }
  }
  steps.push([wait, { type: 'pass', player }]);
  return { key, steps, next: 0 };
}
