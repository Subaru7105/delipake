/**
 * DELIPAKE オンライン対戦の通信プロトコル（WebSocket, JSON）。
 * クライアントとサーバーで共有する型と上限値。
 */
import type { EdgePair, PlayerId, Point, RaceFrame, RaceItem, RaceState } from '@delipake/core';

export const MAX_PLAYERS = 4;
export const MIN_PLAYERS = 2;
export const MAX_NAME_LENGTH = 12;

/**
 * ボット（CPU）の名前と性格。CPU対戦の席と、オンライン対戦でホストが足すCPUの席で同じものを使う。
 * aggression は検問で妨害する確率、caution は検問でウイルスを足止めする確率。item は選ぶアイテム（省略なら検問）。
 * 慎重なクラフトは電子署名、攻めるガムテは VPN を選ぶ（CPU対戦で、それぞれの動きを見られるように）。
 */
export const RACE_BOTS: readonly { readonly name: string; readonly aggression: number; readonly caution: number; readonly item?: RaceItem }[] = [
  { name: 'ハコスケ', aggression: 0.3, caution: 0.7 },
  { name: 'ガムテ', aggression: 0.45, caution: 0.4, item: 'vpn' },
  { name: 'クラフト', aggression: 0.2, caution: 0.9, item: 'signature' },
];

/**
 * オンライン対戦で、アイテムに電子署名か VPN を選んで始められる試合数（アカウントごと、日本時間の1日あたり）。
 * 試合が始まった時点で1回分を使う（素通りしなくても数える）。CPU対戦は回数の制限なし。
 * いまは使わない（ONLINE_ITEM_LIMIT_ON が false）。遊ぶ人が増えたら、また回数を付けるときの値
 */
export const ONLINE_SIGNATURES_PER_DAY = 3;
/** オンライン対戦のアイテムに回数の制限を付けるか。ある程度ユーザ数が増えるまでは付けない（だれでも何回でも選べる。ゲストも） */
export const ONLINE_ITEM_LIMIT_ON = false;

/**
 * フェーズの時間（ミリ秒）。CPU対戦（web）とオンライン対戦（server）で同じ値を使う。
 * オンライン対戦では、サーバーがこの値で進め、残り時間を状態と一緒に配信する。
 */
export const TIMING = {
  /** ルート構築フェーズの制限時間 */
  buildMs: 50_000,
  /** ルート決定フェーズの制限時間 */
  routeMs: 30_000,
  /** 実行フェーズの1歩の演出時間 */
  stepMs: 280,
  /**
   * 試合開始の演出（コースをゴールまで流して見せる）の時間。最初の構築はこの分だけ長くし、
   * 演出が終わってから残り時間が減り始める（表示は制限時間で頭打ち）。
   */
  introMs: 3_000,
  /**
   * 試合をしていない（待機中・試合の後の）ルームを閉じるまでの時間。人が入る・試合が終わるたびに数え直す。
   * 待合室と結果の画面に残りを出し、0になったらタイトルへ戻す
   */
  lobbyMs: 10 * 60_000,
  /** 常駐CPUが開いた部屋に人が入ってから、試合が自動で始まるまで（この間にアイテムを選べる） */
  autoStartMs: 10_000,
} as const;

// ---------- クライアント → サーバー ----------

/** 一斉レースの操作。プレイヤーIDは送らない（サーバーが接続から決める）。 */
export type ClientRaceAction =
  /** 構築の下書き（つなぐ・トラップ）を丸ごと置き換える */
  | {
      readonly type: 'build';
      readonly adds: readonly EdgePair[];
      /** 省略ならそのまま、null なら片づける、点ならそこへ仕掛ける */
      readonly trap?: Point | null;
    }
  /** 道（現在地から始まる点列）を丸ごと置き換える */
  | { readonly type: 'route'; readonly route: readonly Point[] }
  /** 今のフェーズを終える（構築なら「準備OK」、ルートなら「決定」）。全員がそろうか時間切れで次へ */
  | { readonly type: 'done' };

