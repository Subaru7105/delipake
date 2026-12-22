import { decideRaceBuild, decideRaceRoute, isFinished, packetOf } from '@delipake/core';
import type { RoomView, ServerMessage } from '@delipake/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomManager, type Session } from '../src/manager.js';
import { DEFAULT_ROOM_OPTIONS } from '../src/room.js';

const OPTS = { ...DEFAULT_ROOM_OPTIONS, buildMs: 10_000, routeMs: 5_000, stepMs: 100, introMs: 0, settleMs: 100, lobbyGraceMs: 5_000, emptyRoomMs: 60_000, takeoverMs: 2_000 };

/** テスト用のクライアント。受信メッセージを記録する。 */
class Client {
  readonly inbox: ServerMessage[] = [];
  session: Session;

  constructor(readonly manager: RoomManager) {
    this.session = this.newSession();
  }

  /** 新しい接続を作る（実際の WebSocket と同じく、接続ごとに別の送信関数を持つ） */
  newSession(): Session {
    return this.manager.connect((msg) => {
      this.inbox.push(msg);
    });
  }

  get room(): RoomView {
    const last = [...this.inbox].reverse().find((m) => m.t === 'room');
    if (!last || last.t !== 'room') throw new Error('no room message');
    return last.room;
  }

  get welcome() {
    const w = this.inbox.find((m) => m.t === 'welcome');
    if (!w || w.t !== 'welcome') throw new Error('no welcome');
    return w;
  }

  get lastError() {
    const e = [...this.inbox].reverse().find((m) => m.t === 'error');
    return e && e.t === 'error' ? e.code : null;
  }

  /** 切断して同じトークンで新しい接続から復帰する */
  reconnect(): void {
    const { code, token } = this.welcome;
    this.session.close();
    this.session = this.newSession();
    this.session.handle({ t: 'resume', code, token });
  }
}

let manager: RoomManager;
beforeEach(() => {
  vi.useFakeTimers();
  manager = new RoomManager(OPTS);
});
afterEach(() => {
  vi.useRealTimers();
});

function setupRoom(n: number) {
  const host = new Client(manager);
  host.session.handle({ t: 'create', name: 'ホスト' });
  const code = host.welcome.code;
  const others = Array.from({ length: n - 1 }, (_, i) => {
    const c = new Client(manager);
    c.session.handle({ t: 'join', code, name: `ゲスト${i + 1}` });
    return c;
  });
  return { host, others, all: [host, ...others], code };
}

describe('ルーム作成・参加', () => {
  it('作成者がホストになり、参加者に座席が順に割り当てられる', () => {
    const { host, others, code } = setupRoom(3);
    expect(code).toMatch(/^[A-Z2-9]{4}$/);
    expect(host.welcome.playerId).toBe('P1');
    expect(others.map((c) => c.welcome.playerId)).toEqual(['P2', 'P3']);
    expect(host.room.hostId).toBe('P1');
    expect(host.room.members.map((m) => m.name)).toEqual(['ホスト', 'ゲスト1', 'ゲスト2']);
  });

  it('ルームコードは大文字小文字を区別しない', () => {
    const { code } = setupRoom(1);
    const c = new Client(manager);
    c.session.handle({ t: 'join', code: ` ${code.toLowerCase()} `, name: 'x' });
    expect(c.welcome.playerId).toBe('P2');
  });

  it('不正な名前・存在しないルーム・満員を拒否する', () => {
    const c = new Client(manager);
    c.session.handle({ t: 'create', name: '   ' });
    expect(c.lastError).toBe('invalid_name');
    c.session.handle({ t: 'join', code: 'ZZZZ', name: 'x' });
    expect(c.lastError).toBe('room_not_found');

    const { code } = setupRoom(4);
    c.session.handle({ t: 'join', code, name: 'x' });
    expect(c.lastError).toBe('room_full');
  });

  it('ホストが待機中に退出すると次のメンバーがホストになる', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'leave' });
    expect(others[0]!.room.hostId).toBe('P2');
    expect(others[0]!.room.members).toHaveLength(1);
  });

  it('待機中の切断は猶予内なら席を保持し、過ぎると外される', () => {
    const { others, host } = setupRoom(3);
    others[0]!.session.close();
    expect(host.room.members.find((m) => m.playerId === 'P2')?.connected).toBe(false);
    others[0]!.reconnect();
    expect(host.room.members.find((m) => m.playerId === 'P2')?.connected).toBe(true);

    others[1]!.session.close();
    vi.advanceTimersByTime(OPTS.lobbyGraceMs + 1);
    expect(host.room.members.map((m) => m.playerId)).toEqual(['P1', 'P2']);
  });

  it('全員がいなくなったルームは破棄される', () => {
    const { all } = setupRoom(2);
    all.forEach((c) => c.session.handle({ t: 'leave' }));
    expect(manager.roomCount).toBe(0);
  });
});

