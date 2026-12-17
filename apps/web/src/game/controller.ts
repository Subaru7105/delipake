import type { GameState, PlayerId, Point } from '@delipake/core';
import type { Slot } from '../geometry';
import type { PacketView } from './view';

/**
 * ゲーム画面が必要とする状態と操作。
 * ホットシート（1台）とオンライン対戦の両方がこの形で画面に渡す。
 */
export interface GameController {
  readonly game: GameState;
  /** 表示名 */
  readonly names: ReadonlyMap<PlayerId, string>;
  /** オンライン時の自分。ホットシートでは null。 */
  readonly me: PlayerId | null;
  /** 切断中のプレイヤー（オンラインのみ） */
  readonly disconnected: ReadonlySet<PlayerId>;
  readonly active: PlayerId | null;
  /** この端末から今操作できるか */
  readonly canEdit: boolean;

  readonly selection: Slot | null;
  readonly selectionIsRemoval: boolean;
  readonly packets: readonly PacketView[];
  readonly previews: ReadonlyMap<PlayerId, Point[]>;
  readonly execution: { readonly played: number; readonly total: number } | null;
  readonly remainingMs: number | null;
  readonly turnMs: number;
  readonly message: string | null;

  readonly tapSlot: (slot: Slot) => void;
  readonly confirm: () => void;
  readonly clearSelection: () => void;
  readonly pass: () => void;
  readonly quit: () => void;
  /** 再戦。できない場合（オンラインのホスト以外）は null。 */
  readonly restart: (() => void) | null;
}
