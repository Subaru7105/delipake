import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createGame,
  createStandardGame,
  currentPlayer,
  executeRound,
  remainingEdits,
  previewPath,
  type GameState,
  type Point,
} from '../src/index.js';

const p = (x: number, y: number): Point => ({ x, y });

function ok(result: ReturnType<typeof applyAction>): GameState {
  if (!result.ok) throw new Error(`action failed: ${result.error}`);
  return result.state;
}

/** 現在の手番から順に全員パスして実行フェーズへ進める */
function passAll(state: GameState): GameState {
  let s = state;
  while (s.phase === 'edit') s = ok(applyAction(s, { type: 'pass', player: currentPlayer(s)! }));
  return s;
}

describe('createGame', () => {
  it('サーバー・パケット・手番を初期化する', () => {
    const g = createStandardGame(['A', 'B', 'C', 'D']);
    expect(g.phase).toBe('edit');
    expect(g.round).toBe(1);
    expect(g.turnOrder).toEqual(['A', 'B', 'C', 'D']);
    expect(g.servers).toHaveLength(8);
    expect(g.packets.every((pk) => pk.status === 'moving')).toBe(true);
    expect(g.edges.every((e) => e.owner === null)).toBe(true);
  });

  it('サーバーの重複や盤外配置を拒否する', () => {
    expect(() =>
      createGame({
        players: [
          { id: 'A', source: p(0, 0), heading: 'E', destination: p(1, 0) },
          { id: 'B', source: p(1, 0), heading: 'E', destination: p(2, 0) },
        ],
      }),
    ).toThrow(/overlap/);
    expect(() =>
      createGame({ players: [{ id: 'A', source: p(-1, 0), heading: 'E', destination: p(1, 0) }] }),
    ).toThrow(/out of bounds/);
  });

  it('標準配置は回転対称で全員が同じ条件になる', () => {
    const g = createStandardGame(['A', 'B', 'C', 'D']);
    const lengths = ['A', 'B', 'C', 'D'].map((id) => previewPath(g, id).moves.length);
    expect(new Set(lengths).size).toBe(1);
  });
});

