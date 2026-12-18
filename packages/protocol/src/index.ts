/**
 * DELIPAKE オンライン対戦の通信プロトコル（WebSocket, JSON）。
 * クライアントとサーバーで共有する型と上限値。
 */
import type { EdgePair, PlayerId, Point, RaceCourseId, RaceFrame, RaceState } from '@delipake/core';

export const MAX_PLAYERS = 4;
export const MIN_PLAYERS = 2;
export const MAX_NAME_LENGTH = 12;

/**
 * フェーズの時間（ミリ秒）。CPU対戦（web）とオンライン対戦（server）で同じ値を使う。
 * オンライン対戦では、サーバーがこの値で進め、残り時間を状態と一緒に配信する。
 */
export const TIMING = {
  /** ルート構築フェーズの制限時間 */
  buildMs: 40_000,
  /** ルート決定フェーズの制限時間 */
  routeMs: 20_000,
  /** 実行フェーズの1歩の演出時間 */
  stepMs: 280,
  /**
   * 試合開始の演出（コースをゴールまで流して見せる）の時間。最初の構築はこの分だけ長くし、
   * 演出が終わってから残り時間が減り始める（表示は制限時間で頭打ち）。
   */
  introMs: 3_000,
} as const;

// ---------- クライアント → サーバー ----------

/** 一斉レースの操作。プレイヤーIDは送らない（サーバーが接続から決める）。 */
export type ClientRaceAction =
  /** 構築の下書き（つなぐ・回収・トラップ）を丸ごと置き換える */
  | {
      readonly type: 'build';
      readonly adds: readonly EdgePair[];
      readonly removes: readonly EdgePair[];
      /** 省略ならそのまま、null なら回収、点ならそこへ仕掛ける */
      readonly trap?: Point | null;
    }
  /** 道（現在地から始まる点列）を丸ごと置き換える */
  | { readonly type: 'route'; readonly route: readonly Point[] }
  /** 今のフェーズを終える（構築なら「準備OK」、ルートなら「決定」）。全員がそろうか時間切れで次へ */
  | { readonly type: 'done' };

export type ClientMessage =
  | { readonly t: 'create'; readonly name: string }
  | { readonly t: 'join'; readonly code: string; readonly name: string }
  /** 切断後の復帰。welcome で受け取った token を使う。 */
  | { readonly t: 'resume'; readonly code: string; readonly token: string }
  /** ホストのみ。待機中に試合開始、終了後に再戦。 */
  | { readonly t: 'start' }
  /** ホストのみ。待機中・終了後に、次の試合のコースを選ぶ。 */
  | { readonly t: 'course'; readonly course: RaceCourseId }
  | { readonly t: 'action'; readonly action: ClientRaceAction }
  | { readonly t: 'leave' };

// ---------- サーバー → クライアント ----------

export interface MemberView {
  readonly playerId: PlayerId;
  readonly name: string;
  readonly connected: boolean;
}

export interface ExecutionView {
  /** 実行前の盤面（全員の道 routes を含む） */
  readonly base: RaceState;
  readonly frames: readonly RaceFrame[];
  /** 実行開始からの経過時間（送信時点）。途中参加・再接続でも再生位置を合わせられる。 */
  readonly elapsedMs: number;
}

export interface RoomView {
  readonly code: string;
  readonly hostId: PlayerId;
  /** 座席順 */
  readonly members: readonly MemberView[];
  /** 次の試合（試合中は今の試合）のコース */
  readonly course: RaceCourseId;
  /**
   * null なら待機中。受け取るプレイヤーに見えるものだけが入る：
   * 構築の下書き（builds）と道（routes）は本人の分だけ、トラップは本人のものと踏まれて見つかったものだけ。
   */
  readonly game: RaceState | null;
  /** 実行フェーズの演出中のみ。この間 game は実行前の状態のまま。 */
  readonly execution: ExecutionView | null;
  /** 今のフェーズ（構築・ルート決定）の残り時間（送信時点）。それ以外は null */
  readonly phaseRemainingMs: number | null;
  /** 今のフェーズの制限時間 */
  readonly phaseMs: number;
  /** 今のフェーズを終えた（準備OK・決定を押した）人 */
  readonly done: readonly PlayerId[];
  /** ルート決定中：持ち主の回収で、受け取るプレイヤーの見込みから消えた線 */
  readonly lost: readonly EdgePair[];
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
