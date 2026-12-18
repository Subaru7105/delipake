/** 進行方向。y軸は下が正（N = y-1）。 */
export type Dir = 'N' | 'E' | 'S' | 'W';

export type PlayerId = string;

/** 盤面上の論理座標。描画座標とは独立。 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * 隣接2ノード間の通信経路。owner が null なら初期線。
 * すでにある線の上につなぐと重ね塗りになり、重なり（layers）が1つ増えて、線はつないだ人のものになる。
 * 切ると重なりが1つ減り（古いほうから消える）、0 になると線がなくなる。
 */
export interface Edge {
  readonly a: Point;
  readonly b: Point;
  /** いちばん新しく塗った人（重ね塗りされていなければ、つないだ人） */
  readonly owner: PlayerId | null;
  /** 重なりの数。省略時は 1 */
  readonly layers?: number;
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
  /** パスでためられる「つなぐ」の追加回数の上限（1手番につなげるのは最大 1 + この値） */
  readonly maxSavedAdds: number;
  /** パスでためられる「切る」の追加回数の上限（1手番に切れるのは最大 1 + この値） */
  readonly maxSavedCuts: number;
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
   * 今の手番の編集の下書き（つなぐのも切るのも、それぞれ 1 + ためた数 まで）。手番が終わったとき（手番終了・パス・時間切れ）に
   * 盤面へ反映され、空に戻る。下書きは何度でも書き換えられる（元に戻す／やり直しも下書きの書き換え）。
   */
  readonly turnEdits: TurnEdits;
  readonly deliveries: readonly Delivery[];
  /**
   * パスでためた「つなぐ」の追加回数（全員に公開）。
   * つなぐも切るもしないで手番を終えると +1（上限 config.maxSavedAdds）。
   * 線を1本でもつなぐと（一部しか使わなくても）0 に戻る。切るだけの手番では変わらない。
   */
  readonly savedAdds: Readonly<Record<PlayerId, number>>;
  /**
   * パスでためた「切る」の追加回数（全員に公開）。
   * つなぐも切るもしないで手番を終えると +1（上限 config.maxSavedCuts）。
   * 線を1本でも切ると 0 に戻る。つなぐだけの手番では変わらない。
   */
  readonly savedCuts: Readonly<Record<PlayerId, number>>;
  /**
   * このラウンドに各プレイヤーが矢印で選んだ進行方向。自分の手番でなくても、編集フェーズ中ならいつでも選べる。
   * 他のプレイヤーには秘密（オンラインではサーバーが本人以外の分を隠して配信する）。
   * 選んでいないプレイヤーは前回の向き（packet.heading）のまま進む。実行後に空になる。
   */
  readonly plans: Readonly<Record<PlayerId, Dir>>;
  /** phase === 'finished' のときのみ設定。同順位は同じ配列に入る。 */
  readonly ranking: readonly (readonly PlayerId[])[] | null;
}

/** 隣り合う2点を結ぶ線の位置 */
export type EdgePair = readonly [Point, Point];

/** 手番中の編集の下書き。adds も removes も空なら何もしていない。 */
export interface TurnEdits {
  /** つなぐ線（通常1本まで。パスでためた分だけ増える）。すでに線がある場所なら重ね塗り */
  readonly adds: readonly EdgePair[];
  /** 切る線（通常1本まで。パスでためた分だけ増える）。重ね塗りされた線は重なりが1つ減る */
  readonly removes: readonly EdgePair[];
}

export type EditAction =
  /** 今の手番の下書きを丸ごと置き換える。手番は進まない。 */
  | {
      readonly type: 'edit';
      readonly player: PlayerId;
      readonly adds: readonly EdgePair[];
      readonly removes: readonly EdgePair[];
    }
  /** 手番を終える。下書きがあれば盤面へ反映する（何もなければパス）。 */
  | { readonly type: 'pass'; readonly player: PlayerId }
  /** 進行方向の矢印を選ぶ。手番を消費しない（自分の手番でなくても、何度でも選び直せる）。 */
  | { readonly type: 'aim'; readonly player: PlayerId; readonly dir: Dir };

export type ActionError =
  | 'not_edit_phase'
  | 'not_your_turn'
  | 'out_of_bounds'
  | 'not_adjacent'
  | 'edge_not_found'
  /** 配送を終えた（または参加していない）プレイヤーは矢印を選べない */
  | 'no_packet'
  | 'bad_direction'
  /** 同じ場所を2回選んだ（つなぐ線どうし、つなぐ線と切る線） */
  | 'same_edge_twice'
  /** つなげる本数（1 + ためた数）を超えた */
  | 'too_many_adds'
  /** 切れる本数（1 + ためた数）を超えた */
  | 'too_many_removes';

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
