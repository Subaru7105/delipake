import type { RoomView, ServerMessage } from '@delipake/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomManager, type Session } from '../src/manager.js';
import { DEFAULT_ROOM_OPTIONS } from '../src/room.js';

const OPTS = { ...DEFAULT_ROOM_OPTIONS, turnMs: 10_000, handoverMs: 0, stepMs: 100, settleMs: 100, lobbyGraceMs: 5_000, emptyRoomMs: 60_000 };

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

describe('試合進行', () => {
  it('ホスト以外は開始できず、1人では開始できない', () => {
    const solo = setupRoom(1);
    solo.host.session.handle({ t: 'start' });
    expect(solo.host.lastError).toBe('not_enough_players');

    const { others } = setupRoom(2);
    others[0]!.session.handle({ t: 'start' });
    expect(others[0]!.lastError).toBe('not_host');
  });

  it('開始すると全員に盤面と手番タイマーが配信され、途中参加はできない', () => {
    const { host, others, code } = setupRoom(2);
    host.session.handle({ t: 'start' });
    for (const c of [host, ...others]) {
      expect(c.room.game?.phase).toBe('edit');
      expect(c.room.turnRemainingMs).toBe(OPTS.turnMs);
    }
    const late = new Client(manager);
    late.session.handle({ t: 'join', code, name: 'late' });
    expect(late.lastError).toBe('game_in_progress');
  });

  it('手番のプレイヤーだけが操作でき、プレイヤーIDは接続から決まる', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'start' });
    others[0]!.session.handle({ t: 'action', action: { type: 'pass' } });
    expect(others[0]!.lastError).toBe('action_rejected');

    host.session.handle({ t: 'action', action: { type: 'edit', adds: [[{ x: 0, y: 0 }, { x: 1, y: 0 }]], removes: [] } });
    host.session.handle({ t: 'action', action: { type: 'pass' } });
    const edge = host.room.game!.edges.at(-1);
    expect(edge?.owner).toBe('P1');
  });

  it('下書きの編集では手番もタイマーも続き、手番終了で盤面に反映される', () => {
    const { host } = setupRoom(2);
    host.session.handle({ t: 'start' });
    vi.advanceTimersByTime(3_000);
    host.session.handle({
      t: 'action',
      action: { type: 'edit', adds: [[{ x: 0, y: 0 }, { x: 1, y: 0 }]], removes: [[{ x: 4, y: 3 }, { x: 4, y: 4 }]] },
    });
    const edgesBefore = host.room.game!.edges.length;
    expect(host.room.game?.turnIndex).toBe(0);
    expect(host.room.game?.turnEdits.adds).toHaveLength(1);
    expect(host.room.turnRemainingMs).toBe(OPTS.turnMs - 3_000);
    host.session.handle({ t: 'action', action: { type: 'pass' } });
    expect(host.room.game?.turnIndex).toBe(1);
    expect(host.room.game?.edges).toHaveLength(edgesBefore);
    expect(host.room.game?.edges.at(-1)?.owner).toBe('P1');
    expect(host.room.turnRemainingMs).toBe(OPTS.turnMs);
  });

  it('時間切れでも、下書きの編集は盤面に反映される', () => {
    const { host } = setupRoom(2);
    host.session.handle({ t: 'start' });
    host.session.handle({ t: 'action', action: { type: 'edit', adds: [[{ x: 0, y: 0 }, { x: 1, y: 0 }]], removes: [] } });
    vi.advanceTimersByTime(OPTS.turnMs);
    expect(host.room.game?.turnIndex).toBe(1);
    expect(host.room.game?.edges.at(-1)?.owner).toBe('P1');
  });

  it('全員の手番が終わると実行フェーズを配信し、演出時間の後に次ラウンドへ進む', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'start' });
    host.session.handle({ t: 'action', action: { type: 'pass' } });
    others[0]!.session.handle({ t: 'action', action: { type: 'pass' } });

    const exec = host.room.execution;
    expect(exec?.frames).toHaveLength(1);
    expect(host.room.turnRemainingMs).toBeNull();
    // 実行中は操作できない
    host.session.handle({ t: 'action', action: { type: 'pass' } });
    expect(host.lastError).toBe('action_rejected');

    vi.advanceTimersByTime(OPTS.stepMs + OPTS.settleMs);
    expect(host.room.execution).toBeNull();
    expect(host.room.game?.round).toBe(2);
    expect(host.room.game?.turnOrder).toEqual(['P2', 'P1']);
  });

  it('時間切れの手番はパスになる', () => {
    const { host } = setupRoom(2);
    host.session.handle({ t: 'start' });
    vi.advanceTimersByTime(OPTS.turnMs);
    expect(host.room.game?.turnIndex).toBe(1);
    expect(host.room.turnRemainingMs).toBe(OPTS.turnMs);
  });

  it('試合中に切断しても同じトークンで復帰でき、状態が再送される', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'start' });
    host.session.handle({ t: 'action', action: { type: 'edit', adds: [[{ x: 0, y: 0 }, { x: 1, y: 0 }]], removes: [] } });
    host.session.handle({ t: 'action', action: { type: 'pass' } });

    const guest = others[0]!;
    guest.session.close();
    expect(host.room.members[1]?.connected).toBe(false);

    guest.reconnect();
    expect(guest.room.game?.edges.at(-1)?.owner).toBe('P1');
    expect(host.room.members[1]?.connected).toBe(true);
    guest.session.handle({ t: 'action', action: { type: 'pass' } });
    expect(guest.room.execution).not.toBeNull();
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
    // 全員パスを最大ラウンドまで続ける
    for (let i = 0; i < 100 && host.room.game?.phase !== 'finished'; i++) {
      if (host.room.execution) vi.advanceTimersByTime(OPTS.stepMs + OPTS.settleMs);
      else vi.advanceTimersByTime(OPTS.turnMs);
    }
    expect(host.room.game?.phase).toBe('finished');
    expect(host.room.game?.ranking?.flat().sort()).toEqual(['P1', 'P2']);

    others[0]!.session.handle({ t: 'start' });
    expect(others[0]!.lastError).toBe('not_host');
    host.session.handle({ t: 'start' });
    expect(host.room.game?.round).toBe(1);
    expect(host.room.game?.phase).toBe('edit');
  });
});

