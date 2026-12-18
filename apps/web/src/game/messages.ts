import type { ActionError } from '@delipake/core';

/** 編集操作が拒否されたときの説明 */
export const ACTION_ERROR_TEXT: Record<ActionError, string> = {
  not_edit_phase: '今は編集できません',
  not_your_turn: 'あなたの手番ではありません',
  out_of_bounds: '盤面の外です',
  not_adjacent: '隣り合うノードだけつなげます',
  edge_not_found: '線がありません',
  no_packet: '配送を終えたので、進む方向は選べません',
  bad_direction: 'その方向は選べません',
  same_edge_twice: '同じ場所は2回選べません',
  too_many_adds: 'これ以上つなげません（パスするとためられます）',
  too_many_removes: 'これ以上切れません（パスするとためられます）',
};