/** ルームの公開範囲。公開ルームは「公開ルームを探す」の一覧に出る。非公開ルームはコードを知っている人だけが入れる */
export type RoomVisibility = 'public' | 'private';

/** 公開ルームの一覧に出す、1つのルームの情報（待機中で空きがあるものだけ） */
export interface PublicRoomView {
  readonly code: string;
  readonly hostName: string;
  /** 座っている人数（CPUを含む） */
  readonly players: number;
  readonly maxPlayers: number;
  /** 常駐CPUが開いた部屋（ホストがCPU。人が入ると少し待って自動で始まる） */
  readonly cpuHost?: true;
}

/** 公開ルームの一覧に一度に出す数の上限 */
export const MAX_LISTED_ROOMS = 30;

export type ClientMessage =
  /** visibility を省略したら非公開 */
  | { readonly t: 'create'; readonly name: string; readonly visibility?: RoomVisibility }
  /** 公開ルームの一覧をもらう（ルームに入っていなくても送れる） */
  | { readonly t: 'listRooms' }
  /** ホストのみ。試合をしていない間に、公開・非公開を切り替える */
  | { readonly t: 'setVisibility'; readonly visibility: RoomVisibility }
  | { readonly t: 'join'; readonly code: string; readonly name: string }
  /** 切断後の復帰。welcome で受け取った token を使う。 */
  | { readonly t: 'resume'; readonly code: string; readonly token: string }
  /** ホストのみ。待機中に試合開始、終了後に再戦。 */
  | { readonly t: 'start' }
  /** ホストのみ。試合をしていない間に、空いている席へCPUを足す */
  | { readonly t: 'addBot' }
  /**
   * 試合をしていない間に、次の試合で使うアイテムを選ぶ（検問か電子署名）。
   * 電子署名は誰でも選んでおけるが、この部屋で試合を始めたときに使えるのは、アカウントで入っていて今日の残りがある人だけ（ほかは検問になる）
   */
  | { readonly t: 'setItem'; readonly item: RaceItem }
  /** ホストのみ。試合をしていない間に、CPUの席を外す */
  | { readonly t: 'removeBot'; readonly playerId: PlayerId }
  | { readonly t: 'action'; readonly action: ClientRaceAction }
  | { readonly t: 'leave' }
  /**
   * アカウントで名乗る（つないだ直後に送る）。以後の create・join はアカウントの名前で入り、
   * 試合の順位で経験値がたまる。送らなければ、名前だけのゲストとして遊べる（経験値はたまらない）
   */
  | { readonly t: 'auth'; readonly token: string };

// ---------- サーバー → クライアント ----------

export interface MemberView {
  readonly playerId: PlayerId;
  readonly name: string;
  readonly connected: boolean;
  /** サーバーが操作するCPUの席 */
  readonly bot?: true;
  /** 試合中に回線が切れたので、戻ってくるまでCPUが代わりに操作している */
  readonly cpu?: true;
  /** 試合中に自分で退出した（cpu と一緒に付く。戻ってこない） */
  readonly left?: true;
  /** アカウントで入った人のレベル（入ったときの値） */
  readonly level?: number;
  /** 次の試合（試合中はこの試合）のアイテムに電子署名か VPN を選んでいる（全員に見せる。検問なら省略） */
  readonly item?: 'signature' | 'vpn';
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
  readonly visibility: RoomVisibility;
  /** 座席順 */
  readonly members: readonly MemberView[];
  /**
   * null なら待機中。受け取るプレイヤーに見えるものだけが入る：
   * 構築の下書き（builds）と道（routes）は本人の分だけ、トラップは本人のものと踏まれて見つかったものだけ。
   * 乱数の種（seed）は送らない（常に 0）。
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
  readonly stepMs: number;
  /** 受け取る人が今日あと何試合、電子署名を選んで始められるか（アカウントで入った人だけ） */
  readonly signaturesLeft?: number;
  /** 試合をしていない間、ルームが閉じるまでの残り時間（送信時点）。試合中は null */
  readonly lobbyRemainingMs?: number | null;
  /** 常駐CPUが開いた部屋で、試合が自動で始まるまでの残り時間（送信時点）。数えていなければ null */
  readonly autoStartRemainingMs?: number | null;
}

