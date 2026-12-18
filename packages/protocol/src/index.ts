/**
 * DELIPAKE オンライン対戦の通信プロトコル（WebSocket, JSON）。
 * クライアントとサーバーで共有する型と上限値。
 */
import type { Dir, EdgePair, GameState, PlayerId, StepFrame } from '@delipake/core';

export const MAX_PLAYERS = 4;
export const MIN_PLAYERS = 2;
export const MAX_NAME_LENGTH = 12;

/**
 * 手番まわりの時間（ミリ秒）。CPU対戦（web）とオンライン対戦（server）で同じ値を使う。
 * オンライン対戦では、サーバーがこの値で進め、残り時間を状態と一緒に配信する。
 */
export const TIMING = {
  /** 1手番の制限時間。時間切れはパス */
  turnMs: 25_000,
  /** 自分の番の前の待機（心の準備用）。この後に手番の時間が始まる */
  handoverMs: 5_000,
  /** 実行フェーズの1歩の演出時間 */
  stepMs: 450,
} as const;

// ---------- クライアント → サーバー ----------

/** 編集操作。プレイヤーIDは送らない（サーバーが接続から決める）。 */
export type ClientEditAction =
  /** 今の手番の下書き（つなぐ線・切る線。それぞれ 1 + ためた数 まで）を丸ごと置き換える。手番は進まない。 */
  | { readonly type: 'edit'; readonly adds: readonly EdgePair[]; readonly removes: readonly EdgePair[] }
  /** 手番終了（下書きを盤面に反映）。下書きがなければパス。 */
  | { readonly type: 'pass' }
  /** 進行方向の矢印。編集フェーズ中なら、自分の手番でなくてもいつでも選べる（配送を終えた人は除く）。 */
  | { readonly type: 'aim'; readonly dir: Dir };

export type ClientMessage =
  | { readonly t: 'create'; readonly name: string }
  | { readonly t: 'join'; readonly code: string; readonly name: string }
  /** 切断後の復帰。welcome で受け取った token を使う。 */
  | { readonly t: 'resume'; readonly code: string; readonly token: string }
  /** ホストのみ。待機中に試合開始、終了後に再戦。 */
  | { readonly t: 'start' }
  | { readonly t: 'action'; readonly action: ClientEditAction }
  /** 交代の待機中に、次の手番のプレイヤーが「すぐ始める」 */
  | { readonly t: 'ready' }
  | { readonly t: 'leave' };

// ---------- サーバー → クライアント ----------

export interface MemberView {
  readonly playerId: PlayerId;
  readonly name: string;
  readonly connected: boolean;
}

export interface ExecutionView {
  /** 実行前の盤面 */
  readonly base: GameState;
  readonly frames: readonly StepFrame[];
  /** 実行開始からの経過時間（送信時点）。途中参加・再接続でも再生位置を合わせられる。 */
  readonly elapsedMs: number;
}

export interface RoomView {
  readonly code: string;
  readonly hostId: PlayerId;
  /** 座席順 */
  readonly members: readonly MemberView[];
  /**
   * null なら待機中。
   * 編集フェーズ中の game.plans（矢印）は、受け取るプレイヤー本人の分だけが入る。
   */
  readonly game: GameState | null;
  /** 実行フェーズの演出中のみ。この間 game は実行前の状態のまま。 */
  readonly execution: ExecutionView | null;
  /** 現在の手番の残り時間（送信時点）。手番中でなければ null。交代の待機中も null。 */
  readonly turnRemainingMs: number | null;
  readonly turnMs: number;
  /** 交代の待機の残り時間（送信時点）。待機中でなければ null。この間は誰も編集できない。 */
  readonly handoverRemainingMs: number | null;
  readonly handoverMs: number;
  readonly stepMs: number;
}

export type ErrorCode =
  | 'bad_message'
  | 'room_not_found'
  | 'room_full'
  | 'game_in_progress'
  | 'invalid_name'
  | 'session_expired'
  | 'not_in_room'
  | 'not_host'
  | 'not_enough_players'
  | 'cannot_start'
  | 'action_rejected';

export type ServerMessage =
  | { readonly t: 'welcome'; readonly code: string; readonly token: string; readonly playerId: PlayerId }
  | { readonly t: 'room'; readonly room: RoomView }
  | { readonly t: 'left' }
  | { readonly t: 'error'; readonly code: ErrorCode; readonly detail?: string };
