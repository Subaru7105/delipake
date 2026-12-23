import { randomInt } from 'node:crypto';
import {
  CPU_BONUS_XP,
  MAX_LISTED_ROOMS,
  ONLINE_ITEM_LIMIT_ON,
  ONLINE_SIGNATURES_PER_DAY,
  levelOf,
  xpForRank,
  type ClientMessage,
  type MatchReward,
  type PublicRoomView,
  type RoomVisibility,
  type ServerMessage,
} from '@delipake/protocol';
import { WindowLimiter } from './limits.js';
import { DEFAULT_ROOM_OPTIONS, Room, type BotProfile, type FinishEntry, type RoomOptions, type Sender } from './room.js';
import type { StoredUser, UserStore } from './store.js';
import { normalizeCode, normalizeName } from './validate.js';

/** 読み間違えやすい文字（0/O, 1/I/L）を除いたルームコード用の文字 */
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 4;

export interface ManagerLimits {
  /** サーバー全体で同時に持てるルームの数 */
  readonly maxRooms: number;
  /** 1つの接続元（IP アドレス）が roomWindowMs のあいだに作れるルームの数 */
  readonly roomsPerClient: number;
  readonly roomWindowMs: number;
  /** オンライン対戦で、電子署名・VPN を選んで始められる1日の試合数（アカウントごと）。null なら制限なし（ゲストも選べる） */
  readonly itemsPerDay: number | null;
}