describe('applyAction', () => {
  const g = createStandardGame(['A', 'B', 'C', 'D']);

  it('手番のプレイヤーが線を追加でき、所有者が記録される（切る枠が残るので手番は続く）', () => {
    const s = ok(applyAction(g, { type: 'add', player: 'A', a: p(0, 0), b: p(1, 0) }));
    expect(s.edges.at(-1)).toEqual({ a: p(0, 0), b: p(1, 0), owner: 'A' });
    expect(currentPlayer(s)).toBe('A');
    expect(remainingEdits(s)).toEqual({ add: false, remove: true });
  });

  it('他人の線や初期線を削除できる（向きは問わない）', () => {
    const s1 = ok(applyAction(g, { type: 'add', player: 'A', a: p(0, 0), b: p(1, 0) }));
    const s1b = ok(applyAction(s1, { type: 'pass', player: 'A' }));
    const s2 = ok(applyAction(s1b, { type: 'remove', player: 'B', a: p(1, 0), b: p(0, 0) }));
    expect(s2.edges).toHaveLength(g.edges.length);
    const s3 = ok(applyAction(ok(applyAction(s2, { type: 'pass', player: 'B' })), { type: 'remove', player: 'C', a: p(3, 3), b: p(3, 4) }));
    expect(s3.edges).toHaveLength(g.edges.length - 1);
  });

  it('不正な操作を拒否する', () => {
    expect(applyAction(g, { type: 'pass', player: 'B' })).toEqual({ ok: false, error: 'not_your_turn' });
    expect(applyAction(g, { type: 'add', player: 'A', a: p(0, 0), b: p(1, 1) })).toEqual({ ok: false, error: 'not_adjacent' });
    expect(applyAction(g, { type: 'add', player: 'A', a: p(6, 0), b: p(7, 0) })).toEqual({ ok: false, error: 'out_of_bounds' });
    expect(applyAction(g, { type: 'add', player: 'A', a: p(3, 3), b: p(3, 4) })).toEqual({ ok: false, error: 'edge_exists' });
    expect(applyAction(g, { type: 'remove', player: 'A', a: p(0, 0), b: p(1, 0) })).toEqual({ ok: false, error: 'edge_not_found' });
  });

  it('1手番に「つなぐ1本＋切る1本」まで。どちらが先でもよく、両方使うと次の人の番になる', () => {
    const s1 = ok(applyAction(g, { type: 'remove', player: 'A', a: p(3, 3), b: p(3, 4) }));
    expect(currentPlayer(s1)).toBe('A');
    expect(applyAction(s1, { type: 'remove', player: 'A', a: p(3, 2), b: p(3, 3) })).toEqual({ ok: false, error: 'remove_used' });
    const s2 = ok(applyAction(s1, { type: 'add', player: 'A', a: p(0, 0), b: p(1, 0) }));
    expect(currentPlayer(s2)).toBe('B');
    expect(s2.turnEdits).toEqual({ add: null, remove: null });
    expect(remainingEdits(s2)).toEqual({ add: true, remove: true });

    const t1 = ok(applyAction(g, { type: 'add', player: 'A', a: p(0, 0), b: p(1, 0) }));
    expect(applyAction(t1, { type: 'add', player: 'A', a: p(0, 1), b: p(1, 1) })).toEqual({ ok: false, error: 'add_used' });
  });

  it('同じ手番でつないだ線をすぐ切ったり、切った線をつなぎ直したりはできない', () => {
    const s1 = ok(applyAction(g, { type: 'add', player: 'A', a: p(0, 0), b: p(1, 0) }));
    expect(applyAction(s1, { type: 'remove', player: 'A', a: p(1, 0), b: p(0, 0) })).toEqual({ ok: false, error: 'same_edge_twice' });
    const t1 = ok(applyAction(g, { type: 'remove', player: 'A', a: p(3, 3), b: p(3, 4) }));
    expect(applyAction(t1, { type: 'add', player: 'A', a: p(3, 4), b: p(3, 3) })).toEqual({ ok: false, error: 'same_edge_twice' });
  });

  it('1本だけ編集してパスすると、残りの枠を使わずに手番を終える', () => {
    const s1 = ok(applyAction(g, { type: 'add', player: 'A', a: p(0, 0), b: p(1, 0) }));
    const s2 = ok(applyAction(s1, { type: 'pass', player: 'A' }));
    expect(currentPlayer(s2)).toBe('B');
    expect(s2.edges).toHaveLength(g.edges.length + 1);
    expect(s2.turnEdits).toEqual({ add: null, remove: null });
  });

  it('元の state を変更しない', () => {
    const before = JSON.stringify(g);
    applyAction(g, { type: 'add', player: 'A', a: p(0, 0), b: p(1, 0) });
    expect(JSON.stringify(g)).toBe(before);
  });

  it('全員が1手ずつ行動すると実行フェーズになり、編集できなくなる', () => {
    const s = passAll(g);
    expect(s.phase).toBe('execute');
    expect(applyAction(s, { type: 'pass', player: 'A' })).toEqual({ ok: false, error: 'not_edit_phase' });
  });
});

describe('矢印（aim）', () => {
  const g = createStandardGame(['A', 'B']);

  it('手番のプレイヤーは手番を消費せずに何度でも方向を選び直せる', () => {
    const s1 = ok(applyAction(g, { type: 'aim', player: 'A', dir: 'N' }));
    const s2 = ok(applyAction(s1, { type: 'aim', player: 'A', dir: 'S' }));
    expect(s2.plans).toEqual({ A: 'S' });
    expect(currentPlayer(s2)).toBe('A');
  });

  it('手番でないプレイヤーや不正な方向は拒否する', () => {
    expect(applyAction(g, { type: 'aim', player: 'B', dir: 'N' })).toEqual({ ok: false, error: 'not_your_turn' });
    expect(applyAction(g, { type: 'aim', player: 'A', dir: 'X' as 'N' })).toEqual({ ok: false, error: 'bad_direction' });
  });

  it('選んだ方向で実行され、実行後は選択が消えて向きだけが残る', () => {
    // A は (0,3) 東向き。北に線を足してから北を選ぶ
    let s = ok(applyAction(g, { type: 'aim', player: 'A', dir: 'N' }));
    s = ok(applyAction(s, { type: 'add', player: 'A', a: p(0, 3), b: p(0, 2) }));
    s = ok(applyAction(s, { type: 'pass', player: 'A' }));
    s = ok(applyAction(s, { type: 'pass', player: 'B' }));
    const { state } = executeRound(s);
    expect(state.packets[0]).toMatchObject({ position: p(0, 2), heading: 'N' });
    expect(state.plans).toEqual({});

    // 次のラウンドは選ばなくても北へ進もうとする（線がないので留まる）
    const { state: next } = executeRound(passAll(state));
    expect(next.packets[0]).toMatchObject({ position: p(0, 2), heading: 'N' });
  });
});