const pt = (x: number, y: number) => ({ x, y });
const line = (ax: number, ay: number, bx: number, by: number) => [pt(ax, ay), pt(bx, by)] as const;

/** 全員が今のフェーズを終える */
function allDone(clients: Client[]) {
  for (const c of clients) c.session.handle({ t: 'action', action: { type: 'done' } });
}

describe('試合進行', () => {
  it('ホスト以外は開始できず、1人では開始できない', () => {
    const solo = setupRoom(1);
    solo.host.session.handle({ t: 'start' });
    expect(solo.host.lastError).toBe('not_enough_players');

    const { others } = setupRoom(2);
    others[0]!.session.handle({ t: 'start' });
    expect(others[0]!.lastError).toBe('not_host');
  });

  it('6行の標準コースで始まる', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'start' });
    expect(others[0]!.room.game?.config.height).toBe(6);
  });

  it('開始すると全員に盤面と構築の残り時間が配信され、途中参加はできない', () => {
    const { host, others, code } = setupRoom(2);
    host.session.handle({ t: 'start' });
    for (const c of [host, ...others]) {
      expect(c.room.game?.phase).toBe('build');
      expect(c.room.phaseRemainingMs).toBe(OPTS.buildMs);
      expect(c.room.phaseMs).toBe(OPTS.buildMs);
    }
    const late = new Client(manager);
    late.session.handle({ t: 'join', code, name: 'late' });
    expect(late.lastError).toBe('game_in_progress');
  });

  it('最初の構築だけ、開始の演出の分だけ締め切りが延びる', () => {
    const intro = new RoomManager({ ...OPTS, introMs: 3_000 });
    const host = new Client(intro);
    host.session.handle({ t: 'create', name: 'ホスト' });
    const guest = new Client(intro);
    guest.session.handle({ t: 'join', code: host.welcome.code, name: 'ゲスト' });
    host.session.handle({ t: 'start' });
    expect(host.room.phaseRemainingMs).toBe(OPTS.buildMs + 3_000);
    vi.advanceTimersByTime(OPTS.buildMs);
    expect(host.room.game?.phase).toBe('build');
    vi.advanceTimersByTime(3_000);
    expect(host.room.game?.phase).toBe('route');
    expect(host.room.phaseRemainingMs).toBe(OPTS.routeMs);
  });

  it('構築の下書きは本人にだけ見え、プレイヤーIDは接続から決まる', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'start' });
    host.session.handle({ t: 'action', action: { type: 'build', adds: [line(0, 0, 1, 0)], trap: pt(3, 3) } });
    expect(host.room.game?.builds.P1?.adds).toHaveLength(1);
    expect(others[0]!.room.game?.builds).toEqual({});

    // ストックを超える下書きは拒否する
    const many = Array.from({ length: 7 }, (_, i) => line(i, 1, i + 1, 1));
    host.session.handle({ t: 'action', action: { type: 'build', adds: many } });
    expect(host.lastError).toBe('action_rejected');
  });

  it('全員が準備OKを押すとすぐに反映し、ルート決定へ。トラップは本人にしか見えない', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'start' });
    host.session.handle({ t: 'action', action: { type: 'build', adds: [line(0, 0, 1, 0)], trap: pt(1, 4) } });
    host.session.handle({ t: 'action', action: { type: 'done' } });
    expect(host.room.done).toEqual(['P1']);
    expect(host.room.game?.phase).toBe('build');
    others[0]!.session.handle({ t: 'action', action: { type: 'done' } });

    expect(host.room.game?.phase).toBe('route');
    expect(host.room.phaseRemainingMs).toBe(OPTS.routeMs);
    expect(host.room.done).toEqual([]);
    expect(others[0]!.room.game?.edges.some((e) => e.layers.includes('P1'))).toBe(true);
    expect(host.room.game?.traps).toHaveLength(1);
    expect(others[0]!.room.game?.traps).toEqual([]);
  });

  it('時間切れでも、その時点の下書きと道で進む', () => {
    const { host } = setupRoom(2);
    host.session.handle({ t: 'start' });
    host.session.handle({ t: 'action', action: { type: 'build', adds: [line(0, 0, 1, 0), line(1, 0, 2, 0)] } });
    vi.advanceTimersByTime(OPTS.buildMs);
    expect(host.room.game?.phase).toBe('route');
    host.session.handle({ t: 'action', action: { type: 'route', route: [pt(0, 0), pt(1, 0), pt(2, 0)] } });
    vi.advanceTimersByTime(OPTS.routeMs);

    const exec = host.room.execution;
    expect(exec?.frames).toHaveLength(2);
    expect(host.room.phaseRemainingMs).toBeNull();
    // 実行中は操作できない
    host.session.handle({ t: 'action', action: { type: 'done' } });
    expect(host.lastError).toBe('action_rejected');

    vi.advanceTimersByTime(2 * OPTS.stepMs + OPTS.settleMs);
    expect(host.room.execution).toBeNull();
    expect(host.room.game?.turn).toBe(2);
    expect(host.room.game?.phase).toBe('build');
    expect(host.room.game?.packets[0]?.position).toEqual(pt(2, 0));
  });

  it('道は締め切るまで本人にだけ見え、実行中は全員の道が見える', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'start' });
    host.session.handle({ t: 'action', action: { type: 'build', adds: [line(0, 0, 1, 0)] } });
    allDone([host, ...others]);
    host.session.handle({ t: 'action', action: { type: 'route', route: [pt(0, 0), pt(1, 0)] } });
    expect(others[0]!.room.game?.routes).toEqual({});
    // 線のない所を通る道は拒否する
    host.session.handle({ t: 'action', action: { type: 'route', route: [pt(0, 0), pt(0, 1)] } });
    expect(host.lastError).toBe('action_rejected');
    allDone([host, ...others]);
    expect(others[0]!.room.execution?.base.routes.P1).toEqual([pt(0, 0), pt(1, 0)]);
  });

  it('踏まれたトラップは、実行中に踏んだ点として全員に知らされ、ターンの終わりに自動で回収される', () => {
    const { host, others } = setupRoom(2);
    const guest = others[0]!;
    host.session.handle({ t: 'start' });
    // P2 は (0,5) から。P1 が (1,5) にトラップ、P2 が (0,5)-(1,5)-(2,5) をつなぐ
    host.session.handle({ t: 'action', action: { type: 'build', adds: [], trap: pt(1, 5) } });
    guest.session.handle({ t: 'action', action: { type: 'build', adds: [line(0, 5, 1, 5), line(1, 5, 2, 5)] } });
    allDone([host, guest]);
    guest.session.handle({ t: 'action', action: { type: 'route', route: [pt(0, 5), pt(1, 5), pt(2, 5)] } });
    allDone([host, guest]);
    const exec = guest.room.execution!;
    expect(exec.base.traps).toEqual([]);
    expect(exec.frames).toHaveLength(1);
    expect(exec.frames[0]!.moves[0]).toMatchObject({ player: 'P2', to: pt(1, 5), trapped: 'P1' });
    vi.advanceTimersByTime(OPTS.stepMs + OPTS.settleMs);
    expect(guest.room.game?.phase).toBe('build');
    expect(guest.room.game?.traps).toEqual([]);
    expect(host.room.game?.traps).toEqual([]);
  });

  it('つないだ線と検問は、実行が終わると自動で全部回収され、次のターンは手持ちが満タンに戻る', () => {
    const { host, others } = setupRoom(2);
    const guest = others[0]!;
    host.session.handle({ t: 'start' });
    host.session.handle({ t: 'action', action: { type: 'build', adds: [line(0, 0, 1, 0)], trap: pt(3, 3) } });
    allDone([host, guest]);
    expect(guest.room.game?.edges.some((e) => e.layers.includes('P1'))).toBe(true);
    expect(host.room.game?.traps).toHaveLength(1);
    allDone([host, guest]);
    vi.advanceTimersByTime(OPTS.settleMs);
    expect(host.room.game?.phase).toBe('build');
    expect(host.room.game?.turn).toBe(2);
    expect(guest.room.game?.edges.some((e) => e.layers.includes('P1'))).toBe(false);
    expect(host.room.game?.traps).toEqual([]);
  });

  it('切断した人は待たずに締め切れる', () => {
    const { host, others } = setupRoom(3);
    host.session.handle({ t: 'start' });
    others[0]!.session.handle({ t: 'action', action: { type: 'done' } });
    host.session.handle({ t: 'action', action: { type: 'done' } });
    expect(host.room.game?.phase).toBe('build');
    others[1]!.session.close();
    expect(host.room.game?.phase).toBe('route');
  });

  it('残りが切断した人だけなら締め切りを短くし、戻ってきたら時間を数え直す', () => {
    // この試験では、切断した人をCPUに切り替えない（切り替えは下の「回線が切れた人はCPUに切り替わる」で確かめる）
    manager = new RoomManager({ ...OPTS, takeoverMs: 10 ** 9 });
    const { host, others } = setupRoom(2);
    const guest = others[0]!;
    host.session.handle({ t: 'start' });
    guest.session.close();
    // ゲストがいない間に、ホストはボットの考え方でゴールまで進める
    const hostDone = () => {
      const g = host.room.game!;
      return isFinished(packetOf(g, 'P1')!, g);
    };
    for (let i = 0; i < 200 && !hostDone(); i++) {
      const g = host.room.game!;
      if (host.room.execution) vi.advanceTimersByTime(OPTS.settleMs + 3_000);
      else if (g.phase === 'build') {
        const b = decideRaceBuild(g, 'P1', { aggression: 0, caution: 0 });
        host.session.handle({ t: 'action', action: { type: 'build', adds: b.adds } });
        host.session.handle({ t: 'action', action: { type: 'done' } });
      } else if (g.phase === 'route') {
        host.session.handle({ t: 'action', action: { type: 'route', route: decideRaceRoute(g, 'P1') } });
        host.session.handle({ t: 'action', action: { type: 'done' } });
      }
    }
    expect(hostDone()).toBe(true);
    expect(host.room.game?.phase).not.toBe('finished');
    // ゴールした実行の演出が終わって次の構築へ。操作できる人がいないので、締め切りは短い
    expect(host.room.game?.phase).toBe('build');
    expect(host.room.phaseRemainingMs).toBeLessThanOrEqual(OPTS.idlePhaseMs);
    // ゲストが戻ると、そのフェーズの時間を最初から数え直す
    guest.reconnect();
    expect(guest.room.game?.phase).toBe('build');
    expect(guest.room.phaseRemainingMs).toBe(OPTS.buildMs);
    // また抜けると、短い締め切りで最後まで進む
    guest.session.close();
    for (let i = 0; i < 200 && host.room.game?.phase !== 'finished'; i++) vi.advanceTimersByTime(1_000);
    expect(host.room.game?.phase).toBe('finished');
  });

  it('試合中に切断しても同じトークンで復帰でき、状態が再送される', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'start' });
    host.session.handle({ t: 'action', action: { type: 'build', adds: [line(0, 0, 1, 0)] } });
    allDone([host, ...others]);

    const guest = others[0]!;
    guest.session.close();
    expect(host.room.members[1]?.connected).toBe(false);

    guest.reconnect();
    expect(guest.room.game?.edges.some((e) => e.layers.includes('P1'))).toBe(true);
    expect(host.room.members[1]?.connected).toBe(true);
  });

  it('古い接続の切断は、新しい接続で復帰したメンバーに影響しない', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'start' });
    const guest = others[0]!;
    const oldSession = guest.session;
    guest.session = guest.newSession();
    guest.session.handle({ t: 'resume', code: guest.welcome.code, token: guest.welcome.token });
    oldSession.close();
    expect(host.room.members[1]?.connected).toBe(true);
  });

  it('不明なトークンでの復帰は拒否する', () => {
    const { code } = setupRoom(2);
    const c = new Client(manager);
    c.session.handle({ t: 'resume', code, token: 'nope' });
    expect(c.lastError).toBe('session_expired');
  });

  it('試合終了後、ホストは同じメンバーで再戦できる', () => {
    manager = new RoomManager(OPTS);
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'start' });
    // 何もせず最大ターンまで進める
    for (let i = 0; i < 100 && host.room.game?.phase !== 'finished'; i++) {
      if (host.room.execution) vi.advanceTimersByTime(OPTS.settleMs);
      else allDone([host, ...others]);
    }
    expect(host.room.game?.phase).toBe('finished');
    expect(host.room.game?.ranking?.flat().sort()).toEqual(['P1', 'P2']);

    others[0]!.session.handle({ t: 'start' });
    expect(others[0]!.lastError).toBe('not_host');
    host.session.handle({ t: 'start' });
    expect(host.room.game?.turn).toBe(1);
    expect(host.room.game?.phase).toBe('build');
  });
});

