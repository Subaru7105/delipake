import type { Dir, GameState, PlayerId, Point } from '@delipake/core';
import type { Slot } from '../geometry';
import type { PacketView } from './view';

export interface Handover {
  /** 次に手番になるプレイヤー */
  readonly player: PlayerId;
  /** 次の手番がこの端末の自分か */
  readonly isMe: boolean;
  readonly remainingMs: number;
  readonly totalMs: number;
  /** 待たずにすぐ始める。次の手番の人だけが押せる（できない場合は null）。 */
  readonly skip: (() => void) | null;
}

/** 進行方向の矢印。編集フェーズ中なら、自分の手番でなくても操作できる（配送を終えたら操作できない）。 */
export interface AimControl {
  readonly player: PlayerId;
  /** 今の進行方向（このラウンドに選んだ方向、なければ前回の向き） */
  readonly dir: Dir;
  readonly set: (dir: Dir) => void;
}

/** 一時停止。止めている間は手番の残り時間・交代の待機・ボットの操作・配送の再生がすべて止まる */
export interface PauseControl {
  readonly paused: boolean;
  readonly toggle: () => void;
}

/**
 * ゲーム画面が必要とする状態と操作。
 * CPU対戦とオンライン対戦の両方がこの形で画面に渡す。
 */
export interface GameController {
  readonly game: GameState;
  /** 表示名 */
  readonly names: ReadonlyMap<PlayerId, string>;
  /** この端末の自分 */
  readonly me: PlayerId | null;
  /** 切断中のプレイヤー（オンラインのみ。CPU対戦では常に空） */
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
  /** 線を選んで「切る」を押した：切る予定にする（下書き。もう一度で取りやめ） */
  readonly cut: (slot: Slot) => void;
  /** 下書きを元に戻す／やり直す。できないときは null */
  readonly undo: (() => void) | null;
  readonly redo: (() => void) | null;
  /** 手番終了（下書きを盤面に反映）。下書きがなければパス */
  readonly pass: () => void;
  /** 一時停止（CPU対戦のみ。オンラインでは null） */
  readonly pause: PauseControl | null;
  readonly quit: () => void;
  /** 再戦。できない場合（オンラインのホスト以外）は null。 */
  readonly restart: (() => void) | null;
}