describe('交代の待機', () => {
  const HANDOVER = 5_000;
  beforeEach(() => {
    manager = new RoomManager({ ...OPTS, handoverMs: HANDOVER });
  });

  it('手番の前に待機を挟み、その間は誰も編集できない。待機が終わると手番タイマーが始まる', () => {
    const { host } = setupRoom(2);
    host.session.handle({ t: 'start' });
    expect(host.room.handoverRemainingMs).toBe(HANDOVER);
    expect(host.room.turnRemainingMs).toBeNull();

    host.session.handle({ t: 'action', action: { type: 'pass' } });
    expect(host.lastError).toBe('action_rejected');
    expect(host.room.game?.turnIndex).toBe(0);

    vi.advanceTimersByTime(HANDOVER);
    expect(host.room.handoverRemainingMs).toBeNull();
    expect(host.room.turnRemainingMs).toBe(OPTS.turnMs);

    // 時間切れでパス → 次の人の待機が始まる
    vi.advanceTimersByTime(OPTS.turnMs);
    expect(host.room.game?.turnIndex).toBe(1);
    expect(host.room.handoverRemainingMs).toBe(HANDOVER);
  });

  it('次の手番のプレイヤーだけが「すぐ始める」で待機を切り上げられる', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'start' });
    others[0]!.session.handle({ t: 'ready' });
    expect(others[0]!.lastError).toBe('action_rejected');
    expect(host.room.handoverRemainingMs).toBe(HANDOVER);

    host.session.handle({ t: 'ready' });
    expect(host.room.handoverRemainingMs).toBeNull();
    expect(host.room.turnRemainingMs).toBe(OPTS.turnMs);
    host.session.handle({ t: 'action', action: { type: 'pass' } });
    expect(host.room.game?.turnIndex).toBe(1);

    // 切り上げた後に古い待機タイマーが発火しても、手番タイマーはずれない
    vi.advanceTimersByTime(HANDOVER);
    expect(host.room.turnRemainingMs).toBe(OPTS.turnMs);
    expect(host.room.game?.turnIndex).toBe(1);
  });

  it('実行フェーズの後、次のラウンドの最初の手番でも待機が入る', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'start' });
    host.session.handle({ t: 'ready' });
    host.session.handle({ t: 'action', action: { type: 'pass' } });
    others[0]!.session.handle({ t: 'ready' });
    others[0]!.session.handle({ t: 'action', action: { type: 'pass' } });
    expect(host.room.execution).not.toBeNull();
    expect(host.room.handoverRemainingMs).toBeNull();

    vi.advanceTimersByTime(OPTS.stepMs + OPTS.settleMs);
    expect(host.room.game?.round).toBe(2);
    expect(host.room.handoverRemainingMs).toBe(HANDOVER);
  });
});

describe('矢印（進行方向）', () => {
  it('矢印は手番に関係なく選べ、本人にだけ見え、手番は進まない', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'start' });
    host.session.handle({ t: 'action', action: { type: 'aim', dir: 'N' } });
    expect(host.room.game?.plans).toEqual({ P1: 'N' });
    expect(host.room.game?.turnIndex).toBe(0);
    expect(others[0]!.room.game?.plans).toEqual({});

    // 手番でない人も選べる。それぞれ本人にだけ見える
    others[0]!.session.handle({ t: 'action', action: { type: 'aim', dir: 'S' } });
    expect(others[0]!.room.game?.plans).toEqual({ P2: 'S' });
    expect(host.room.game?.plans).toEqual({ P1: 'N' });
    expect(host.room.game?.turnIndex).toBe(0);
  });

  it('実行フェーズで全員の矢印が公開され、その方向へ進む', () => {
    const { host, others } = setupRoom(2);
    host.session.handle({ t: 'start' });
    host.session.handle({ t: 'action', action: { type: 'aim', dir: 'S' } });
    host.session.handle({ t: 'action', action: { type: 'pass' } });
    others[0]!.session.handle({ t: 'action', action: { type: 'pass' } });
    expect(others[0]!.room.execution?.base.plans).toEqual({ P1: 'S' });
    // P1 は (0,0) から南へ。線がないのでその場に留まり、向きだけ南になる
    vi.advanceTimersByTime(OPTS.stepMs + OPTS.settleMs);
    expect(others[0]!.room.game?.packets[0]).toMatchObject({ position: { x: 0, y: 0 }, heading: 'S' });
    expect(others[0]!.room.game?.plans).toEqual({});
  });

  it('交代の待機中でも、次の手番の人は矢印を選べる（線の編集はできない）', () => {
    manager = new RoomManager({ ...OPTS, handoverMs: 5_000 });
    const { host } = setupRoom(2);
    host.session.handle({ t: 'start' });
    expect(host.room.handoverRemainingMs).toBe(5_000);
    host.session.handle({ t: 'action', action: { type: 'aim', dir: 'S' } });
    expect(host.room.game?.plans).toEqual({ P1: 'S' });
    expect(host.room.handoverRemainingMs).not.toBeNull();
    host.session.handle({ t: 'action', action: { type: 'edit', adds: [[{ x: 0, y: 0 }, { x: 1, y: 0 }]], removes: [] } });
    expect(host.lastError).toBe('action_rejected');
  });
});