describe('CPUの席', () => {
  it('ホストだけが空いている席にCPUを足し・外せる。名前は CPU対戦と同じ', () => {
    const { host, others } = setupRoom(2);
    others[0]!.session.handle({ t: 'addBot' });
    expect(others[0]!.lastError).toBe('not_host');
    host.session.handle({ t: 'addBot' });
    host.session.handle({ t: 'addBot' });
    expect(host.room.members.map((m) => [m.playerId, m.name, m.bot ?? false])).toEqual([
      ['P1', 'ホスト', false],
      ['P2', 'ゲスト1', false],
      ['P3', 'ハコスケ', true],
      ['P4', 'ガムテ', true],
    ]);
    // 満席なら足せず、人も入れない
    host.session.handle({ t: 'addBot' });
    expect(host.lastError).toBe('room_full');
    const late = new Client(manager);
    late.session.handle({ t: 'join', code: host.room.code, name: 'おそい' });
    expect(late.lastError).toBe('room_full');
    // 人の席は外せない
    host.session.handle({ t: 'removeBot', playerId: 'P2' });
    expect(host.lastError).toBe('action_rejected');
    host.session.handle({ t: 'removeBot', playerId: 'P3' });
    expect(host.room.members.map((m) => m.playerId)).toEqual(['P1', 'P2', 'P4']);
  });

  it('人1人とCPUで始められ、CPUは各フェーズの始めにすぐ終えて、最後までゴールする', () => {
    const { host } = setupRoom(1);
    host.session.handle({ t: 'addBot' });
    host.session.handle({ t: 'start' });
    expect(host.room.game?.phase).toBe('build');
    expect(host.room.done).toEqual(['P2']);
    // CPUの下書きは人には見えない
    expect(host.room.game?.builds.P2).toBeUndefined();
    for (let i = 0; i < 200 && host.room.game?.phase !== 'finished'; i++) {
      if (host.room.execution) vi.advanceTimersByTime(5_000);
      else allDone([host]);
    }
    expect(host.room.game?.phase).toBe('finished');
    expect(host.room.game?.finishes.map((f) => f.player)).toContain('P2');
    // 試合中は席を変えられない。終わった後に変えると、待機中に戻る
    host.session.handle({ t: 'addBot' });
    expect(host.room.game).toBeNull();
    expect(host.room.members).toHaveLength(3);
  });

  it('試合中はCPUを足せない', () => {
    const { host } = setupRoom(1);
    host.session.handle({ t: 'addBot' });
    host.session.handle({ t: 'start' });
    host.session.handle({ t: 'addBot' });
    expect(host.lastError).toBe('game_in_progress');
  });

  it('人がいなくなれば、CPUが残っていてもルームを破棄する。ホストは次の人へ移る', () => {
    const { host, others, code } = setupRoom(2);
    host.session.handle({ t: 'addBot' });
    host.session.handle({ t: 'leave' });
    expect(others[0]!.room.hostId).toBe('P2');
    others[0]!.session.handle({ t: 'leave' });
    expect(manager.get(code)).toBeUndefined();
  });
});