export const DEFAULT_LIMITS: ManagerLimits = {
  maxRooms: 500,
  roomsPerClient: 5,
  roomWindowMs: 60_000,
  itemsPerDay: ONLINE_ITEM_LIMIT_ON ? ONLINE_SIGNATURES_PER_DAY : null,
};

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly limits: ManagerLimits;
  private readonly creations: WindowLimiter;
  /** ルームが閉じたときに知らせる相手（常駐CPUの係） */
  private readonly disposeListeners = new Set<(room: Room) => void>();

  constructor(
    private readonly opts: RoomOptions = DEFAULT_ROOM_OPTIONS,
    limits: Partial<ManagerLimits> = {},
    now: () => number = Date.now,
    /** アカウントの保存先。なければアカウントなし（名前だけで遊び、経験値はたまらない） */
    readonly store: UserStore | null = null,
  ) {
    this.limits = { ...DEFAULT_LIMITS, ...limits };
    this.creations = new WindowLimiter(this.limits.roomsPerClient, this.limits.roomWindowMs, now);
  }

  get roomCount(): number {
    return this.rooms.size;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(normalizeCode(code));
  }

  /** 常駐CPUが開いて、まだ人のいない待機中の部屋（古い順） */
  residentRooms(): Room[] {
    return [...this.rooms.values()].filter((r) => r.residentWaiting);
  }

  /** 公開ルームの一覧（待機中で空きのあるもの。新しく作られた順に、上限まで） */
  listPublicRooms(): PublicRoomView[] {
    const out: PublicRoomView[] = [];
    for (const room of [...this.rooms.values()].reverse()) {
      const summary = room.publicSummary;
      if (summary) out.push(summary);
      if (out.length >= MAX_LISTED_ROOMS) break;
    }
    return out;
  }

  /** ルームが閉じたら呼んでもらう。やめるときは返した関数を呼ぶ */
  onRoomDisposed(listener: (room: Room) => void): () => void {
    this.disposeListeners.add(listener);
    return () => this.disposeListeners.delete(listener);
  }

  /** 常駐CPUが部屋を開く（接続元ごとの作成の上限は数えない）。サーバーが満杯なら null */
  createResidentRoom(bot: BotProfile): Room | null {
    if (this.rooms.size >= this.limits.maxRooms) return null;
    const room = this.newRoom('public');
    room.openAsResident(bot);
    return room;
  }

  /** ルームを作る。サーバーが満杯か、その接続元が作りすぎていれば null */
  createRoom(client = '', visibility: RoomVisibility = 'private'): Room | null {
    if (this.rooms.size >= this.limits.maxRooms) return null;
    if (!this.creations.take(client)) return null;
    return this.newRoom(visibility);
  }

  private newRoom(visibility: RoomVisibility): Room {
    let code: string;
    do {
      code = Array.from({ length: CODE_LENGTH }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
    } while (this.rooms.has(code));
    const store = this.store;
    const perDay = this.limits.itemsPerDay;
    const room = new Room(
      code,
      this.opts,
      (r) => {
        this.rooms.delete(r.code);
        for (const listener of this.disposeListeners) listener(r);
      },
      {
        onFinish: (entries) => this.reward(entries),
        onMatchEnd: () => store?.countMatch(),
        onItemResults: (mode, results) => {
          for (const r of results) store?.countItem(mode, r.item, r.players, r.won);
        },
        ...(store && perDay !== null
          ? {
              signaturesLeft: (userId: number) => store.signaturesLeft(userId, perDay),
              useSignature: (userId: number) => store.useSignature(userId, perDay),
            }
          : {}),
      },
    );
    room.initVisibility(visibility);
    this.rooms.set(code, room);
    return room;
  }

  /** 試合の順位で経験値を足し、もらった分とレベルの変化を返す */
  private reward(entries: readonly FinishEntry[]): ReadonlyMap<number, MatchReward> {
    const out = new Map<number, MatchReward>();
    const store = this.store;
    if (!store) return out;
    for (const e of entries) {
      if (e.skip) {
        // 経験値の対象にならなかった人には、記録せず0と理由だけを知らせる
        const user = store.byId(e.userId);
        if (!user) continue;
        const level = levelOf(user.profile.xp).level;
        out.set(e.userId, { rank: e.rank, gained: 0, xp: user.profile.xp, levelBefore: level, levelAfter: level, note: e.skip });
        continue;
      }
      if (e.cpu) {
        // 自分とCPUだけの試合：CPU対戦と同じ量（対戦数・1位の回数には数えない）
        const claimed = store.claimCpuBonus(e.userId, CPU_BONUS_XP);
        if (!claimed) continue;
        out.set(e.userId, {
          kind: 'cpu',
          rank: e.rank,
          gained: claimed.gained,
          xp: claimed.after.profile.xp,
          levelBefore: levelOf(claimed.before.profile.xp).level,
          levelAfter: levelOf(claimed.after.profile.xp).level,
        });
        continue;
      }
      const result = store.addResult(e.userId, xpForRank(e.rank, e.players), e.rank === 1);
      if (!result) continue;
      out.set(e.userId, {
        rank: e.rank,
        gained: result.gained,
        xp: result.after.profile.xp,
        levelBefore: levelOf(result.before.profile.xp).level,
        levelAfter: levelOf(result.after.profile.xp).level,
        ...(result.note ? { note: result.note } : {}),
      });
    }
    return out;
  }

  /** 1本の接続（WebSocket など）を表すセッションを作る。client は接続元（IP アドレスなど）で、作成の上限を数える単位 */
  connect(send: Sender, client = ''): Session {
    return new Session(this, send, client);
  }
}

/**
 * 1接続ぶんの状態。受信メッセージをルーム操作に振り分ける。
 * 通信ライブラリに依存しないので、テストでは直接メッセージを流し込める。
 */
export class Session {
  private room: Room | null = null;
  private token: string | null = null;
  /** auth で名乗ったアカウント（なければゲスト） */
  private user: StoredUser | null = null;

  constructor(
    private readonly manager: RoomManager,
    private readonly send: Sender,
    private readonly client: string,
  ) {}

