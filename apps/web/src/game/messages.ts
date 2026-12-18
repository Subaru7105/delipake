import type { ActionError } from '@delipake/core';

/** 編集操作が拒否されたときの説明 */
export const ACTION_ERROR_TEXT: Record<ActionError, string> = {
  not_edit_phase: '今は編集できません',
  not_your_turn: 'あなたの手番ではありません',
  out_of_bounds: '盤面の外です',
  not_adjacent: '隣り合うノードだけつなげます',
  edge_exists: 'すでに線があります',
  edge_not_found: '線がありません',
  bad_direction: 'その方向は選べません',
  add_used: 'この手番ではもう線をつなぎました（あとは切るだけ）',
  remove_used: 'この手番ではもう線を切りました（あとはつなぐだけ）',
  same_edge_twice: 'この手番でいじった線は、もう一度いじれません',
};
