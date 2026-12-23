import type { RoomManager } from './manager.js';
import type { BotProfile, Room } from './room.js';

/**
 * 常駐CPU：オンラインがさみしくないように、決まった顔ぶれのCPUが、それぞれ windowMs（30分）に1回、
 * ランダムな時刻に公開の部屋を開くか、ほかの常駐CPUの部屋に入る。
 * - 人が入ると、少し待って自動で試合が始まる（Room の autoStart）。
 * - 人が来ないまま待ち時間が過ぎたら、CPUどうしで対戦したことにして部屋を閉じる（サーバーで試合は動かさない）。
 *   CPUが2人以上いれば、しばらく「対戦中」として次の行動をしない。
 * 常駐CPUは席でも一覧でも「CPU」と表示される（人のふりはしない）。
 */
export const RESIDENT_BOTS: readonly BotProfile[] = [
  { name: 'ミカン箱', aggression: 0.35, caution: 0.6 },
  { name: 'プチプチ', aggression: 0.2, caution: 0.9, item: 'signature' },
  { name: 'テープ丸', aggression: 0.5, caution: 0.4 },
  { name: 'ハンコ', aggression: 0.3, caution: 0.7, item: 'vpn' },
  { name: 'ルータ', aggression: 0.4, caution: 0.5 },
  { name: 'クッション', aggression: 0.15, caution: 0.8, item: 'signature' },
  { name: 'ラベル', aggression: 0.45, caution: 0.5, item: 'vpn' },
  { name: 'ポスト', aggression: 0.3, caution: 0.6 },
  { name: 'ゆうびん', aggression: 0.25, caution: 0.7 },
  { name: 'ダンボ', aggression: 0.4, caution: 0.6 },
];

export interface ResidentOptions {
  /** 常駐CPUの数（RESIDENT_BOTS の先頭から） */
  readonly count: number;
  /** この時間ごとに、1人1回ずつ行動する */
  readonly windowMs: number;
  /** 部屋を開いてから、人を待つ時間（この間のランダム） */
  readonly waitMinMs: number;
  readonly waitMaxMs: number;
  /** CPUだけで対戦したことにしている間、次の行動をしない時間（この間のランダム） */
  readonly matchMinMs: number;
  readonly matchMaxMs: number;
  /** 人を待っている常駐CPUの部屋の上限 */
  readonly maxRooms: number;
  /** 待っている部屋があるとき、新しく開かずにそこへ入る確率 */
  readonly joinChance: number;
  /** 待ち時間が過ぎた部屋を見回る間隔 */
  readonly sweepMs: number;
}

export const DEFAULT_RESIDENT_OPTIONS: ResidentOptions = {
  count: 8,
  windowMs: 30 * 60_000,
  waitMinMs: 4 * 60_000,
  waitMaxMs: 9 * 60_000,
  matchMinMs: 4 * 60_000,
  matchMaxMs: 7 * 60_000,
  maxRooms: 3,
  joinChance: 0.5,
  sweepMs: 15_000,
};

export class Residents {
  private readonly opts: ResidentOptions;
  private readonly bots: readonly BotProfile[];
  /** 部屋に座っているCPU（名前 → ルームコード） */
  private readonly seated = new Map<string, string>();
  /** CPUどうしで対戦したことにしている間（名前 → この時刻まで） */
  private readonly busyUntil = new Map<string, number>();
  /** 部屋が人を待つ期限（ルームコード → 時刻） */
  private readonly waitUntil = new Map<string, number>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private intervals: ReturnType<typeof setInterval>[] = [];
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly manager: RoomManager,
    opts: Partial<ResidentOptions> = {},
    private readonly rand: () => number = Math.random,
    private readonly now: () => number = Date.now,
  ) {
    this.opts = { ...DEFAULT_RESIDENT_OPTIONS, ...opts };
    this.bots = RESIDENT_BOTS.slice(0, Math.max(0, Math.min(this.opts.count, RESIDENT_BOTS.length)));
    // 部屋が閉じたら（人が抜けた・対戦したことにした）、座っていたCPUを空ける
    this.unsubscribe = this.manager.onRoomDisposed((room) => this.release(room.code));
  }

  start(): void {
    if (this.intervals.length > 0 || this.bots.length === 0) return;
    this.planWindow();
    this.intervals = [
      setInterval(() => this.planWindow(), this.opts.windowMs),
      setInterval(() => this.sweep(), this.opts.sweepMs),
    ];
    for (const t of this.intervals) t.unref?.();
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    for (const t of this.intervals) clearInterval(t);
    this.intervals = [];
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  /** この時間枠で、それぞれのCPUが行動する時刻を決める */
  private planWindow(): void {
    for (const bot of this.bots) {
      const t = setTimeout(() => {
        this.timers.delete(t);
        this.act(bot);
      }, Math.floor(this.rand() * this.opts.windowMs));
      t.unref?.();
      this.timers.add(t);
    }
  }

  /** 部屋を開くか、待っている部屋に入る（もう座っている・対戦中なら、この枠は何もしない） */
  act(bot: BotProfile): void {
    if (this.seated.has(bot.name) || (this.busyUntil.get(bot.name) ?? 0) > this.now()) return;
    const waiting = this.manager.residentRooms();
    const open = waiting.filter((r) => !r.isFull);
    if (open.length > 0 && (waiting.length >= this.opts.maxRooms || this.rand() < this.opts.joinChance)) {
      const room = open[Math.floor(this.rand() * open.length)]!;
      if (room.joinAsResident(bot)) {
        this.seated.set(bot.name, room.code);
        if (room.isFull) this.finish(room);
      }
      return;
    }
    if (waiting.length >= this.opts.maxRooms) return;
    const room = this.manager.createResidentRoom(bot);
    if (!room) return;
    this.seated.set(bot.name, room.code);
    this.waitUntil.set(room.code, this.now() + this.between(this.opts.waitMinMs, this.opts.waitMaxMs));
  }

  /** 人を待つ期限が過ぎた部屋を閉じる */
  sweep(): void {
    const now = this.now();
    for (const room of this.manager.residentRooms()) {
      if (now >= (this.waitUntil.get(room.code) ?? 0)) this.finish(room);
    }
  }

  /** 人が来ないまま始める：CPUが2人以上なら、対戦したことにしてしばらく休ませ、部屋を閉じる */
  private finish(room: Room): void {
    if (!room.residentWaiting) return;
    const names = room.botNames;
    if (names.length >= 2) {
      const until = this.now() + this.between(this.opts.matchMinMs, this.opts.matchMaxMs);
      for (const name of names) this.busyUntil.set(name, until);
    }
    room.dispose();
  }

  private release(code: string): void {
    for (const [name, c] of this.seated) if (c === code) this.seated.delete(name);
    this.waitUntil.delete(code);
  }

  private between(min: number, max: number): number {
    return min + Math.floor(this.rand() * Math.max(0, max - min));
  }

  /** テスト・確認用：いま部屋に座っているCPUの数 */
  get seatedCount(): number {
    return this.seated.size;
  }
}
