import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { decideRaceBuild, decideRaceRoute, isFinished, packetOf } from '@delipake/core';
import { CPU_BONUS_XP, ONLINE_SIGNATURES_PER_DAY, dailyXp, jstDay, levelOf, xpForRank, xpToNextLevel, type AccountProfile, type AccountSession, type RoomView, type ServerMessage } from '@delipake/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomManager, type Session } from '../src/manager.js';
import { DEFAULT_ROOM_OPTIONS } from '../src/room.js';
import { createGameServer } from '../src/server.js';
import { normalizeTransferCode, UserStore } from '../src/store.js';

const OPTS = { ...DEFAULT_ROOM_OPTIONS, buildMs: 10_000, routeMs: 5_000, stepMs: 100, introMs: 0, settleMs: 100, lobbyGraceMs: 5_000, emptyRoomMs: 60_000, takeoverMs: 2_000 };

describe('経験値とレベル', () => {
  it('順位と人数で経験値が決まる（同着は上の順位の値）', () => {
    expect([1, 2, 3, 4].map((r) => xpForRank(r, 4))).toEqual([30, 20, 15, 10]);
    expect([1, 2].map((r) => xpForRank(r, 2))).toEqual([20, 10]);
  });

  it('レベルは1から始まり、必要な経験値は25ずつ増える', () => {
    expect(levelOf(0)).toEqual({ level: 1, into: 0, need: 50 });
    expect(levelOf(49).level).toBe(1);
    expect(levelOf(50)).toEqual({ level: 2, into: 0, need: 75 });
    expect(levelOf(50 + 75 + 10)).toEqual({ level: 3, into: 10, need: 100 });
    expect(xpToNextLevel(4)).toBe(125);
  });
});

