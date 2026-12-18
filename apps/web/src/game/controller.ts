import type { Dir, GameState, PlayerId, Point } from '@delipake/core';
import type { Slot } from '../geometry';
import type { PacketView } from './view';

export interface Handover {
  /** 次に手番になるプレイヤー */
  readonly player: PlayerId;
  /** 次の手番がこの端末の自分か（オンラインのみ true になりうる） */
  readonly isMe: boolean;
  readonly remainingMs: number;
  readonly totalMs: number;
  /** 待たずにすぐ始める。次の手番の人だけが押せる（できない場合は null）。 */
  readonly skip: (() => void) | null;
}

/** 進行方向の矢印。手番中と、その直前の交代の待機中だけ操作できる。 */
export interface AimControl {
  readonly player: PlayerId;
  /** 今の進行方向（このラウンドに選んだ方向、なければ前回の向き） */
  readonly dir: Dir;
  readonly set: (dir: Dir) => void;
}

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

  readonly packets: readonly PacketView[];
  readonly previews: ReadonlyMap<PlayerId, Point[]>;
  readonly execution: { readonly played: number; readonly total: number } | null;
  readonly remainingMs: number | null;
  readonly turnMs: number;
  readonly message: string | null;
  /** 交代の待機中。手番タイマーはこの後に始まる。 */
  readonly handover: Handover | null;
  /** この端末から矢印を操作できるとき */
  readonly aim: AimControl | null;

  /** 点から隣の点へなぞった：そこに線をつなぐ（下書き） */
  readonly draw: (slot: Slot) => void;
  /** 線を長押しした：切る予定にする（下書き。もう一度で取りやめ） */
  readonly press: (slot: Slot) => void;
  /** 下書きを元に戻す／やり直す。できないときは null */
  readonly undo: (() => void) | null;
  readonly redo: (() => void) | null;
  /** 手番終了（下書きを盤面に反映）。下書きがなければパス */
  readonly pass: () => void;
  readonly quit: () => void;
  /** 再戦。できない場合（オンラインのホスト以外）は null。 */
  readonly restart: (() => void) | null;
}
