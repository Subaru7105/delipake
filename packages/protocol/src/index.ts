/**
 * DELIPAKE オンライン対戦の通信プロトコル（WebSocket, JSON）。
 * クライアントとサーバーで共有する型と上限値。
 */
import type { GameState, PlayerId, Point, StepFrame } from '@delipake/core';

export const MAX_PLAYERS = 4;
export const MIN_PLAYERS = 2;
export const MAX_NAME_LENGTH = 12;

// ---------- クライアント → サーバー ----------

/** 編集操作。プレイヤーIDは送らない（サーバーが接続から決める）。 */
export type ClientEditAction =
  | { readonly type: 'add'; readonly a: Point; readonly b: Point }
  | { readonly type: 'remove'; readonly a: Point; readonly b: Point }
  | { readonly type: 'pass' };

export type ClientMessage =
  | { readonly t: 'create'; readonly name: string }
  | { readonly t: 'join'; readonly code: string; readonly name: string }
  /** 切断後の復帰。welcome で受け取った token を使う。 */
  | { readonly t: 'resume'; readonly code: string; readonly token: string }
  /** ホストのみ。待機中に試合開始、終了後に再戦。 */
  | { readonly t: 'start' }
  | { readonly t: 'action'; readonly action: ClientEditAction }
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
  /** null なら待機中 */
  readonly game: GameState | null;
  /** 実行フェーズの演出中のみ。この間 game は実行前の状態のまま。 */
  readonly execution: ExecutionView | null;
  /** 現在の手番の残り時間（送信時点）。手番中でなければ null。 */
  readonly turnRemainingMs: number | null;
  readonly turnMs: number;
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