describe('公開ルームと非公開ルーム', () => {
  function listFrom(c: Client) {
    c.session.handle({ t: 'listRooms' });
    const last = [...c.inbox].reverse().find((m) => m.t === 'rooms');
    if (!last || last.t !== 'rooms') throw new Error('no rooms message');
    return last.rooms;
  }

  it('公開ルームだけが一覧に出て、非公開はコードで入る。ルームに入っていなくても一覧はもらえる', () => {
    const pub = new Client(manager);
    pub.session.handle({ t: 'create', name: 'こうかい', visibility: 'public' });
    const priv = new Client(manager);
    priv.session.handle({ t: 'create', name: 'ひみつ' });
    expect(pub.room.visibility).toBe('public');
    expect(priv.room.visibility).toBe('private');
    const looker = new Client(manager);
    expect(listFrom(looker)).toEqual([{ code: pub.room.code, hostName: 'こうかい', players: 1, maxPlayers: 4 }]);
    // 一覧から選んだコードで入れる。非公開もコードがあれば入れる
    looker.session.handle({ t: 'join', code: pub.room.code, name: 'みる' });
    expect(looker.room.members).toHaveLength(2);
    expect(listFrom(new Client(manager))[0]?.players).toBe(2);
    const friend = new Client(manager);
    friend.session.handle({ t: 'join', code: priv.room.code, name: 'ともだち' });
    expect(friend.room.code).toBe(priv.room.code);
  });

  it('満席・対戦中・ホストが切断中の公開ルームは一覧に出ない。ホストは公開・非公開を切り替えられる', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'setVisibility', visibility: 'public' });
    expect(others[0]!.room.visibility).toBe('public');
    others[0]!.session.handle({ t: 'setVisibility', visibility: 'private' });
    expect(others[0]!.lastError).toBe('not_host');
    expect(listFrom(new Client(manager))).toHaveLength(1);
    host.session.handle({ t: 'addBot' });
    host.session.handle({ t: 'addBot' });
    expect(listFrom(new Client(manager))).toHaveLength(0);
    host.session.handle({ t: 'removeBot', playerId: 'P4' });
    expect(listFrom(new Client(manager))).toHaveLength(1);
    host.session.close();
    expect(listFrom(new Client(manager))).toHaveLength(0);
    host.reconnect();
    host.session.handle({ t: 'start' });
    expect(listFrom(new Client(manager))).toHaveLength(0);
    host.session.handle({ t: 'setVisibility', visibility: 'private' });
    expect(host.lastError).toBe('game_in_progress');
  });

  it('作るときの公開範囲の指定が不正なら受け付けない', () => {
    const c = new Client(manager);
    c.session.handle({ t: 'create', name: 'a', visibility: 'secret' as never });
    expect(c.room.visibility).toBe('private');
  });
});

