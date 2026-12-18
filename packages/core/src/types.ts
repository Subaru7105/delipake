/** 進行方向。y軸は下が正（N = y-1）。 */
export type Dir = 'N' | 'E' | 'S' | 'W';

export type PlayerId = string;

/** 盤面上の論理座標。描画座標とは独立。 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** 隣接2ノード間の通信経路。owner が null なら初期線。 */
export interface Edge {
  readonly a: Point;
  readonly b: Point;
  readonly owner: PlayerId | null;
}

export type ServerKind = 'source' | 'destination';

export interface Server {
  readonly node: Point;
  readonly kind: ServerKind;
  readonly player: PlayerId;
}

export type PacketStatus = 'moving' | 'misdelivered' | 'delivered';

export interface Packet {
  readonly player: PlayerId;
  readonly position: Point;
  readonly heading: Dir;
  readonly status: PacketStatus;
}

export interface GameConfig {
  /** 横方向のノード数 */
  readonly width: number;
  /** 縦方向のノード数 */
  readonly height: number;
  /** 1回の実行フェーズで進む最大歩数 */
  readonly stepsPerExecution: number;
  /** このラウンドの実行が終わった時点で試合終了 */
  readonly maxRounds: number;
}

export type Phase = 'edit' | 'execute' | 'finished';

export interface Delivery {
  readonly player: PlayerId;
  readonly round: number;
  /** 実行フェーズの何歩目で到達したか（1始まり） */
  readonly step: number;
}

export interface GameState {
  readonly config: GameConfig;
  /** 座席順。手番ローテーションの基準。 */
  readonly players: readonly PlayerId[];
  readonly edges: readonly Edge[];
  readonly servers: readonly Server[];
  readonly packets: readonly Packet[];
  /** 1始まり */
  readonly round: number;
  readonly phase: Phase;
  /** このラウンドの編集手番順（配送完了者は含まない） */
  readonly turnOrder: readonly PlayerId[];
  readonly turnIndex: number;
  /**
   * 今の手番ですでに行った編集。1手番に「つなぐ1本」と「切る1本」を1回ずつまで行える。
   * 両方使うかパス（手番終了）で次の人の番になり、空に戻る。
   */
  readonly turnEdits: TurnEdits;
  readonly deliveries: readonly Delivery[];
  /**
   * このラウンドに各プレイヤーが矢印で選んだ進行方向。
   * 他のプレイヤーには秘密（オンラインではサーバーが本人以外の分を隠して配信する）。
   * 選んでいないプレイヤーは前回の向き（packet.heading）のまま進む。実行後に空になる。
   */
  readonly plans: Readonly<Record<PlayerId, Dir>>;
  /** phase === 'finished' のときのみ設定。同順位は同じ配列に入る。 */
  readonly ranking: readonly (readonly PlayerId[])[] | null;
}

/** 手番中に使った編集枠。使った線の位置を持つ（同じ線を1手番に2回いじることはできない）。 */
export interface TurnEdits {
  readonly add: readonly [Point, Point] | null;
  readonly remove: readonly [Point, Point] | null;
}

export type EditAction =
  | { readonly type: 'add'; readonly player: PlayerId; readonly a: Point; readonly b: Point }
  | { readonly type: 'remove'; readonly player: PlayerId; readonly a: Point; readonly b: Point }
  /** 手番を終える。何も編集していなければパス、編集済みなら残りの枠を使わずに終える。 */
  | { readonly type: 'pass'; readonly player: PlayerId }
  /** 進行方向の矢印を選ぶ。手番を消費しない（何度でも選び直せる）。 */
  | { readonly type: 'aim'; readonly player: PlayerId; readonly dir: Dir };

export type ActionError =
  | 'not_edit_phase'
  | 'not_your_turn'
  | 'out_of_bounds'
  | 'not_adjacent'
  | 'edge_exists'
  | 'edge_not_found'
  | 'bad_direction'
  /** この手番ではもう線をつないだ */
  | 'add_used'
  /** この手番ではもう線を切った */
  | 'remove_used'
  /** この手番でつないだ（切った）線をすぐ切る（つなぎ直す）ことはできない */
  | 'same_edge_twice';

export type ActionResult =
  | { readonly ok: true; readonly state: GameState }
  | { readonly ok: false; readonly error: ActionError };

export type StepOutcome = 'moved' | 'stuck' | 'delivered' | 'misdelivered';

/** 1パケットの1歩分の移動。演出・予告表示に使う。 */
export interface PacketMove {
  readonly player: PlayerId;
  readonly from: Point;
  readonly to: Point;
  readonly heading: Dir;
  readonly outcome: StepOutcome;
}

/** 実行フェーズの1歩（全パケット同時）。 */
export interface StepFrame {
  /** 1始まり */
  readonly step: number;
  readonly moves: readonly PacketMove[];
}
