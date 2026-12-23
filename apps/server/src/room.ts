import { randomUUID } from 'node:crypto';
import {
  closeRoutes,
  createStandardRace,
  decideRaceBuild,
  decideRaceRoute,
  executeRace,
  isFinished,
  packetOf,
  raceViewFor,
  resolveBuilds,
  setBuild,
  setRoute,
  type PlayerId,
  type RaceFrame,
  type RaceItem,
  type RaceState,
} from '@delipake/core';
import {
  MAX_PLAYERS,
  MIN_ACTIVE_TURNS,
  MIN_PLAYERS,
  RACE_BOTS,
  TIMING,
  type ClientRaceAction,
  type ErrorCode,
  type MatchReward,
  type PublicRoomView,
  type RoomView,
  type RoomVisibility,
  type ServerMessage,
} from '@delipake/protocol';

export type Sender = (msg: ServerMessage) => void;

export interface RoomOptions {
  /** ルート構築フェーズの制限時間。時間切れで、その時点の下書きを反映する */
  readonly buildMs: number;
  /** ルート決定フェーズの制限時間。時間切れで、その時点の道で実行する */
  readonly routeMs: number;
  /** 実行フェーズの1歩の演出時間 */
  readonly stepMs: number;
  /** 試合開始の演出の時間。最初の構築の制限時間にこの分を足す */
  readonly introMs: number;
  /** 最後の1歩の後、次のターンへ進むまでの余韻 */
  readonly settleMs: number;
  /** 待機中に切断したメンバーを席から外すまでの猶予 */
  readonly lobbyGraceMs: number;
  /** 全員が切断してからルームを破棄するまでの時間 */
  readonly emptyRoomMs: number;
  /** 操作できる人（接続していてゴールしていない人）が誰もいないときの、構築・ルート決定の時間 */
  readonly idlePhaseMs: number;
  /** 試合中に回線が切れてから、CPUが代わりに操作し始めるまでの猶予（再読み込みならその間に戻れる） */
  readonly takeoverMs: number;
  /** 試合をしていないルームを閉じるまでの時間（人が入る・試合が終わるたびに数え直す） */
  readonly lobbyMs: number;
  /** 常駐CPUが開いた部屋に人が入ってから、自動で始めるまでの時間 */
  readonly autoStartMs: number;
}

export const DEFAULT_ROOM_OPTIONS: RoomOptions = {
  buildMs: TIMING.buildMs,
  routeMs: TIMING.routeMs,
  stepMs: TIMING.stepMs,
  introMs: TIMING.introMs,
  settleMs: 600,
  lobbyGraceMs: 15_000,
  emptyRoomMs: 10 * 60_000,
  idlePhaseMs: 3_000,
  takeoverMs: 5_000,
  lobbyMs: TIMING.lobbyMs,
  autoStartMs: TIMING.autoStartMs,
};

/** 試合が終わったとき、経験値を知らせる相手（アカウントで入り、最後まで自分で遊んだ人。自分でゴールした後に抜けた人を含む） */
export interface FinishEntry {
  /** アカウントの番号（UserStore の id） */
  readonly userId: number;
  /** 順位（同着は同じ順位） */
  readonly rank: number;
  /** 試合の人数（CPUの席を含む） */
  readonly players: number;
  /** 経験値を渡さない理由（あれば、記録せず0として知らせるだけ） */
  readonly skip?: 'inactive';
  /** 操作したアカウントの人が2人そろわない試合（自分とCPUだけなど）。順位ではなく、CPU対戦と同じ経験値を渡す */
  readonly cpu?: true;
}

export interface RoomHooks {
  /** 試合が終わったら呼ぶ。返した経験値を、その人に知らせる（userId ごと） */
  readonly onFinish?: (entries: readonly FinishEntry[]) => ReadonlyMap<number, MatchReward>;
  /** 試合が最後まで終わったら呼ぶ（経験値の有無にかかわらず。日ごとの対戦数を数える） */
  readonly onMatchEnd?: () => void;
  /** 試合が最後まで終わったら呼ぶ。人の席ごとの、使ったアイテムと1位かどうか（人が2人以上なら online、1人なら cpu） */
  readonly onItemResults?: (mode: 'online' | 'cpu', results: readonly { readonly item: RaceItem; readonly players: number; readonly won: boolean }[]) => void;
  /** そのアカウントが今日あと何試合、電子署名を選んで始められるか（なければ選べない） */
  readonly signaturesLeft?: (userId: number) => number;
  /** 電子署名を選んだ試合を1つ数える。残りがなければ false（その人は検問で始める） */
  readonly useSignature?: (userId: number) => boolean;
}