  handle(msg: ClientMessage): void {
    switch (msg.t) {
      case 'auth': {
        const user = this.manager.store?.byToken(msg.token) ?? null;
        if (!user) return this.error('unauthorized');
        this.user = user;
        return;
      }
      case 'create': {
        const seat = this.seat(msg.name);
        if (!seat) return this.error('invalid_name');
        const room = this.manager.createRoom(this.client, msg.visibility === 'public' ? 'public' : 'private');
        if (!room) return this.error('too_many_rooms');
        this.enter(room, room.join(seat.name, this.send, seat.account));
        return;
      }
      case 'join': {
        const seat = this.seat(msg.name);
        if (!seat) return this.error('invalid_name');
        const room = this.manager.get(msg.code);
        if (!room) return this.error('room_not_found');
        this.enter(room, room.join(seat.name, this.send, seat.account));
        return;
      }
      case 'resume': {
        const room = this.manager.get(msg.code);
        if (!room) return this.error('session_expired');
        this.enter(room, room.resume(msg.token, this.send));
        return;
      }
      case 'start': {
        if (!this.room || !this.token) return this.error('not_in_room');
        const r = this.room.start(this.token);
        if (!r.ok) this.error(r.error, r.detail);
        return;
      }
      case 'listRooms': {
        this.send({ t: 'rooms', rooms: this.manager.listPublicRooms() });
        return;
      }
      case 'setVisibility': {
        if (!this.room || !this.token) return this.error('not_in_room');
        const r = this.room.setVisibility(this.token, msg.visibility);
        if (!r.ok) this.error(r.error, r.detail);
        return;
      }
      case 'addBot': {
        if (!this.room || !this.token) return this.error('not_in_room');
        const r = this.room.addBot(this.token);
        if (!r.ok) this.error(r.error, r.detail);
        return;
      }
      case 'setItem': {
        if (!this.room || !this.token) return this.error('not_in_room');
        const r = this.room.setItem(this.token, msg.item);
        if (!r.ok) this.error(r.error, r.detail);
        return;
      }
      case 'removeBot': {
        if (!this.room || !this.token) return this.error('not_in_room');
        const r = this.room.removeBot(this.token, msg.playerId);
        if (!r.ok) this.error(r.error, r.detail);
        return;
      }
      case 'action': {
        if (!this.room || !this.token) return this.error('not_in_room');
        const r = this.room.action(this.token, msg.action);
        if (!r.ok) this.error(r.error, r.detail);
        return;
      }
      case 'leave': {
        if (this.room && this.token) this.room.leave(this.token);
        this.room = null;
        this.token = null;
        this.send({ t: 'left' });
        return;
      }
    }
  }

  /**
   * 席に座るときの名前とアカウント。アカウントで名乗っていれば、その最新の名前とレベル（プロフィールで名前を変えていても反映する）。
   * ゲストなら送られてきた名前
   */
  private seat(fallbackName: string): { name: string; account?: { userId: number; level: number } } | null {
    const user = this.user && this.manager.store?.byId(this.user.id);
    if (user) return { name: user.profile.name, account: { userId: user.id, level: levelOf(user.profile.xp).level } };
    const name = normalizeName(fallbackName);
    return name ? { name } : null;
  }

  /** 接続が切れたとき */
  close(): void {
    this.detach();
  }

  private enter(room: Room, result: ReturnType<Room['join']>): void {
    if (!result.ok) {
      this.error(result.error, result.detail);
      return;
    }
    // 新しいルームに入れた場合だけ、それまでのルームから抜ける
    const same = this.room === room && this.token === result.value.token;
    if (!same) this.detach();
    this.room = room;
    this.token = result.value.token;
    this.send({ t: 'welcome', code: room.code, token: result.value.token, playerId: result.value.playerId });
    // welcome の後に最新状態を確実に届ける
    this.send({ t: 'room', room: room.view(result.value.playerId) });
  }

  private detach(): void {
    if (this.room && this.token) this.room.detach(this.token, this.send);
    this.room = null;
    this.token = null;
  }

  private error(code: Extract<ServerMessage, { t: 'error' }>['code'], detail?: string): void {
    this.send(detail === undefined ? { t: 'error', code } : { t: 'error', code, detail });
  }
}
