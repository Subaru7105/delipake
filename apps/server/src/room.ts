import { randomUUID } from 'node:crypto';
import {
  applyAction,
  createStandardGame,
  currentPlayer,
  executeRound,
  type GameState,
  type PlayerId,
  type StepFrame,
} from '@delipake/core';
import {
  MAX_PLAYERS,
  MIN_PLAYERS,
  type ClientEditAction,
  type ErrorCode,
  type RoomView,
  type ServerMessage,
} from '@delipake/protocol';

export type Sender = (msg: ServerMessage) => void;

export interface RoomOptions {
  /** 1手番の制限時間。時間切れはパス。 */
  readonly turnMs: number;
  /** 実行フェーズの1歩の演出時間 */
  readonly stepMs: number;
  /** 最後の1歩の後、次ラウンドへ進むまでの余韻 */
  readonly settleMs: number;
  /** 待機中に切断したメンバーを席から外すまでの猶予 */
  readonly lobbyGraceMs: number;
  /** 全員が切断してからルームを破棄するまでの時間 */
  readonly emptyRoomMs: number;
}

export const DEFAULT_ROOM_OPTIONS: RoomOptions = {
  turnMs: 10_000,
  stepMs: 450,
  settleMs: 700,
  lobbyGraceMs: 15_000,
  emptyRoomMs: 10 * 60_000,
};

export interface Member {
  readonly token: string;
  readonly playerId: PlayerId;
  readonly name: string;
  send: Sender | null;
  graceTimer: ReturnType<typeof setTimeout> | null;
}

interface Execution {
  readonly base: GameState;
  readonly next: GameState;
  readonly frames: readonly StepFrame[];
  readonly startedAt: number;
}

export type RoomResult<T> = { ok: true; value: T } | { ok: false; error: ErrorCode; detail?: string };

const SEAT_IDS: readonly PlayerId[] = ['P1', 'P2', 'P3', 'P4'];

/**
 * 1つの対戦ルーム。ゲーム状態・手番タイマー・実行フェーズの進行について権威を持つ。
 * 通信には依存せず、メンバーごとの Sender を通じて状態を配信する。
 */
export class Room {
  private members: Member[] = [];
  private hostToken: string | null = null;
  private game: GameState | null = null;
  private execution: Execution | null = null;
  private turnDeadline: number | null = null;
  private turnTimer: ReturnType<typeof setTimeout> | null = null;
  private executionTimer: ReturnType<typeof setTimeout> | null = null;
  private emptyTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(
    readonly code: string,
    private readonly opts: RoomOptions,
    private readonly onDispose: (room: Room) => void,
  ) {}

  get memberCount(): number {
    return this.members.length;
  }

  // ---------- メンバー管理 ----------