/** 経験値がたまるのは、アカウントで入った人がこの人数以上で始めた試合だけ（CPUだけを相手に稼げないように） */
export const MIN_ACCOUNTS_FOR_XP = 2;

/** CPUの名前と性格（CPU対戦の3人と、常駐CPU） */
export type BotProfile = (typeof RACE_BOTS)[number];

/** 回線が切れた人の代わりに操作するCPUの性格（CPU対戦のハコスケと同じ） */
const TAKEOVER_BOT = RACE_BOTS[0]!;

export interface Member {
  readonly token: string;
  readonly playerId: PlayerId;
  readonly name: string;
  send: Sender | null;
  graceTimer: ReturnType<typeof setTimeout> | null;
  /** CPUの席なら、その性格（サーバーが操作する。接続はない） */
  readonly bot?: BotProfile;
  /** 試合中に回線が切れたので、戻ってくるまでCPUが代わりに操作している */
  cpu?: boolean;
  /** 試合中に自分で退出した */
  left?: boolean;
  /** この試合で、自分で操作してゴールした（そのあと退出・切断しても、順位の経験値はもらえる） */
  finishedSelf?: boolean;
  /** この試合で、自分で線・検問を置いたか、1歩以上動く道を決めたターン（経験値の対象かどうかを決める） */
  activeTurns?: Set<number>;
  /** 回線が切れてから、CPUに切り替えるまでのタイマー */
  takeoverTimer?: ReturnType<typeof setTimeout> | null;
  /** アカウントで入った人の、アカウントの番号と、入ったときのレベル */
  readonly account?: { readonly userId: number; readonly level: number };
  /** 次の試合（試合中はこの試合）のアイテムに電子署名を選んでいる（人の席だけ。CPUは性格で決まる） */
  item?: RaceItem;
}

interface Execution {
  readonly base: RaceState;
  readonly frames: readonly RaceFrame[];
  readonly startedAt: number;
}

export type RoomResult<T> = { ok: true; value: T } | { ok: false; error: ErrorCode; detail?: string };

const SEAT_IDS: readonly PlayerId[] = ['P1', 'P2', 'P3', 'P4'];

/**
 * 1つの対戦ルーム（一斉レース）。ゲーム状態・フェーズの制限時間・実行の進行について権威を持つ。
 * 構築 → ルート決定 → 実行 を全員同時に進める。各フェーズは、操作できる全員が終える（準備OK・決定）か、時間切れで次へ。
 * 通信には依存せず、メンバーごとの Sender を通じて、その人に見せてよい状態だけを配信する。
 */