export type ErrorCode =
  | 'bad_message'
  | 'room_not_found'
  | 'room_full'
  | 'game_in_progress'
  | 'invalid_name'
  | 'session_expired'
  /** 試合をしないまま時間が過ぎたので、ルームを閉じた */
  | 'room_expired'
  | 'not_in_room'
  | 'not_host'
  | 'not_enough_players'
  | 'cannot_start'
  | 'action_rejected'
  /** 短い時間に送りすぎた（そのメッセージは処理していない） */
  | 'rate_limited'
  /** ルームを作りすぎた、またはサーバーのルームが満杯 */
  | 'too_many_rooms'
  /** auth のアカウントが見つからない（別の端末へ引き継がれたなど） */
  | 'unauthorized';

export type ServerMessage =
  | { readonly t: 'welcome'; readonly code: string; readonly token: string; readonly playerId: PlayerId }
  | { readonly t: 'room'; readonly room: RoomView }
  /** listRooms への返事 */
  | { readonly t: 'rooms'; readonly rooms: readonly PublicRoomView[] }
  | { readonly t: 'left' }
  /** 試合が終わって経験値をもらった（アカウントで入り、最後まで自分で遊んだ人だけ） */
  | { readonly t: 'reward'; readonly reward: MatchReward }
  | { readonly t: 'error'; readonly code: ErrorCode; readonly detail?: string };

// ---------- アカウント・経験値・レベル ----------
// アカウントは登録なしで作る（端末に秘密の鍵 token を保存）。別の端末へは引継ぎコードで移す。
// 経験値はオンライン対戦の順位でたまる（CPU対戦は1日1回のボーナスだけ）。HTTP の /api/* で読み書きする。

/** プロフィール（本人にだけ返す） */
export interface AccountProfile {
  /** 表示用のユーザID（数字8桁。人に教えてもよい） */
  readonly userId: string;
  readonly name: string;
  /** これまでに得た経験値の合計 */
  readonly xp: number;
  /** オンライン対戦で最後まで遊んだ回数と、1位の回数 */
  readonly games: number;
  readonly wins: number;
  /** 別の端末へ引き継ぐためのコード（本人以外に見せない。使うと新しいコードに変わる） */
  readonly transferCode: string;
  /** 開発者のアカウント（サーバーの設定 DEV_USER_IDS に載っているユーザID）。プロフィールの顔の絵が黒い段ボールになる */
  readonly dev?: true;
}

/** アカウントを作ったとき・引き継いだときの返事 */
export interface AccountSession {
  /** この端末の秘密の鍵（端末に保存し、auth と /api/* で使う） */
  readonly token: string;
  readonly profile: AccountProfile;
}

/**
 * 経験値が満額にならなかった理由。
 * - half：今日の試合数が多いので半分（XP_FULL_GAMES_PER_DAY を超えた）
 * - capped：今日の上限に達したので0（XP_HALF_GAMES_PER_DAY を超えた。試合数・1位の回数は数える）
 * - inactive：自分で操作したターンが少なかったので0（試合数にも数えない）
 * - cpu_wait：CPU対戦の経験値を、前の受け取りからすぐにまた受け取ろうとしたので0（CPU_XP_MIN_INTERVAL_MS）
 */
export type RewardNote = 'half' | 'capped' | 'inactive' | 'cpu_wait';

/**
 * CPU対戦の経験値：最後まで遊ぶたびにもらえる（回数の制限なし。順位に関係なく同じ）。
 * 自分とCPUだけのオンライン対戦（アカウントの人が2人そろわない試合）も同じ量。
 * CPU対戦は端末の中だけで動き、サーバーは結果を確かめられないので、順位では変えず、量もオンライン対戦の最下位（10）に近い少なめにする
 */