describe('回線が切れた人はCPUに切り替わる', () => {
  it('試合中に切れて、猶予が過ぎても戻らなければCPUが代わりに操作し、戻ったら本人に戻る', () => {
    const { host, others } = setupRoom(3);
    host.session.handle({ t: 'start' });
    const guest = others[0]!;
    guest.session.close();
    // 猶予の間はまだCPUにならない（再読み込みなら戻れる）
    vi.advanceTimersByTime(OPTS.takeoverMs - 1);
    expect(host.room.members[1]).toMatchObject({ playerId: 'P2', connected: false });
    expect(host.room.members[1]?.cpu).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(host.room.members[1]).toMatchObject({ playerId: 'P2', name: 'ゲスト1', connected: false, cpu: true });
    expect(host.room.members[1]?.left).toBeUndefined();
    // CPUが今のフェーズをすぐ決めて終える
    expect(host.room.done).toContain('P2');
    // ほかの人が終えると、CPUを待たずに次へ。次のフェーズもCPUがすぐ終える
    allDone([host, others[1]!]);
    expect(host.room.game?.phase).toBe('route');
    expect(host.room.done).toEqual(['P2']);
    // 戻ってくると、本人の操作に戻る
    guest.reconnect();
    expect(host.room.members[1]).toMatchObject({ connected: true });
    expect(host.room.members[1]?.cpu).toBeUndefined();
  });

  it('猶予の間に戻れば、CPUにはならない', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'start' });
    others[0]!.session.close();
    vi.advanceTimersByTime(OPTS.takeoverMs / 2);
    others[0]!.reconnect();
    vi.advanceTimersByTime(OPTS.takeoverMs);
    expect(host.room.members[1]?.cpu).toBeUndefined();
    expect(host.room.done).toEqual([]);
  });

  it('試合中に自分から退出したら、待たずにCPUが代わりに操作して、最後まで進む', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'start' });
    others[0]!.session.handle({ t: 'leave' });
    // 自分で抜けたことも伝える（回線切れと違って戻ってこない）
    expect(host.room.members[1]).toMatchObject({ connected: false, cpu: true, left: true });
    expect(host.room.done).toEqual(['P2']);
    for (let i = 0; i < 200 && host.room.game?.phase !== 'finished'; i++) {
      if (host.room.execution) vi.advanceTimersByTime(5_000);
      else allDone([host]);
    }
    expect(host.room.game?.phase).toBe('finished');
  });
});

