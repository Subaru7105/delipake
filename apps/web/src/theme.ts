import type { PlayerId } from '@delipake/core';

export interface PlayerStyle {
  readonly id: PlayerId;
  readonly name: string;
  /** 梱包テープ・線・サーバーの色 */
  readonly color: string;
  /** 色に頼らない識別用の記号 */
  readonly symbol: string;
}

export const PLAYER_STYLES: readonly PlayerStyle[] = [
  { id: 'P1', name: 'P1', color: '#22d3ee', symbol: '●' },
  { id: 'P2', name: 'P2', color: '#f472b6', symbol: '▲' },
  { id: 'P3', name: 'P3', color: '#facc15', symbol: '■' },
  { id: 'P4', name: 'P4', color: '#4ade80', symbol: '★' },
];

const FALLBACK: PlayerStyle = { id: '?', name: '?', color: '#ffffff', symbol: '?' };

export function playerStyle(id: PlayerId | null): PlayerStyle {
  return PLAYER_STYLES.find((p) => p.id === id) ?? FALLBACK;
}

export const INITIAL_EDGE_COLOR = '#5d6b8f';