  join(name: string, send: Sender): RoomResult<Member> {
    if (this.game) return { ok: false, error: 'game_in_progress' };
    const used = new Set(this.members.map((m) => m.playerId));
    const playerId = SEAT_IDS.slice(0, MAX_PLAYERS).find((id) => !used.has(id));
    if (!playerId) return { ok: false, error: 'room_full' };

    const member: Member = { token: randomUUID(), playerId, name, send, graceTimer: null };
    this.members.push(member);
    this.members.sort((a, b) => a.playerId.localeCompare(b.playerId));
    this.hostToken ??= member.token;
    this.cancelEmptyTimer();
    this.broadcast();
    return { ok: true, value: member };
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
    this.cancelEmptyTimer();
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
    }
    this.scheduleEmptyCheck();
    this.broadcast();
  }

  /** 明示的な退出。試合中は切断と同じ扱い（盤面上のパケットは残り、手番は時間切れでパス）。 */
  leave(token: string): void {
    const member = this.find(token);
    if (!member) return;
    if (this.game) {
      member.send = null;
      this.scheduleEmptyCheck();
      this.broadcast();
    } else {
      this.remove(token);
    }
  }

  private remove(token: string): void {
    const member = this.find(token);
    if (!member) return;
    if (member.graceTimer) clearTimeout(member.graceTimer);
    this.members = this.members.filter((m) => m !== member);
    if (this.hostToken === token) this.hostToken = this.members[0]?.token ?? null;
    if (this.members.length === 0) {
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

    this.game = createStandardGame(this.members.map((m) => m.playerId));
    this.execution = null;
    this.afterStateChange();
    return { ok: true, value: null };
  }

  action(token: string, action: ClientEditAction): RoomResult<null> {
    const member = this.find(token);
    if (!member) return { ok: false, error: 'not_in_room' };
    if (!this.game) return { ok: false, error: 'action_rejected', detail: 'not_edit_phase' };
    const result = applyAction(this.game, { ...action, player: member.playerId });
    if (!result.ok) return { ok: false, error: 'action_rejected', detail: result.error };
    this.game = result.state;
    this.afterStateChange();
    return { ok: true, value: null };
  }

  private afterStateChange(): void {
    this.clearTurnTimer();
    const game = this.game;
    if (!game) return;

    if (game.phase === 'execute') {
      this.runExecution(game);
    } else if (game.phase === 'edit') {
      this.startTurnTimer(game);
    }
    this.broadcast();
  }

  private startTurnTimer(game: GameState): void {
    const player = currentPlayer(game);
    if (!player) return;
    const key = `${game.round}-${game.turnIndex}`;
    this.turnDeadline = Date.now() + this.opts.turnMs;
    this.turnTimer = setTimeout(() => {
      const g = this.game;
      if (!g || g.phase !== 'edit' || `${g.round}-${g.turnIndex}` !== key) return;
      const result = applyAction(g, { type: 'pass', player });
      if (!result.ok) return;
      this.game = result.state;
      this.afterStateChange();
    }, this.opts.turnMs);
  }

  private clearTurnTimer(): void {
    if (this.turnTimer) clearTimeout(this.turnTimer);
    this.turnTimer = null;
    this.turnDeadline = null;
  }

  /** 実行結果はすぐに計算するが、演出が終わるまで次ラウンドへは進めない。 */
  private runExecution(game: GameState): void {
    const { state, frames } = executeRound(game);
    this.execution = { base: game, next: state, frames, startedAt: Date.now() };
    const duration = frames.length * this.opts.stepMs + this.opts.settleMs;
    this.executionTimer = setTimeout(() => {
      this.executionTimer = null;
      this.execution = null;
      this.game = state;
      this.afterStateChange();
    }, duration);
  }

  // ---------- 配信 ----------

  view(): RoomView {
    const host = this.members.find((m) => m.token === this.hostToken);
    const now = Date.now();
    return {
      code: this.code,
      hostId: host?.playerId ?? '',
      members: this.members.map((m) => ({ playerId: m.playerId, name: m.name, connected: m.send !== null })),
      game: this.execution ? this.execution.base : this.game,
      execution: this.execution
        ? { base: this.execution.base, frames: this.execution.frames, elapsedMs: now - this.execution.startedAt }
        : null,
      turnRemainingMs: this.turnDeadline === null ? null : Math.max(0, this.turnDeadline - now),
      turnMs: this.opts.turnMs,
      stepMs: this.opts.stepMs,
    };
  }

  private broadcast(): void {
    const msg: ServerMessage = { t: 'room', room: this.view() };
    for (const m of this.members) m.send?.(msg);
  }

  private find(token: string): Member | undefined {
    return this.members.find((m) => m.token === token);
  }

  // ---------- 後片付け ----------

  private scheduleEmptyCheck(): void {
    if (this.members.some((m) => m.send !== null) || this.emptyTimer) return;
    this.emptyTimer = setTimeout(() => this.dispose(), this.opts.emptyRoomMs);
  }

  private cancelEmptyTimer(): void {
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    this.emptyTimer = null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearTurnTimer();
    if (this.executionTimer) clearTimeout(this.executionTimer);
    this.cancelEmptyTimer();
    for (const m of this.members) if (m.graceTimer) clearTimeout(m.graceTimer);
    this.members = [];
    this.onDispose(this);
  }
}