describe('ルーム作成の上限', () => {
  it('1つの接続元は、決まった時間に決まった数までしかルームを作れない', () => {
    const limited = new RoomManager(OPTS, { roomsPerClient: 2, roomWindowMs: 60_000 });
    const make = (client: string) => {
      const inbox: ServerMessage[] = [];
      limited.connect((m) => inbox.push(m), client).handle({ t: 'create', name: 'A' });
      const first = inbox.find((m) => m.t === 'welcome' || m.t === 'error');
      return first?.t === 'error' ? first.code : first?.t;
    };
    expect(make('1.1.1.1')).toBe('welcome');
    expect(make('1.1.1.1')).toBe('welcome');
    expect(make('1.1.1.1')).toBe('too_many_rooms');
    // 別の接続元は作れる
    expect(make('2.2.2.2')).toBe('welcome');
    // 時間がたてば、また作れる
    vi.advanceTimersByTime(60_000);
    expect(make('1.1.1.1')).toBe('welcome');
  });

  it('サーバー全体のルーム数が上限なら作れない', () => {
    const limited = new RoomManager(OPTS, { maxRooms: 1 });
    expect(limited.createRoom('a')).not.toBeNull();
    expect(limited.createRoom('b')).toBeNull();
    expect(limited.roomCount).toBe(1);
  });

  it('配信する盤面に乱数の種を入れない', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'start' });
    for (const c of [host, ...others]) expect(c.room.game?.seed).toBe(0);
  });
});

