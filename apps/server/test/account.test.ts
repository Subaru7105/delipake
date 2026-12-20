import type { AddressInfo } from 'node:net';
import { decideRaceBuild, decideRaceRoute, isFinished, packetOf } from '@delipake/core';
import { levelOf, xpForRank, xpToNextLevel, type AccountProfile, type AccountSession, type RoomView, type ServerMessage } from '@delipake/protocol';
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
    const after = store.addResult(id, 10, false)!;
    expect(after.profile).toMatchObject({ xp: 40, games: 2, wins: 1 });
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
    store = new UserStore(':memory:');
    manager = new RoomManager(OPTS, {}, Date.now, store);
  });
  afterEach(() => {
    vi.useRealTimers();
    store.close();
  });

  /** アカウントで名乗る人（token あり）とゲスト（token なし）でルームを作り、何もせず最後のターンまで進める */
  function playMatch(tokens: (string | null)[], leaveIndex?: number) {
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
      if (host.room.execution) vi.advanceTimersByTime(OPTS.settleMs);
      else for (const c of clients) c.session.handle({ t: 'action', action: { type: 'done' } });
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
  });

  it('アカウントが1人だけの試合（相手がゲストやCPU）では、経験値はたまらない', () => {
    const a = store.create();
    const [ca] = playMatch([a.token, null]);
    expect(ca!.rewards).toEqual([]);
    expect(store.byToken(a.token)!.profile.games).toBe(0);
  });

  it('試合の途中で退出した人には、経験値を渡さない', () => {
    const [a, b, c] = [store.create(), store.create(), store.create()];
    const [ca, cb, cc] = playMatch([a.token, b.token, c.token], 2);
    expect(ca!.rewards).toHaveLength(1);
    expect(cb!.rewards).toHaveLength(1);
    expect(cc!.rewards).toEqual([]);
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
    // ホストはボットの考え方でゴールまで進め、ゲストは何もしない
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
        cb.session.handle({ t: 'action', action: { type: 'done' } });
      } else if (g.phase === 'route') {
        ca.session.handle({ t: 'action', action: { type: 'route', route: decideRaceRoute(g, 'P1') } });
        ca.session.handle({ t: 'action', action: { type: 'done' } });
        cb.session.handle({ t: 'action', action: { type: 'done' } });
      }
    }
    expect(hostDone()).toBe(true);
    expect(ca.room.game?.phase).not.toBe('finished');
    ca.session.handle({ t: 'leave' });
    expect(cb.room.members.find((m) => m.playerId === 'P1')?.cpu).toBeUndefined();
    for (let i = 0; i < 200 && cb.room.game?.phase !== 'finished'; i++) {
      if (cb.room.execution) vi.advanceTimersByTime(OPTS.settleMs + 3_000);
      else cb.session.handle({ t: 'action', action: { type: 'done' } });
    }
    vi.advanceTimersByTime(10_000);
    expect(cb.room.game?.phase).toBe('finished');
    expect(store.byToken(a.token)!.profile).toMatchObject({ games: 1, wins: 1, xp: xpForRank(1, 2) });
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

  it('引継ぎコードの総当たりは回数で止める', async () => {
    const tries = [];
    for (let i = 0; i < 4; i++) tries.push((await call('/api/transfer', { method: 'POST', body: JSON.stringify({ code: 'AAAA-AAAA-AAAA' }) })).status);
    expect(tries).toEqual([404, 404, 404, 429]);
  });

  it('アクティブユーザー数は鍵がないと見られない', async () => {
    await call('/api/account', { method: 'POST' });
    expect((await call('/api/stats')).status).toBe(404);
    expect((await call('/api/stats?key=secret')).body).toMatchObject({ users: 1, day: 1 });
  });
});