export class Room {
  private members: Member[] = [];
  private hostToken: string | null = null;
  private game: RaceState | null = null;
  /** 実行の演出中なら、その計算結果（演出が終わるまで次のターンへ進めない） */
  private execution: Execution | null = null;
  /** 今のフェーズを終えた人 */
  private done = new Set<PlayerId>();
  private phaseDeadline: number | null = null;
  private phaseTimer: ReturnType<typeof setTimeout> | null = null;
  /** 今のフェーズを、操作できる人がいないので短い時間で進めている */
  private idlePhase = false;
  private executionTimer: ReturnType<typeof setTimeout> | null = null;
  private emptyTimer: ReturnType<typeof setTimeout> | null = null;
  /** 試合をしていない間、ルームを閉じる時刻 */
  private lobbyDeadline: number | null = null;
  private lobbyTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  /** 公開ルームは「公開ルームを探す」の一覧に出る */
  private visibility: RoomVisibility = 'private';
  /** 常駐CPUが開いた部屋で、まだ試合を始めていない（ホストはCPU。人が入ると autoStartMs 後に自動で始まる） */
  private resident = false;
  private autoStartAt: number | null = null;
  private autoStartTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly code: string,
    private readonly opts: RoomOptions,
    private readonly onDispose: (room: Room) => void,
    private readonly hooks: RoomHooks = {},
  ) {}

  get memberCount(): number {
    return this.members.length;
  }

  /** 公開ルームの一覧に出す情報。公開で、待機中で、空きがあり、ホストがつないでいるときだけ */
  get publicSummary(): PublicRoomView | null {
    if (this.visibility !== 'public' || this.game || !this.freeSeat()) return null;
    const host = this.members.find((m) => m.token === this.hostToken);
    if (!host || (!host.send && !(this.resident && host.bot))) return null;
    return {
      code: this.code,
      hostName: host.name,
      players: this.members.length,
      maxPlayers: MAX_PLAYERS,
      ...(this.resident ? { cpuHost: true as const } : {}),
    };
  }

  /** ルームを作った直後に、公開範囲を決める */
  initVisibility(visibility: RoomVisibility): void {
    this.visibility = visibility;
  }

  /** ホストが、試合をしていない間に公開・非公開を切り替える */
  setVisibility(token: string, visibility: RoomVisibility): RoomResult<null> {
    const denied = this.checkLobbyHost(token);
    if (denied) return denied;
    this.visibility = visibility;
    this.broadcast();
    return { ok: true, value: null };
  }

  // ---------- 常駐CPU ----------

  /** 常駐CPUが部屋を開く（公開。そのCPUがホスト） */
  openAsResident(bot: BotProfile): void {
    this.resident = true;
    this.visibility = 'public';
    const member: Member = { token: randomUUID(), playerId: this.freeSeat()!, name: bot.name, send: null, graceTimer: null, bot };
    this.seat(member);
    this.hostToken = member.token;
  }

  /** 常駐CPUが、人のいない待機中の部屋に入る。入れなければ false */
  joinAsResident(bot: BotProfile): boolean {
    if (!this.residentWaiting) return false;
    const playerId = this.freeSeat();
    if (!playerId) return false;
    this.seat({ token: randomUUID(), playerId, name: bot.name, send: null, graceTimer: null, bot });
    this.broadcast();
    return true;
  }

  /** 常駐CPUが開いた、まだ人のいない待機中の部屋か（人が入ると false） */
  get residentWaiting(): boolean {
    return this.resident && !this.disposed && this.humans().length === 0;
  }

  get isFull(): boolean {
    return !this.freeSeat();
  }

  /** 座っているCPUの名前 */
  get botNames(): string[] {
    return this.members.flatMap((m) => (m.bot ? [m.bot.name] : []));
  }

  /** 人が入ったら、少し待って自動で始める（その間にアイテムを選べる） */
  private armAutoStart(): void {
    if (!this.resident || this.autoStartTimer) return;
    this.autoStartAt = Date.now() + this.opts.autoStartMs;
    this.autoStartTimer = setTimeout(() => {
      this.autoStartTimer = null;
      this.autoStartAt = null;
      const human = this.humans()[0];
      if (!human || this.game) return;
      // ここからはふつうの部屋（最初に入った人がホストになり、再戦やCPUの出し入れができる）
      this.resident = false;
      this.hostToken = human.token;
      this.start(human.token);
    }, this.opts.autoStartMs);
  }

  private clearAutoStart(): void {
    if (this.autoStartTimer) clearTimeout(this.autoStartTimer);
    this.autoStartTimer = null;
    this.autoStartAt = null;
  }

  // ---------- メンバー管理 ----------

  join(name: string, send: Sender, account?: Member['account']): RoomResult<Member> {
    if (this.game) return { ok: false, error: 'game_in_progress' };
    const playerId = this.freeSeat();
    if (!playerId) return { ok: false, error: 'room_full' };

    const member: Member = { token: randomUUID(), playerId, name, send, graceTimer: null, ...(account ? { account } : {}) };
    this.seat(member);
    this.hostToken ??= member.token;
    this.cancelEmptyTimer();
    this.armLobbyTimer();
    this.armAutoStart();
    this.broadcast();
    return { ok: true, value: member };
  }

  /** ホストが、空いている席へCPUを足す（試合をしていない間だけ） */
  addBot(token: string): RoomResult<Member> {
    const denied = this.checkLobbyHost(token);
    if (denied) return denied;
    const playerId = this.freeSeat();
    if (!playerId) return { ok: false, error: 'room_full' };
    const used = new Set(this.members.flatMap((m) => (m.bot ? [m.bot.name] : [])));
    const bot = RACE_BOTS.find((b) => !used.has(b.name)) ?? RACE_BOTS[0]!;
    const member: Member = { token: randomUUID(), playerId, name: bot.name, send: null, graceTimer: null, bot };
    this.seat(member);
    // 前の試合の結果が残っていれば片づけて、待機中に戻す（席が変わったので、同じ盤面では再戦できない）
    this.game = null;
    this.broadcast();
    return { ok: true, value: member };
  }

  /** ホストが、CPUの席を外す（試合をしていない間だけ） */
  removeBot(token: string, playerId: PlayerId): RoomResult<null> {
    const denied = this.checkLobbyHost(token);
    if (denied) return denied;
    const member = this.members.find((m) => m.playerId === playerId && m.bot);
    if (!member) return { ok: false, error: 'action_rejected', detail: 'not_a_bot' };
    this.members = this.members.filter((m) => m !== member);
    this.game = null;
    this.broadcast();
    return { ok: true, value: null };
  }

  /**
   * 次の試合で使うアイテムを選ぶ（試合をしていない間だけ。誰でも自分の分を選べる）。
   * 電子署名は誰でも選んでおける（CPUだけで始めるなら、部屋を抜けて端末の中で動かすので回数なしで使える）。
   * この部屋で試合を始めるときに、アカウントの今日の残りを1つ使い、使えなければ検問に戻す（itemsAtStart）
   */
  setItem(token: string, item: RaceItem): RoomResult<null> {
    const member = this.find(token);
    if (!member) return { ok: false, error: 'not_in_room' };
    if (this.game && this.game.phase !== 'finished') return { ok: false, error: 'game_in_progress' };
    if (item === 'trap') delete member.item;
    else member.item = item;
    this.broadcast();
    return { ok: true, value: null };
  }

  /**
   * 試合を始めるときのアイテム：CPUは性格のまま。人は選んだまま。
   * 回数の制限があるとき（useSignature がある）だけ、電子署名か VPN を選んだ人は今日の分を1つ使い（2つで共通の回数）、残っていなければ・ゲストなら検問に戻す
   */
  private itemsAtStart(): Record<PlayerId, RaceItem> {
    const items: Record<PlayerId, RaceItem> = {};
    for (const m of this.members) {
      if (m.bot) {
        if (m.bot.item) items[m.playerId] = m.bot.item;
        continue;
      }
      if (!m.item || m.item === 'trap') continue;
      const use = this.hooks.useSignature;
      if (!use || (m.account && use(m.account.userId))) items[m.playerId] = m.item;
      else delete m.item;
    }
    return items;
  }

  /** 席の出入りができるのは、ホストが、試合をしていない間（待機中か試合の後）だけ */
  private checkLobbyHost(token: string): RoomResult<never> | null {
    if (!this.find(token)) return { ok: false, error: 'not_in_room' };
    if (token !== this.hostToken) return { ok: false, error: 'not_host' };
    if (this.game && this.game.phase !== 'finished') return { ok: false, error: 'game_in_progress' };
    return null;
  }

  private freeSeat(): PlayerId | undefined {
    const used = new Set(this.members.map((m) => m.playerId));
    return SEAT_IDS.slice(0, MAX_PLAYERS).find((id) => !used.has(id));
  }

  private seat(member: Member): void {
    this.members.push(member);
    this.members.sort((a, b) => a.playerId.localeCompare(b.playerId));
  }

  /** 人（CPUでない）のメンバー */
  private humans(): Member[] {
    return this.members.filter((m) => !m.bot);
  }

  /** 切断後の復帰。同じトークンで新しい接続に差し替える。 */
  resume(token: string, send: Sender): RoomResult<Member> {
    const member = this.find(token);
    if (!member) return { ok: false, error: 'session_expired' };
    const old = member.send;
    member.send = send;
    if (old && old !== send) old({ t: 'error', code: 'session_expired', detail: '別の接続で再開されました' });
    if (member.graceTimer) clearTimeout(member.graceTimer);
    member.graceTimer = null;
    this.cancelTakeover(member);
    // CPUが代わりに操作していたら、本人に戻す（このフェーズでCPUが決めた分はそのまま）
    member.cpu = false;
    member.left = false;
    this.cancelEmptyTimer();
    // 誰もいないので急いで進めていたフェーズは、戻ってきた人のために時間を数え直す
    if (this.idlePhase && this.activeMembers().length > 0) this.startPhase();
    this.broadcast();
    return { ok: true, value: member };
  }

  /** 接続が切れた。send が現在の接続と一致する場合のみ切断扱いにする。 */
  detach(token: string, send: Sender): void {
    const member = this.find(token);
    if (!member || member.send !== send) return;
    member.send = null;

    if (!this.game) {
      // 待機中は猶予の後に席を空ける（リロードなら resume で戻れる）
      member.graceTimer = setTimeout(() => this.remove(member.token), this.opts.lobbyGraceMs);
    } else if (this.game.phase !== 'finished') {
      // 試合中は、少し待っても戻らなければCPUが代わりに操作する
      member.takeoverTimer = setTimeout(() => this.takeOver(member), this.opts.takeoverMs);
    }
    this.scheduleEmptyCheck();
    if (this.closeIfEveryoneDone()) return;
    this.hurryIfIdle();
    this.broadcast();
  }

  /** 明示的な退出。試合中は切断と同じ扱い（盤面上のパケットは残り、操作しないまま時間切れで進む）。 */
  leave(token: string): void {
    const member = this.find(token);
    if (!member) return;
    if (this.game) {
      member.send = null;
      this.scheduleEmptyCheck();
      if (this.game.phase !== 'finished') {
        member.left = true;
        // 自分から抜けたら、待たずにCPUが代わりに操作する（ゴールした後なら、もう操作することはない）
        if (!member.finishedSelf) {
          this.takeOver(member);
          return;
        }
      }
      if (this.closeIfEveryoneDone()) return;
      this.hurryIfIdle();
      this.broadcast();
    } else {
      this.remove(token);
    }
  }

  private remove(token: string): void {
    const member = this.find(token);
    if (!member) return;
    if (member.graceTimer) clearTimeout(member.graceTimer);
    this.cancelTakeover(member);
    this.members = this.members.filter((m) => m !== member);
    if (this.hostToken === token) this.hostToken = this.humans()[0]?.token ?? null;
    // 常駐CPUの部屋は、始まる前に人がいなくなったら、また人を待つ（閉じるのは常駐CPUの係が決める）
    if (this.residentWaiting) {
      this.clearAutoStart();
      this.clearLobbyTimer();
      this.cancelEmptyTimer();
      this.broadcast();
      return;
    }
    // 人がいなくなったら、CPUだけ残っていても破棄する
    if (this.humans().length === 0) {
      this.dispose();
      return;
    }
    this.scheduleEmptyCheck();
    this.broadcast();
  }

  // ---------- 試合進行 ----------

  /** ホストが試合を開始する。終了後なら同じメンバーで再戦。 */
  start(token: string): RoomResult<null> {
    if (!this.find(token)) return { ok: false, error: 'not_in_room' };
    if (token !== this.hostToken) return { ok: false, error: 'not_host' };
    if (this.game && this.game.phase !== 'finished') return { ok: false, error: 'cannot_start' };
    if (this.members.length < MIN_PLAYERS) return { ok: false, error: 'not_enough_players' };

    this.game = createStandardRace(this.members.map((m) => m.playerId), undefined, Math.floor(Math.random() * 2 ** 31), this.itemsAtStart());
    this.execution = null;
    this.clearLobbyTimer();
    // 始める時点でつないでいない人（再戦のとき）は、最初からCPUが代わりに操作する
    for (const m of this.humans()) {
      this.cancelTakeover(m);
      m.cpu = m.send === null;
      m.finishedSelf = false;
      m.activeTurns = new Set();
    }
    this.startPhase();
    this.broadcast();
    return { ok: true, value: null };
  }

  action(token: string, action: ClientRaceAction): RoomResult<null> {
    const member = this.find(token);
    if (!member) return { ok: false, error: 'not_in_room' };
    const game = this.game;
    if (!game || this.execution) return { ok: false, error: 'action_rejected', detail: 'wrong_phase' };
    const player = member.playerId;

    if (action.type === 'done') {
      if (game.phase !== 'build' && game.phase !== 'route') return { ok: false, error: 'action_rejected', detail: 'wrong_phase' };
      this.done.add(player);
      if (this.everyoneDone()) this.closePhase();
      else this.broadcast();
      return { ok: true, value: null };
    }

    // 終えた後も、締め切りまでは直せる
    const result =
      action.type === 'build'
        ? setBuild(game, player, {
            adds: action.adds,
            ...(action.trap !== undefined ? { trap: action.trap } : {}),
          })
        : setRoute(game, player, action.route);
    if (!result.ok) return { ok: false, error: 'action_rejected', detail: result.error };
    this.game = result.state;
    // 自分で操作したターンを数える（何もしないまま経験値を稼げないように）
    const acted = action.type === 'build' ? action.adds.length > 0 || !!action.trap : action.route.length >= 2;
    if (acted) (member.activeTurns ??= new Set()).add(game.turn);
    // 下書き・道は本人にしか見えないので、本人にだけ送り直す
    member.send?.({ t: 'room', room: this.view(player) });
    return { ok: true, value: null };
  }

  /** 抜けた人を待たずに済むなら、今のフェーズを締め切る（締め切ったら true） */
  private closeIfEveryoneDone(): boolean {
    const phase = this.game?.phase;
    if (this.execution || (phase !== 'build' && phase !== 'route') || this.done.size === 0 || !this.everyoneDone()) return false;
    this.closePhase();
    return true;
  }

  /** まだ操作できる（ゴールしていない・接続している）人 */
  private activeMembers(): Member[] {
    const game = this.game;
    if (!game) return [];
    return this.members.filter((m) => {
      const packet = packetOf(game, m.playerId);
      return !m.bot && m.send !== null && !!packet && !isFinished(packet, game);
    });
  }

  /** まだ操作できる全員が今のフェーズを終えたか */
  private everyoneDone(): boolean {
    const active = this.activeMembers();
    return active.length > 0 && active.every((m) => this.done.has(m.playerId));
  }

  /** 構築・ルート決定の制限時間を始める。操作できる人が誰もいなければ、短い時間で進める */
  private startPhase(): void {
    this.clearPhaseTimer();
    this.done = new Set();
    const game = this.game;
    if (!game || (game.phase !== 'build' && game.phase !== 'route')) return;
    const intro = game.phase === 'build' && game.turn === 1 ? this.opts.introMs : 0;
    const ms = (game.phase === 'build' ? this.opts.buildMs : this.opts.routeMs) + intro;
    this.setPhaseTimer(ms);
    this.playBots();
    this.hurryIfIdle();
  }

  /**
   * CPUの席は、フェーズの始めにすぐ決めて終える（人を待たせない）。
   * 決めるときは、その席に見えてよい盤面（ほかの人の下書き・隠れた検問・乱数の種を除いたもの）だけを使う。
   */
  private playBots(): void {
    for (const m of this.members) if (m.bot || m.cpu) this.playFor(m);
  }

  /** CPUとして、この席の今のフェーズを決めて終える（ゴール済み・実行中・もう終えていれば何もしない） */
  private playFor(m: Member): void {
    const game = this.game;
    if (!game || this.execution || (game.phase !== 'build' && game.phase !== 'route') || this.done.has(m.playerId)) return;
    const packet = packetOf(game, m.playerId);
    if (!packet || isFinished(packet, game)) return;
    const bot = m.bot ?? TAKEOVER_BOT;
    const seen = raceViewFor(game, m.playerId);
    const result =
      game.phase === 'build'
        ? setBuild(game, m.playerId, decideRaceBuild(seen, m.playerId, { aggression: bot.aggression, caution: bot.caution }))
        : setRoute(game, m.playerId, decideRaceRoute(seen, m.playerId));
    if (result.ok) this.game = result.state;
    this.done.add(m.playerId);
  }

  /** 回線が切れた人（または試合中に抜けた人）の席を、CPUが代わりに操作し始める */
  private takeOver(member: Member): void {
    this.cancelTakeover(member);
    if (this.disposed || member.send !== null || !this.game || this.game.phase === 'finished' || !this.members.includes(member)) return;
    // ゴールした人は、もう操作することがないので切り替えない
    if (member.finishedSelf) return;
    member.cpu = true;
    // 今のフェーズがまだなら、すぐに決める
    this.playFor(member);
    if (this.closeIfEveryoneDone()) return;
    this.hurryIfIdle();
    this.broadcast();
  }

  private cancelTakeover(member: Member): void {
    if (member.takeoverTimer) clearTimeout(member.takeoverTimer);
    member.takeoverTimer = null;
  }

  private setPhaseTimer(ms: number): void {
    const game = this.game;
    if (!game) return;
    if (this.phaseTimer) clearTimeout(this.phaseTimer);
    const key = `${game.turn}-${game.phase}`;
    this.phaseDeadline = Date.now() + ms;
    this.phaseTimer = setTimeout(() => {
      const g = this.game;
      if (!g || `${g.turn}-${g.phase}` !== key) return;
      this.closePhase();
    }, ms);
  }

  /**
   * 残っている人がゴールした人と切断した人だけなら、締め切りを短くする（ゴールした人を長く待たせない）。
   * すぐには締め切らず少し待つのは、再読み込みで戻ってくる人を置き去りにしないため。戻ってきたら数え直す。
   */
  private hurryIfIdle(): void {
    const phase = this.game?.phase;
    if (this.execution || (phase !== 'build' && phase !== 'route') || this.phaseDeadline === null) return;
    if (this.activeMembers().length > 0 || !this.members.some((m) => m.send !== null)) return;
    this.idlePhase = true;
    if (this.phaseDeadline - Date.now() > this.opts.idlePhaseMs) this.setPhaseTimer(this.opts.idlePhaseMs);
  }

  private clearPhaseTimer(): void {
    if (this.phaseTimer) clearTimeout(this.phaseTimer);
    this.phaseTimer = null;
    this.phaseDeadline = null;
    this.idlePhase = false;
  }

  /** 今のフェーズを締め切る：構築なら全員の下書きを反映、ルート決定なら実行する */
  private closePhase(): void {
    const game = this.game;
    if (!game) return;
    if (game.phase === 'build') {
      const next = resolveBuilds(game);
      this.game = next;
      this.startPhase();
      this.broadcast();
    } else if (game.phase === 'route') {
      this.runExecution(closeRoutes(game));
    }
  }

  /** 実行結果はすぐに計算するが、演出が終わるまで次のターンへは進めない */
  private runExecution(game: RaceState): void {
    this.clearPhaseTimer();
    const { state, frames } = executeRace(game);
    this.execution = { base: game, frames, startedAt: Date.now() };
    const duration = frames.length * this.opts.stepMs + this.opts.settleMs;
    this.executionTimer = setTimeout(() => {
      this.executionTimer = null;
      this.execution = null;
      this.game = state;
      for (const m of this.humans()) {
        const packet = packetOf(state, m.playerId);
        if (!m.cpu && packet && isFinished(packet, state)) m.finishedSelf = true;
      }
      // 試合が終わったら、再戦を待つ間の時間を数え始める
      if (state.phase === 'finished') this.armLobbyTimer();
      this.startPhase();
      this.broadcast();
      if (state.phase === 'finished') {
        this.hooks.onMatchEnd?.();
        this.countItems(state);
        this.reward(state);
      }
    }, duration);
    this.broadcast();
  }

  /** 人の席ごとに、使ったアイテムと1位かどうかを知らせる（管理ページの集計） */
  private countItems(state: RaceState): void {
    if (!this.hooks.onItemResults) return;
    const humans = this.humans();
    if (humans.length === 0) return;
    const first = new Set(state.ranking?.[0] ?? []);
    const players = state.players.length;
    const itemOf = (id: PlayerId): RaceItem => (state.signers?.includes(id) ? 'signature' : state.vpnUsers?.includes(id) ? 'vpn' : 'trap');
    this.hooks.onItemResults(
      humans.length >= 2 ? 'online' : 'cpu',
      humans.map((m) => ({ item: itemOf(m.playerId), players, won: first.has(m.playerId) })),
    );
  }

  /**
   * 試合が終わったら、アカウントで入って最後まで自分で遊んだ人に経験値を渡す
   * （ゴールする前に退出した人・回線が切れたままCPUが操作していた人には渡さない。自分でゴールした後なら、退出・切断しても渡す）
   * 自分で操作したターンが少ない人、操作したアカウントの人が2人そろわない試合では、0として知らせるだけ（記録しない）
   */
  private reward(state: RaceState): void {
    if (!this.hooks.onFinish) return;
    const rankOf = new Map<PlayerId, number>();
    let place = 1;
    for (const group of state.ranking ?? []) {
      for (const id of group) rankOf.set(id, place);
      place += group.length;
    }
    const players = state.players.length;
    // 自分で操作した人（MIN_ACTIVE_TURNS ターン以上。その前に自分でゴールしたなら1ターンでもよい）
    const active = (m: Member): boolean => {
      const turns = m.activeTurns?.size ?? 0;
      return turns >= MIN_ACTIVE_TURNS || (!!m.finishedSelf && turns > 0);
    };
    // 操作したアカウントの人が2人そろわなければ、順位ではなくCPU対戦と同じ経験値にする（1人で複数のアカウントを使い、片方を放置して順位の分を稼げないように）
    const solo = this.humans().filter((m) => m.account && active(m)).length < MIN_ACCOUNTS_FOR_XP;
    const eligible = this.humans().filter((m) => m.account && rankOf.has(m.playerId) && (m.finishedSelf || (!m.cpu && !m.left)));
    if (eligible.length === 0) return;
    const rewards = this.hooks.onFinish(
      eligible.map((m) => {
        const base = { userId: m.account!.userId, rank: rankOf.get(m.playerId)!, players };
        if (!active(m)) return { ...base, skip: 'inactive' as const };
        return solo ? { ...base, cpu: true as const } : base;
      }),
    );
    for (const m of eligible) {
      const reward = rewards.get(m.account!.userId);
      if (reward) m.send?.({ t: 'reward', reward });
    }
  }

  // ---------- 配信 ----------

  /** 指定プレイヤー向けのルーム状態。見せてはいけないもの（他人の下書き・道・見つかっていないトラップ）は除く */
  view(viewer: PlayerId | null = null): RoomView {
    const host = this.members.find((m) => m.token === this.hostToken);
    const now = Date.now();
    const game = this.game;
    const phaseMs = game?.phase === 'route' ? this.opts.routeMs : this.opts.buildMs;
    return {
      code: this.code,
      hostId: host?.playerId ?? '',
      visibility: this.visibility,
      members: this.members.map((m) =>
        m.bot
          ? { playerId: m.playerId, name: m.name, connected: true, bot: true as const, ...(m.bot.item && m.bot.item !== 'trap' ? { item: m.bot.item } : {}) }
          : {
              playerId: m.playerId,
              name: m.name,
              connected: m.send !== null,
              ...(m.account ? { level: m.account.level } : {}),
              ...(m.item && m.item !== 'trap' ? { item: m.item } : {}),
              ...(m.cpu && game ? { cpu: true as const, ...(m.left ? { left: true as const } : {}) } : {}),
            },
      ),
      game: this.execution ? raceViewFor(this.execution.base, viewer, true) : game && raceViewFor(game, viewer),
      execution: this.execution
        ? {
            base: raceViewFor(this.execution.base, viewer, true),
            frames: this.execution.frames,
            elapsedMs: now - this.execution.startedAt,
          }
        : null,
      phaseRemainingMs: this.phaseDeadline === null ? null : Math.max(0, this.phaseDeadline - now),
      phaseMs,
      done: [...this.done],
      stepMs: this.opts.stepMs,
      lobbyRemainingMs: this.lobbyDeadline === null ? null : Math.max(0, this.lobbyDeadline - now),
      autoStartRemainingMs: this.autoStartAt === null ? null : Math.max(0, this.autoStartAt - now),
      ...this.signaturesLeftFor(viewer),
    };
  }

  /** 受け取る人の、今日あと何試合、電子署名を選んで始められるか（アカウントで入った人だけ） */
  private signaturesLeftFor(viewer: PlayerId | null): { signaturesLeft?: number } {
    const account = this.members.find((m) => m.playerId === viewer)?.account;
    const left = account && this.hooks.signaturesLeft?.(account.userId);
    return left === undefined ? {} : { signaturesLeft: left };
  }

  private broadcast(): void {
    for (const m of this.members) m.send?.({ t: 'room', room: this.view(m.playerId) });
  }

  private find(token: string): Member | undefined {
    return this.members.find((m) => m.token === token);
  }

  // ---------- 後片付け ----------

  private scheduleEmptyCheck(): void {
    if (this.members.some((m) => m.send !== null) || this.emptyTimer) return;
    this.emptyTimer = setTimeout(() => this.dispose(), this.opts.emptyRoomMs);
  }

  /** 試合をしていない間の時間を、最初から数え直す */
  private armLobbyTimer(): void {
    this.clearLobbyTimer();
    this.lobbyDeadline = Date.now() + this.opts.lobbyMs;
    this.lobbyTimer = setTimeout(() => {
      for (const m of this.members) m.send?.({ t: 'error', code: 'room_expired' });
      this.dispose();
    }, this.opts.lobbyMs);
  }

  private clearLobbyTimer(): void {
    if (this.lobbyTimer) clearTimeout(this.lobbyTimer);
    this.lobbyTimer = null;
    this.lobbyDeadline = null;
  }

  private cancelEmptyTimer(): void {
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    this.emptyTimer = null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearPhaseTimer();
    if (this.executionTimer) clearTimeout(this.executionTimer);
    this.cancelEmptyTimer();
    this.clearLobbyTimer();
    this.clearAutoStart();
    for (const m of this.members) {
      if (m.graceTimer) clearTimeout(m.graceTimer);
      this.cancelTakeover(m);
    }
    this.members = [];
    this.onDispose(this);
  }
}