export const CPU_BONUS_XP = 15;
/** 端末の中のCPU対戦の経験値は、前に受け取ってからこの時間がたつまで受け取れない（連打で稼げないように。1試合はこれより長い） */
export const CPU_XP_MIN_INTERVAL_MS = 30_000;

/** CPU対戦のボーナスを受け取ったときの返事（POST /api/me/cpu-bonus） */
export interface CpuBonus {
  readonly gained: number;
  readonly xp: number;
  readonly levelBefore: number;
  readonly levelAfter: number;
  /** 前の受け取りから時間がたっていなければ 'cpu_wait'（gained は0） */
  readonly note?: 'cpu_wait';
}

/** 試合でもらった経験値 */
export interface MatchReward {
  /** CPU対戦の経験値なら 'cpu'（自分とCPUだけのオンライン対戦も） */
  readonly kind?: 'cpu';
  readonly rank: number;
  readonly gained: number;
  /** もらった後の経験値の合計 */
  readonly xp: number;
  readonly levelBefore: number;
  readonly levelAfter: number;
  /** 満額にならなかったときの理由 */
  readonly note?: RewardNote;
}

/**
 * 順位ごとの経験値（人数別。CPUの席も人数に数える）。
 * 同着は上の順位の値。操作したアカウントの人が2人以上いる試合だけ（足りなければ CPU_BONUS_XP）
 */
export const XP_BY_RANK: Readonly<Record<number, readonly number[]>> = {
  2: [20, 10],
  3: [25, 15, 10],
  4: [30, 20, 15, 10],
};

export function xpForRank(rank: number, players: number): number {
  const table = XP_BY_RANK[players] ?? XP_BY_RANK[MAX_PLAYERS]!;
  return table[Math.min(rank, table.length) - 1] ?? 0;
}

/**
 * 経験値の不正稼ぎ対策（1人で複数のアカウントを使い、片方を放置して稼ぐなど）。
 * 試合中に自分で「線を置いた・検問を置いた」か「1歩以上動く道を決めた」ターンがこの数以上ある人だけを、操作した人と数える
 * （その前にゴールした人は、1ターンでも操作していれば数える）
 */
export const MIN_ACTIVE_TURNS = 3;
/** 1日（日本時間）に経験値が満額付く試合数。これを超えると半分 */
export const XP_FULL_GAMES_PER_DAY = 10;
/** 1日に経験値が付く試合数。これを超えると0（試合数・1位の回数は数える） */
export const XP_HALF_GAMES_PER_DAY = 20;

/** 日本時間の日付（YYYY-MM-DD）。1日の上限はこの日付ごとに数える */
export function jstDay(ms: number): string {
  return new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** 今日すでに経験値の対象になった試合数から、この試合の経験値と理由を出す */
export function dailyXp(base: number, gamesToday: number): { readonly gained: number; readonly note?: 'half' | 'capped' } {
  if (gamesToday < XP_FULL_GAMES_PER_DAY) return { gained: base };
  if (gamesToday < XP_HALF_GAMES_PER_DAY) return { gained: Math.floor(base / 2), note: 'half' };
  return { gained: 0, note: 'capped' };
}

/** レベル L から L+1 へ上がるのに要る経験値（50, 75, 100, …と25ずつ増える） */
export function xpToNextLevel(level: number): number {
  return 50 + 25 * (level - 1);
}

/** 経験値の合計から、レベルと、今のレベルでたまった分・次までに要る分を出す（レベル1から） */
export function levelOf(xp: number): { readonly level: number; readonly into: number; readonly need: number } {
  let level = 1;
  let rest = Math.max(0, Math.floor(xp));
  while (rest >= xpToNextLevel(level)) {
    rest -= xpToNextLevel(level);
    level++;
  }
  return { level, into: rest, need: xpToNextLevel(level) };
}