describe('executeRound', () => {
  it('既定では1ラウンドに1マス。全パケットを同時に進め、手番をローテーションする', () => {
    const g = createStandardGame(['A', 'B', 'C', 'D']);
    expect(g.config).toMatchObject({ stepsPerExecution: 1, maxRounds: 20 });
    const { state, frames } = executeRound(passAll(g));
    expect(frames).toHaveLength(1);
    expect(frames[0]!.moves).toHaveLength(4);
    // 全員が内側へ1マス進む
    expect(state.packets.map((pk) => pk.position)).toEqual([p(1, 3), p(3, 1), p(5, 3), p(3, 5)]);
    expect(state.round).toBe(2);
    expect(state.turnOrder).toEqual(['B', 'C', 'D', 'A']);
  });

  it('編集フェーズ中は実行できない', () => {
    expect(() => executeRound(createStandardGame(['A', 'B']))).toThrow();
  });

  /** A: (0,0)→東へ、宛先 (2,0)。B: (0,2)→東へ、宛先 (3,2)。 */
  function raceGame(maxRounds = 10) {
    return createGame({
      config: { width: 4, height: 3, stepsPerExecution: 3, maxRounds },
      players: [
        { id: 'A', source: p(0, 0), heading: 'E', destination: p(2, 0) },
        { id: 'B', source: p(0, 2), heading: 'E', destination: p(3, 2) },
      ],
      initialEdges: [
        [p(0, 0), p(1, 0)], [p(1, 0), p(2, 0)],
        [p(0, 2), p(1, 2)], [p(1, 2), p(2, 2)], [p(2, 2), p(3, 2)],
      ],
    });
  }

  it('配送完了者は編集から外れ、全員到達で終了し歩数で順位が付く', () => {
    const { state } = executeRound(passAll(raceGame()));
    expect(state.phase).toBe('finished');
    expect(state.deliveries).toEqual([
      { player: 'A', round: 1, step: 2 },
      { player: 'B', round: 1, step: 3 },
    ]);
    expect(state.ranking).toEqual([['A'], ['B']]);
  });

  it('配送完了したプレイヤーは次ラウンドの手番に含まれない', () => {
    // B の経路を切っておく
    let g = raceGame();
    g = ok(applyAction(g, { type: 'remove', player: 'A', a: p(2, 2), b: p(3, 2) }));
    g = ok(applyAction(g, { type: 'pass', player: 'A' }));
    g = ok(applyAction(g, { type: 'pass', player: 'B' }));
    const { state } = executeRound(g);
    expect(state.phase).toBe('edit');
    expect(state.turnOrder).toEqual(['B']);
  });

  it('最大ラウンドに達したら未到達者は残り距離で順位付けされる', () => {
    const g = createGame({
      config: { width: 5, height: 5, maxRounds: 1 },
      players: [
        { id: 'A', source: p(0, 0), heading: 'E', destination: p(4, 4) },
        { id: 'B', source: p(0, 4), heading: 'E', destination: p(4, 0) },
        { id: 'C', source: p(2, 2), heading: 'E', destination: p(3, 2) },
      ],
      initialEdges: [[p(0, 0), p(1, 0)]],
    });
    const { state } = executeRound(passAll(g));
    expect(state.phase).toBe('finished');
    // A は (1,0) で距離7、B は動けず距離8、C も動けず距離1
    expect(state.ranking).toEqual([['C'], ['A'], ['B']]);
  });
});
