import type { RoomView, ServerMessage } from '@delipake/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomManager } from '../src/manager.js';
import { RESIDENT_BOTS, Residents } from '../src/residents.js';
import { DEFAULT_ROOM_OPTIONS } from '../src/room.js';

const OPTS = { ...DEFAULT_ROOM_OPTIONS, introMs: 0, autoStartMs: 10_000, lobbyGraceMs: 1_000 };
const RES = { count: 6, windowMs: 30 * 60_000, waitMinMs: 5 * 60_000, waitMaxMs: 5 * 60_000, matchMinMs: 5 * 60_000, matchMaxMs: 5 * 60_000, maxRooms: 3, joinChance: 0.5, sweepMs: 10_000 };

let manager: RoomManager;
beforeEach(() => {
  vi.useFakeTimers();
  manager = new RoomManager(OPTS);
});
afterEach(() => {
  vi.useRealTimers();
});

function client() {
  const inbox: ServerMessage[] = [];
  const session = manager.connect((m) => inbox.push(m));
  const room = (): RoomView => {
    const last = [...inbox].reverse().find((m) => m.t === 'room');
    if (!last || last.t !== 'room') throw new Error('no room');
    return last.room;
  };
  return { inbox, session, room };
}

describe('常駐CPU', () => {
  it('部屋を開くと、ホストがCPUの公開ルームとして一覧に出る', () => {
    const residents = new Residents(manager, RES);
    residents.act(RESIDENT_BOTS[0]!);
    const list = manager.listPublicRooms();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ hostName: RESIDENT_BOTS[0]!.name, players: 1, cpuHost: true });
  });

  it('30分の枠で、それぞれのCPUが1回ずつ部屋を開くか入る（待っている部屋は上限まで）', () => {
    // 乱数 0.9：新しく開く（入る確率に外れる）。上限の3部屋がそろうと、あとのCPUは入る
    const residents = new Residents(manager, RES, () => 0.9);
    residents.start();
    vi.advanceTimersByTime(RES.windowMs - 1);
    // 3部屋開き、残り3人は3つ目の部屋に入って満席（4人）になり、対戦したことにして閉じた
    expect(manager.roomCount).toBe(2);
    expect(manager.residentRooms().map((r) => r.botNames.length)).toEqual([1, 1]);
    expect(residents.seatedCount).toBe(2);
    residents.stop();
  });

  it('待っている部屋があれば、確率でそこへ入る。満席になったら対戦したことにして閉じる', () => {
    let r = 0;
    const seq = [0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1];
    const residents = new Residents(manager, RES, () => seq[r++ % seq.length]!);
    residents.act(RESIDENT_BOTS[0]!);
    residents.act(RESIDENT_BOTS[1]!);
    residents.act(RESIDENT_BOTS[2]!);
    expect(manager.residentRooms()).toHaveLength(1);
    expect(manager.residentRooms()[0]!.botNames).toHaveLength(3);
    residents.act(RESIDENT_BOTS[3]!);
    expect(manager.residentRooms()).toHaveLength(0);
    expect(manager.roomCount).toBe(0);
    // 対戦したことになっている間は、次の行動をしない
    residents.act(RESIDENT_BOTS[0]!);
    expect(manager.roomCount).toBe(0);
    vi.advanceTimersByTime(RES.matchMaxMs + 1);
    residents.act(RESIDENT_BOTS[0]!);
    expect(manager.roomCount).toBe(1);
  });

  it('人が来ないまま待ち時間が過ぎた部屋は閉じる', () => {
    const residents = new Residents(manager, RES);
    residents.start();
    residents.act(RESIDENT_BOTS[0]!);
    expect(manager.roomCount).toBeGreaterThan(0);
    const code = manager.residentRooms()[0]!.code;
    vi.advanceTimersByTime(RES.waitMaxMs + RES.sweepMs);
    expect(manager.get(code)).toBeUndefined();
    residents.stop();
  });

  it('人が入ると10秒後に自動で始まり、その人がホストになる。一覧からは消える', () => {
    const residents = new Residents(manager, RES, () => 0.1);
    residents.act(RESIDENT_BOTS[0]!);
    residents.act(RESIDENT_BOTS[1]!);
    const room = manager.residentRooms()[0]!;
    const me = client();
    me.session.handle({ t: 'join', code: room.code, name: 'ひと' });
    const view = me.room();
    expect(view.game).toBeNull();
    expect(view.autoStartRemainingMs).toBe(10_000);
    expect(view.members.map((m) => !!m.bot)).toEqual([true, true, false]);
    expect(manager.residentRooms()).toHaveLength(0);
    // ホストでないので、自分では始められない
    me.session.handle({ t: 'start' });
    expect(me.room().game).toBeNull();
    // 待っている間にアイテムを選べる
    me.session.handle({ t: 'setItem', item: 'vpn' });
    vi.advanceTimersByTime(10_000);
    const started = me.room();
    expect(started.game?.phase).toBe('build');
    expect(started.hostId).toBe('P3');
    expect(started.autoStartRemainingMs).toBeNull();
    expect(manager.listPublicRooms()).toHaveLength(0);
    // 試合中は待ち時間の見回りで閉じない
    residents.sweep();
    expect(manager.get(room.code)).toBe(room);
  });

  it('始まる前に人が抜けたら、また人を待つ部屋に戻る', () => {
    const residents = new Residents(manager, RES, () => 0.1);
    residents.act(RESIDENT_BOTS[0]!);
    const room = manager.residentRooms()[0]!;
    const me = client();
    me.session.handle({ t: 'join', code: room.code, name: 'ひと' });
    me.session.handle({ t: 'leave' });
    expect(manager.get(room.code)).toBe(room);
    expect(room.residentWaiting).toBe(true);
    expect(manager.listPublicRooms()[0]).toMatchObject({ cpuHost: true, players: 1 });
    vi.advanceTimersByTime(10_000);
    expect(room.view().game).toBeNull();
  });
});
