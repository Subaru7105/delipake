import { randomInt } from 'node:crypto';
import type { ClientMessage, ServerMessage } from '@delipake/protocol';
import { DEFAULT_ROOM_OPTIONS, Room, type RoomOptions, type Sender } from './room.js';
import { normalizeCode, normalizeName } from './validate.js';

/** 読み間違えやすい文字（0/O, 1/I/L）を除いたルームコード用の文字 */
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 4;

export class RoomManager {
  private readonly rooms = new Map<string, Room>();

  constructor(private readonly opts: RoomOptions = DEFAULT_ROOM_OPTIONS) {}

  get roomCount(): number {
    return this.rooms.size;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(normalizeCode(code));
  }

  createRoom(): Room {
    let code: string;
    do {
      code = Array.from({ length: CODE_LENGTH }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('');
    } while (this.rooms.has(code));
    const room = new Room(code, this.opts, (r) => this.rooms.delete(r.code));
    this.rooms.set(code, room);
    return room;
  }

  /** 1本の接続（WebSocket など）を表すセッションを作る */
  connect(send: Sender): Session {
    return new Session(this, send);
  }
}

/**
 * 1接続ぶんの状態。受信メッセージをルーム操作に振り分ける。
 * 通信ライブラリに依存しないので、テストでは直接メッセージを流し込める。
 */
export class Session {
  private room: Room | null = null;
  private token: string | null = null;

  constructor(
    private readonly manager: RoomManager,
    private readonly send: Sender,
  ) {}

  handle(msg: ClientMessage): void {
    switch (msg.t) {
      case 'create': {
        const name = normalizeName(msg.name);
        if (!name) return this.error('invalid_name');
        const room = this.manager.createRoom();
        this.enter(room, room.join(name, this.send));
        return;
      }
      case 'join': {
        const name = normalizeName(msg.name);
        if (!name) return this.error('invalid_name');
        const room = this.manager.get(msg.code);
        if (!room) return this.error('room_not_found');
        this.enter(room, room.join(name, this.send));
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
      case 'course': {
        if (!this.room || !this.token) return this.error('not_in_room');
        const r = this.room.setCourse(this.token, msg.course);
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