describe('試合をしていないルームの時間切れ', () => {
  it('待機中は残り時間を送り、時間が過ぎたら全員に知らせてルームを閉じる。人が入ると数え直す', () => {
    const { host, code } = setupRoom(1);
    expect(host.room.lobbyRemainingMs).toBe(OPTS.lobbyMs);
    vi.advanceTimersByTime(OPTS.lobbyMs - 60_000);
    // 人が入ると最初から数え直す
    const guest = new Client(manager);
    guest.session.handle({ t: 'join', code, name: 'ゲスト' });
    expect(host.room.lobbyRemainingMs).toBe(OPTS.lobbyMs);
    vi.advanceTimersByTime(OPTS.lobbyMs - 1);
    expect(manager.roomCount).toBe(1);
    vi.advanceTimersByTime(1);
    expect(host.lastError).toBe('room_expired');
    expect(guest.lastError).toBe('room_expired');
    expect(manager.roomCount).toBe(0);
  });

  it('試合中は数えず（null）、試合が終わったら数え始める', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'start' });
    expect(host.room.lobbyRemainingMs).toBeNull();
    vi.advanceTimersByTime(OPTS.lobbyMs + 1);
    expect(manager.roomCount).toBe(1);
    expect(others[0]!.lastError).not.toBe('room_expired');
  });
});