describe('UserStore', () => {
  let now = 1_000_000;
  let store: UserStore;
  beforeEach(() => {
    now = 1_000_000;
    store = new UserStore(':memory:', () => now);
  });
  afterEach(() => store.close());

  it('アカウントを作ると、名前・8桁のID・引継ぎコードが付き、鍵で見つかる', () => {
    const { token, profile } = store.create();
    expect(profile.userId).toMatch(/^\d{8}$/);
    expect(profile.name.length).toBeGreaterThan(0);
    expect(profile.transferCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(profile).toMatchObject({ xp: 0, games: 0, wins: 0 });
    expect(store.byToken(token)?.profile.userId).toBe(profile.userId);
    expect(store.byToken('wrong')).toBeNull();
  });

  it('引継ぎコードで移すと、鍵とコードが新しくなり、前の端末の鍵は使えなくなる', () => {
    const old = store.create();
    const moved = store.redeemTransfer(old.profile.transferCode.toLowerCase().replace(/-/g, ' '))!;
    expect(moved.profile.userId).toBe(old.profile.userId);
    expect(moved.token).not.toBe(old.token);
    expect(moved.profile.transferCode).not.toBe(old.profile.transferCode);
    expect(store.byToken(old.token)).toBeNull();
    expect(store.byToken(moved.token)?.profile.userId).toBe(old.profile.userId);
    // 使ったコードは、もう使えない
    expect(store.redeemTransfer(old.profile.transferCode)).toBeNull();
  });

  it('引継ぎコードの入力は、空白・ハイフン・小文字を許し、12文字でなければ受け付けない', () => {
    expect(normalizeTransferCode('abcd efgh-jkmn')).toBe('ABCD-EFGH-JKMN');
    expect(normalizeTransferCode('ABCD-EFGH')).toBeNull();
  });

  it('試合の結果で経験値・対戦数・1位の回数が増える', () => {
    const { token } = store.create();
    const id = store.byToken(token)!.id;
    store.addResult(id, 30, true);
    const result = store.addResult(id, 10, false)!;
    expect(result.after.profile).toMatchObject({ xp: 40, games: 2, wins: 1 });
    expect(result.gained).toBe(10);
  });

  it('CPU対戦の経験値は何回でも受け取れる。対戦数・1位の回数には数えない', () => {
    const { token } = store.create();
    const id = store.byToken(token)!.id;
    const first = store.claimCpuBonus(id, 15)!;
    expect(first).toMatchObject({ gained: 15 });
    expect(first.after.profile).toMatchObject({ xp: 15, games: 0, wins: 0 });
    const again = store.claimCpuBonus(id, 15)!;
    expect(again).toMatchObject({ gained: 15 });
    expect(again.after.profile).toMatchObject({ xp: 30, games: 0, wins: 0 });
    expect(store.claimCpuBonus(999, 15)).toBeNull();
  });

  it('電子署名を選んで始められるのは、日本時間の1日に決まった試合数まで。日付が変わると戻る', () => {
    now = 14 * 3600_000 - 60_000;
    const id = store.byToken(store.create().token)!.id;
    expect(store.signaturesLeft(id, 3)).toBe(3);
    expect([1, 2, 3, 4].map(() => store.useSignature(id, 3))).toEqual([true, true, true, false]);
    expect(store.signaturesLeft(id, 3)).toBe(0);
    now += 2 * 3600_000;
    expect(store.signaturesLeft(id, 3)).toBe(3);
    expect(store.useSignature(id, 3)).toBe(true);
    expect(store.signaturesLeft(id, 3)).toBe(2);
    expect(store.signaturesLeft(999, 3)).toBe(0);
  });

  it('1日（日本時間）に経験値が満額付くのは10試合まで、20試合までは半分、その先は0。日付が変わると戻る', () => {
    // 日本時間の 2026-12-20 0:00 の少し後から始める
    now = Date.parse('2026-12-19T15:00:00Z') + 1000;
    const { token } = store.create();
    const id = store.byToken(token)!.id;
    const results = Array.from({ length: 22 }, () => store.addResult(id, 25, true)!);
    expect(results.slice(0, 10).every((r) => r.gained === 25 && r.note === undefined)).toBe(true);
    expect(results.slice(10, 20).every((r) => r.gained === 12 && r.note === 'half')).toBe(true);
    expect(results.slice(20).every((r) => r.gained === 0 && r.note === 'capped')).toBe(true);
    // 試合数・1位の回数は上限のあとも数える
    expect(results.at(-1)!.after.profile).toMatchObject({ games: 22, wins: 22, xp: 25 * 10 + 12 * 10 });
    // 日本時間の0時を過ぎると、満額に戻る
    now = Date.parse('2026-12-20T15:00:00Z');
    expect(store.addResult(id, 25, false)).toMatchObject({ gained: 25 });
    expect(dailyXp(30, 9)).toEqual({ gained: 30 });
    expect(dailyXp(15, 10)).toEqual({ gained: 7, note: 'half' });
    expect(jstDay(Date.parse('2026-12-20T14:59:59Z'))).toBe('2026-12-20');
    expect(jstDay(Date.parse('2026-12-20T15:00:00Z'))).toBe('2026-12-21');
  });

  it('1日の上限の欄がない古いデータベースを開くと、データを残したまま欄を足す', () => {
    const dir = mkdtempSync(join(tmpdir(), 'delipake-'));
    const path = join(dir, 'old.db');
    const old = new Database(path);
    old.exec(`CREATE TABLE users (
      id INTEGER PRIMARY KEY, public_id TEXT NOT NULL UNIQUE, token_hash TEXT NOT NULL UNIQUE, transfer_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL, xp INTEGER NOT NULL DEFAULT 0, games INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL)`);
    old.prepare("INSERT INTO users (public_id, token_hash, transfer_code, name, xp, games, created_at, last_seen) VALUES ('12345678', 'h', 'AAAA-BBBB-CCCC', 'まえの人', 70, 3, 0, 0)").run();
    old.close();
    const upgraded = new UserStore(path, () => now);
    try {
      expect(upgraded.addResult(1, 20, true)).toMatchObject({ gained: 20, after: { profile: { name: 'まえの人', xp: 90, games: 4 } } });
      // 日ごとの記録の表もでき、今あるアカウントの「作った日・最後に来た日」（どちらも 1970-01-01）が入る
      expect(upgraded.daily(1)[0]).toEqual({ day: '1970-01-01', active: 1, newUsers: 1, matches: 0 });
    } finally {
      upgraded.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('日ごと（日本時間）に、来た人数・新しいアカウント・オンライン対戦の数を数える。記録のない日も0で返す', () => {
    now = Date.parse('2026-12-18T03:00:00Z'); // 日本時間 12/18 12:00
    const a = store.create();
    store.countMatch();
    now = Date.parse('2026-12-20T14:00:00Z'); // 日本時間 12/20 23:00
    store.byToken(a.token);
    store.byToken(a.token); // 同じ日に何度来ても1人
    const b = store.create();
    store.countMatch();
    store.countMatch();
    now = Date.parse('2026-12-20T15:30:00Z'); // 日本時間 12/21 0:30
    store.byToken(b.token);
    expect(store.daily(4)).toEqual([
      { day: '2026-12-18', active: 1, newUsers: 1, matches: 1 },
      { day: '2026-12-19', active: 0, newUsers: 0, matches: 0 },
      { day: '2026-12-20', active: 2, newUsers: 1, matches: 2 },
      { day: '2026-12-21', active: 1, newUsers: 0, matches: 0 },
    ]);
  });

  it('アクティブユーザー数は、最後に来た日時で数える', () => {
    const a = store.create();
    store.create();
    now += 3 * 24 * 60 * 60 * 1000;
    store.byToken(a.token);
    expect(store.stats()).toEqual({ users: 2, day: 1, week: 2, month: 2 });
  });
});

/** テスト用のクライアント（受信メッセージを記録する） */
class Client {
  readonly inbox: ServerMessage[] = [];
  readonly session: Session;
  constructor(manager: RoomManager) {
    this.session = manager.connect((msg) => {
      this.inbox.push(msg);
    });
  }
  get room(): RoomView {
    const last = [...this.inbox].reverse().find((m) => m.t === 'room');
    if (!last || last.t !== 'room') throw new Error('no room message');
    return last.room;
  }
  get rewards() {
    return this.inbox.flatMap((m) => (m.t === 'reward' ? [m.reward] : []));
  }
}

describe('オンライン対戦の経験値', () => {
  let store: UserStore;
  let manager: RoomManager;
  beforeEach(() => {
    vi.useFakeTimers();
    // 盤面の乱数の種（Math.random で決まる）を固定して、試合の流れを毎回同じにする
    vi.spyOn(Math, 'random').mockReturnValue(0.42);
    store = new UserStore(':memory:');
    manager = new RoomManager(OPTS, {}, Date.now, store);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    store.close();
  });

  /** その席として、ボットの考え方で今のフェーズを操作して終える（idle なら何もせず終えるだけ） */
  function act(c: Client, seat: string, idle = false) {
    const g = c.room.game!;
    if (!idle && g.phase === 'build') {
      const b = decideRaceBuild(g, seat, { aggression: 0, caution: 0 });
      c.session.handle({ t: 'action', action: { type: 'build', adds: b.adds } });
    } else if (!idle && g.phase === 'route') {
      c.session.handle({ t: 'action', action: { type: 'route', route: decideRaceRoute(g, seat) } });
    }
    c.session.handle({ t: 'action', action: { type: 'done' } });
  }

  /**
   * アカウントで名乗る人（token あり）とゲスト（token なし）でルームを作り、最後のターンまで進める。
   * 全員ボットの考え方で操作する（idle の席は何もしない）
   */
  function playMatch(tokens: (string | null)[], leaveIndex?: number, idle: number[] = []) {
    const clients = tokens.map(() => new Client(manager));
    clients.forEach((c, i) => {
      if (tokens[i]) c.session.handle({ t: 'auth', token: tokens[i]! });
    });
    clients[0]!.session.handle({ t: 'create', name: 'ホスト' });
    const code = clients[0]!.room.code;
    clients.slice(1).forEach((c, i) => c.session.handle({ t: 'join', code, name: `ゲスト${i + 1}` }));
    clients[0]!.session.handle({ t: 'start' });
    if (leaveIndex !== undefined) clients[leaveIndex]!.session.handle({ t: 'leave' });
    const host = clients[0]!;
    for (let i = 0; i < 200 && host.room.game?.phase !== 'finished'; i++) {
      if (host.room.execution) vi.advanceTimersByTime(OPTS.settleMs + 3_000);
      else {
        let acted = false;
        clients.forEach((c, i) => {
          if (i === leaveIndex) return;
          const g = c.room.game!;
          if (g.phase !== 'build' && g.phase !== 'route') return;
          const pk = g.packets.find((p) => p.player === `P${i + 1}`);
          if (pk && isFinished(pk, g)) return;
          act(c, `P${i + 1}`, idle.includes(i));
          acted = true;
        });
        // 操作できる人がいなければ（全員ゴールして、残りはCPUだけ）、時間を進める
        if (!acted) vi.advanceTimersByTime(1_000);
      }
    }
    vi.advanceTimersByTime(10_000);
    expect(host.room.game?.phase).toBe('finished');
    return clients;
  }

  it('アカウントの名前とレベルで席に座る', () => {
    const a = store.create();
    const c = new Client(manager);
    c.session.handle({ t: 'auth', token: a.token });
    c.session.handle({ t: 'create', name: '送った名前は使わない' });
    expect(c.room.members[0]).toMatchObject({ name: a.profile.name, level: 1 });
  });

  it('アイテムの回数は制限なし：ゲストも電子署名・VPN で始められ、今日の残りは送らない', () => {
    const a = store.create();
    const host = new Client(manager);
    host.session.handle({ t: 'auth', token: a.token });
    host.session.handle({ t: 'create', name: 'x' });
    const guest = new Client(manager);
    guest.session.handle({ t: 'join', code: host.room.code, name: 'ゲスト' });
    expect(host.room.signaturesLeft).toBeUndefined();
    host.session.handle({ t: 'setItem', item: 'vpn' });
    guest.session.handle({ t: 'setItem', item: 'signature' });
    host.session.handle({ t: 'start' });
    expect(host.room.game!.vpnUsers).toEqual(['P1']);
    expect(host.room.game!.signers).toEqual(['P2']);
    expect(store.signaturesLeft(store.byToken(a.token)!.id, ONLINE_SIGNATURES_PER_DAY)).toBe(ONLINE_SIGNATURES_PER_DAY);
  });

  it('回数を付けたとき：電子署名は誰でも選んでおけるが、試合で使えるのはアカウントの人だけで、始めると今日の残りが1つ減る', () => {
    manager = new RoomManager(OPTS, { itemsPerDay: ONLINE_SIGNATURES_PER_DAY }, Date.now, store);
    const a = store.create();
    const host = new Client(manager);
    host.session.handle({ t: 'auth', token: a.token });
    host.session.handle({ t: 'create', name: 'x' });
    const code = host.room.code;
    const guest = new Client(manager);
    guest.session.handle({ t: 'join', code, name: 'ゲスト' });
    expect(host.room.signaturesLeft).toBe(ONLINE_SIGNATURES_PER_DAY);
    expect(guest.room.signaturesLeft).toBeUndefined();

    // どちらも選んでおけて、全員に見える
    guest.session.handle({ t: 'setItem', item: 'signature' });
    host.session.handle({ t: 'setItem', item: 'signature' });
    expect(guest.room.members[0]).toMatchObject({ item: 'signature' });
    expect(host.room.members.map((m) => m.item ?? 'trap')).toEqual(['signature', 'signature']);

    // 始めると、ゲストは検問に戻る
    host.session.handle({ t: 'start' });
    expect(host.room.game!.signers).toEqual(['P1']);
    expect(guest.room.game!.signatures).toEqual(['P1']);
    expect(guest.room.members[1]!.item).toBeUndefined();
    expect(host.room.signaturesLeft).toBe(ONLINE_SIGNATURES_PER_DAY - 1);
    // 試合中は選び直せない
    host.session.handle({ t: 'setItem', item: 'trap' });
    expect(host.inbox.at(-1)).toEqual({ t: 'error', code: 'game_in_progress' });
  });

  it('CPUのクラフトは電子署名、ガムテは VPN で試合に出る', () => {
    const a = store.create();
    const host = new Client(manager);
    host.session.handle({ t: 'auth', token: a.token });
    host.session.handle({ t: 'create', name: 'x' });
    for (let i = 0; i < 3; i++) host.session.handle({ t: 'addBot' });
    expect(host.room.members.map((m) => m.item ?? 'trap')).toEqual(['trap', 'trap', 'vpn', 'signature']);
    host.session.handle({ t: 'start' });
    expect(host.room.game!.signers).toEqual(['P4']);
    expect(host.room.game!.vpnUsers).toEqual(['P3']);
  });

  it('回数を付けたとき：VPN も電子署名と同じ今日の残りを使う', () => {
    manager = new RoomManager(OPTS, { itemsPerDay: ONLINE_SIGNATURES_PER_DAY }, Date.now, store);
    const a = store.create();
    const host = new Client(manager);
    host.session.handle({ t: 'auth', token: a.token });
    host.session.handle({ t: 'create', name: 'x' });
    host.session.handle({ t: 'setItem', item: 'vpn' });
    expect(host.room.members[0]!.item).toBe('vpn');
    const left = host.room.signaturesLeft!;
    host.session.handle({ t: 'addBot' });
    host.session.handle({ t: 'start' });
    expect(host.room.game!.vpnUsers).toContain('P1');
    expect(host.room.signaturesLeft).toBe(left - 1);
  });

  it('回数を付けたとき：今日の残りを使い切っていると、電子署名を選んでいても始めるときに検問へ戻る', () => {
    manager = new RoomManager(OPTS, { itemsPerDay: ONLINE_SIGNATURES_PER_DAY }, Date.now, store);
    const a = store.create();
    const id = store.byToken(a.token)!.id;
    const host = new Client(manager);
    host.session.handle({ t: 'auth', token: a.token });
    host.session.handle({ t: 'create', name: 'x' });
    host.session.handle({ t: 'setItem', item: 'signature' });
    host.session.handle({ t: 'addBot' });
    // 別の部屋で使い切った
    for (let i = 0; i < ONLINE_SIGNATURES_PER_DAY; i++) store.useSignature(id, ONLINE_SIGNATURES_PER_DAY);
    host.session.handle({ t: 'start' });
    expect(host.room.game!.signers).toEqual([]);
    expect(host.room.members[0]!.item).toBeUndefined();
    expect(host.room.signaturesLeft).toBe(0);
  });

  it('知らない鍵で名乗ると unauthorized', () => {
    const c = new Client(manager);
    c.session.handle({ t: 'auth', token: 'nope' });
    expect(c.inbox.at(-1)).toEqual({ t: 'error', code: 'unauthorized' });
  });

  it('アカウントの2人が最後まで遊ぶと、順位で経験値をもらい、保存される', () => {
    const a = store.create();
    const b = store.create();
    const [ca, cb] = playMatch([a.token, b.token]);
    const ranking = ca!.room.game!.ranking!;
    const rankOf = (id: string) => ranking.findIndex((g) => g.includes(id)) + 1;
    for (const [client, session, seat] of [[ca!, a, 'P1'], [cb!, b, 'P2']] as const) {
      const [reward] = client.rewards;
      expect(reward?.gained).toBe(xpForRank(rankOf(seat) === 1 ? 1 : 2, 2));
      expect(store.byToken(session.token)!.profile).toMatchObject({ xp: reward!.xp, games: 1 });
    }
    // 日ごとのオンライン対戦の数にも数える
    expect(store.daily(1)[0]!.matches).toBe(1);
  });

  it('試合が終わると、人の席ごとにアイテムと1位を数える（人が2人以上なら人どうし）', () => {
    const [a, b] = [store.create(), store.create()];
    playMatch([a.token, b.token]);
    const rows = store.itemStats(1);
    expect(rows.every((r) => r.mode === 'online' && r.item === 'trap' && r.players === 2)).toBe(true);
    expect(rows.reduce((s, r) => s + r.picks, 0)).toBe(2);
    expect(rows.reduce((s, r) => s + r.wins, 0)).toBeGreaterThanOrEqual(1);
  });

  it('アカウントが1人だけの試合（相手がゲストやCPU）では、CPU対戦と同じ経験値が付く（対戦数には数えない）', () => {
    const a = store.create();
    const [ca] = playMatch([a.token, null]);
    expect(ca!.rewards).toMatchObject([{ kind: 'cpu', gained: CPU_BONUS_XP }]);
    expect(store.byToken(a.token)!.profile).toMatchObject({ xp: CPU_BONUS_XP, games: 0 });
  });

  it('試合の途中で退出した人には、経験値を渡さない', () => {
    const [a, b, c] = [store.create(), store.create(), store.create()];
    const [ca, cb, cc] = playMatch([a.token, b.token, c.token], 2);
    expect(ca!.rewards).toHaveLength(1);
    expect(cb!.rewards).toHaveLength(1);
    expect(cc!.rewards).toEqual([]);
    expect(store.byToken(c.token)!.profile.games).toBe(0);
  });

  it('何もしなかった人は経験値の対象にならず、操作したアカウントの人が2人そろわなければ順位の分は付かない（CPU対戦と同じ量だけ）', () => {
    // 1人で2つのアカウントを使い、片方を放置して稼ぐ形
    const [a, b] = [store.create(), store.create()];
    const [ca, cb] = playMatch([a.token, b.token], undefined, [1]);
    expect(ca!.rewards).toMatchObject([{ kind: 'cpu', gained: CPU_BONUS_XP }]);
    expect(cb!.rewards).toMatchObject([{ gained: 0, note: 'inactive' }]);
    expect(store.byToken(a.token)!.profile).toMatchObject({ xp: CPU_BONUS_XP, games: 0 });
    expect(store.byToken(b.token)!.profile).toMatchObject({ xp: 0, games: 0 });
  });

  it('操作した2人には経験値が付き、何もしなかった3人目には付かない', () => {
    const [a, b, c] = [store.create(), store.create(), store.create()];
    const [ca, cb, cc] = playMatch([a.token, b.token, c.token], undefined, [2]);
    expect(ca!.rewards[0]!.gained).toBeGreaterThan(0);
    expect(cb!.rewards[0]!.gained).toBeGreaterThan(0);
    expect(ca!.rewards[0]!.note).toBeUndefined();
    expect(cc!.rewards).toMatchObject([{ gained: 0, note: 'inactive' }]);
    expect(store.byToken(c.token)!.profile.games).toBe(0);
  });

  it('自分でゴールした後に退出した人は、CPUに替わらず、試合が終わると順位の経験値が保存される', () => {
    const [a, b] = [store.create(), store.create()];
    const [ca, cb] = [new Client(manager), new Client(manager)];
    ca.session.handle({ t: 'auth', token: a.token });
    cb.session.handle({ t: 'auth', token: b.token });
    ca.session.handle({ t: 'create', name: 'ホスト' });
    cb.session.handle({ t: 'join', code: ca.room.code, name: 'ゲスト' });
    ca.session.handle({ t: 'start' });
    // ホストはボットの考え方でゴールまで進める。ゲストは最初の3ターンだけ操作して（操作した人に数えられる）、あとは何もしない
    const hostDone = () => {
      const g = ca.room.game!;
      return isFinished(packetOf(g, 'P1')!, g);
    };
    for (let i = 0; i < 200 && !hostDone(); i++) {
      const g = ca.room.game!;
      if (ca.room.execution) vi.advanceTimersByTime(OPTS.settleMs + 3_000);
      else if (g.phase === 'build') {
        ca.session.handle({ t: 'action', action: { type: 'build', adds: decideRaceBuild(g, 'P1', { aggression: 0, caution: 0 }).adds } });
        ca.session.handle({ t: 'action', action: { type: 'done' } });
        act(cb, 'P2', g.turn > 3);
      } else if (g.phase === 'route') {
        ca.session.handle({ t: 'action', action: { type: 'route', route: decideRaceRoute(g, 'P1') } });
        ca.session.handle({ t: 'action', action: { type: 'done' } });
        act(cb, 'P2', g.turn > 3);
      }
    }
    expect(hostDone()).toBe(true);
    expect(ca.room.game?.phase).not.toBe('finished');
    ca.session.handle({ t: 'leave' });
    expect(cb.room.members.find((m) => m.playerId === 'P1')?.cpu).toBeUndefined();
    for (let i = 0; i < 200 && cb.room.game?.phase !== 'finished'; i++) {
      const g = cb.room.game!;
      if (cb.room.execution) vi.advanceTimersByTime(OPTS.settleMs + 3_000);
      else if (isFinished(packetOf(g, 'P2')!, g)) vi.advanceTimersByTime(1_000);
      else act(cb, 'P2', true);
    }
    vi.advanceTimersByTime(10_000);
    expect(cb.room.game?.phase).toBe('finished');
    const rankA = cb.room.game!.ranking!.findIndex((g) => g.includes('P1')) + 1;
    expect(store.byToken(a.token)!.profile).toMatchObject({ games: 1, xp: xpForRank(rankA, 2) });
    expect(store.byToken(b.token)!.profile.games).toBe(1);
  });
});

describe('アカウントの HTTP API', () => {
  let base: string;
  let close: () => Promise<void>;
  let store: UserStore;
  beforeEach(async () => {
    store = new UserStore(':memory:');
    const { http } = createGameServer({ store, statsKey: 'secret', apiLimits: { transfersPerClient: 3 } });
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
    close = () => new Promise((r) => http.close(() => r()));
  });
  afterEach(async () => {
    await close();
    store.close();
  });

  const call = async (path: string, init: RequestInit & { token?: string } = {}) => {
    const res = await fetch(base + path, {
      ...init,
      headers: { 'content-type': 'application/json', ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) },
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  it('作る → 自分のプロフィール → 名前を変える → 引き継ぐ', async () => {
    const created = await call('/api/account', { method: 'POST' });
    expect(created.status).toBe(201);
    const { token, profile } = created.body as unknown as AccountSession;

    const me = await call('/api/me', { token });
    expect((me.body as unknown as AccountProfile).userId).toBe(profile.userId);
    expect((await call('/api/me')).status).toBe(401);

    const renamed = await call('/api/me/name', { method: 'PUT', token, body: JSON.stringify({ name: '  はこぶ  ' }) });
    expect((renamed.body as unknown as AccountProfile).name).toBe('はこぶ');
    expect((await call('/api/me/name', { method: 'PUT', token, body: JSON.stringify({ name: '' }) })).status).toBe(400);

    const moved = await call('/api/transfer', { method: 'POST', body: JSON.stringify({ code: profile.transferCode }) });
    expect(moved.status).toBe(200);
    expect((moved.body as unknown as AccountSession).profile.name).toBe('はこぶ');
    expect((await call('/api/me', { token })).status).toBe(401);
  });

  it('CPU対戦の経験値は鍵が要り、すぐにもう一度受け取ろうとすると0で cpu_wait', async () => {
    const { token } = (await call('/api/account', { method: 'POST' })).body as unknown as AccountSession;
    expect((await call('/api/me/cpu-bonus', { method: 'POST' })).status).toBe(401);
    const first = await call('/api/me/cpu-bonus', { method: 'POST', token });
    expect(first.body).toEqual({ gained: CPU_BONUS_XP, xp: CPU_BONUS_XP, levelBefore: 1, levelAfter: 1 });
    const again = await call('/api/me/cpu-bonus', { method: 'POST', token });
    expect(again.body).toEqual({ gained: 0, xp: CPU_BONUS_XP, levelBefore: 1, levelAfter: 1, note: 'cpu_wait' });
  });

  it('開発者のユーザIDに載っている人だけ、プロフィールに dev が付く', async () => {
    const devStore = new UserStore(':memory:');
    const dev = devStore.create();
    const other = devStore.create();
    const { http } = createGameServer({ store: devStore, devUserIds: [dev.profile.userId] });
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api/me`;
    const me = async (token: string) => (await (await fetch(url, { headers: { authorization: `Bearer ${token}` } })).json()) as AccountProfile;
    expect((await me(dev.token)).dev).toBe(true);
    expect((await me(other.token)).dev).toBeUndefined();
    await new Promise<void>((r) => http.close(() => r()));
    devStore.close();
  });

  it('引継ぎコードの総当たりは回数で止める', async () => {
    const tries = [];
    for (let i = 0; i < 4; i++) tries.push((await call('/api/transfer', { method: 'POST', body: JSON.stringify({ code: 'AAAA-AAAA-AAAA' }) })).status);
    expect(tries).toEqual([404, 404, 404, 429]);
  });

  it('アクティブユーザー数は鍵がないと見られない', async () => {
    await call('/api/account', { method: 'POST' });
    expect((await call('/api/stats')).status).toBe(404);
    expect((await call('/api/stats?key=secret')).body).toMatchObject({ users: 1, day: 1 });
    expect((await call('/api/stats/daily?days=3')).status).toBe(404);
    const daily = (await call('/api/stats/daily?key=secret&days=3')).body as unknown as { active: number }[];
    expect(daily).toHaveLength(3);
    expect(daily.at(-1)).toMatchObject({ active: 1, newUsers: 1 });
  });

  it('CPU対戦のアイテムと順位を数え、鍵があればアイテムごとの集計を見られる', async () => {
    const { token } = (await call('/api/account', { method: 'POST' })).body as unknown as AccountSession;
    await call('/api/me/cpu-bonus', { method: 'POST', token, body: JSON.stringify({ item: 'vpn', players: 3, rank: 1 }) });
    // 間隔が短くて経験値を受け取れなかった分・形の違う値は数えない
    await call('/api/me/cpu-bonus', { method: 'POST', token, body: JSON.stringify({ item: 'vpn', players: 3, rank: 2 }) });
    expect((await call('/api/stats/items?days=7')).status).toBe(404);
    const items = (await call('/api/stats/items?key=secret&days=7')).body as unknown as unknown[];
    expect(items).toEqual([{ mode: 'cpu', item: 'vpn', players: 3, picks: 1, wins: 1 }]);
  });
});
