import { describe, expect, it } from 'vitest';
import {
  addLimit,
  cutLimit,
  edgeKey,
  layersOf,
  manhattan,
  applyAction,
  createGame,
  createStandardGame,
  currentPlayer,
  executeRound,
  edgesWithTurnEdits,
  withTurnEdits,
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

  it('標準配置は上下対称で、全員が同じ条件になる', () => {
    const g = createStandardGame(['A', 'B', 'C', 'D']);
    const lengths = ['A', 'B', 'C', 'D'].map((id) => previewPath(g, id).moves.length);
    expect(new Set(lengths).size).toBe(1);
    // 左端から出発して右端の宛先へ。全員の距離は等しく、上の人は下寄りへ・下の人は上寄りへ向かう
    for (const pk of g.packets) {
      const dest = g.servers.find((sv) => sv.kind === 'destination' && sv.player === pk.player)!.node;
      expect(pk.position.x).toBe(0);
      expect(pk.heading).toBe('E');
      expect(dest.x).toBe(g.config.width - 1);
      expect(manhattan(pk.position, dest)).toBe(11);
      expect(Math.sign(dest.y - 2)).toBe(-Math.sign(pk.position.y - 2));
    }
  });
});

describe('applyAction', () => {
  const g = createStandardGame(['A', 'B', 'C', 'D']);
  const edit = (player: string, add: [Point, Point] | null, remove: [Point, Point] | null = null) =>
    ({ type: 'edit', player, adds: add ? [add] : [], removes: remove ? [remove] : [] }) as const;
  const NONE = { adds: [], removes: [] };

  it('つなぐ線は下書きになり、手番終了で盤面に反映されて所有者が記録される', () => {
    const s1 = ok(applyAction(g, edit('A', [p(0, 0), p(1, 0)])));
    expect(currentPlayer(s1)).toBe('A');
    expect(s1.edges).toBe(g.edges);
    expect(edgesWithTurnEdits(s1).at(-1)).toEqual({ a: p(0, 0), b: p(1, 0), owner: 'A' });
    const s2 = ok(applyAction(s1, { type: 'pass', player: 'A' }));
    expect(currentPlayer(s2)).toBe('B');
    expect(s2.edges.at(-1)).toEqual({ a: p(0, 0), b: p(1, 0), owner: 'A' });
    expect(s2.turnEdits).toEqual(NONE);
  });

  it('切る線は手番終了まで残り、終了で消える（誰の線でも、向きは問わない）', () => {
    const s1 = ok(applyAction(g, edit('A', null, [p(4, 4), p(4, 3)])));
    expect(s1.edges).toHaveLength(g.edges.length);
    expect(withTurnEdits(s1).edges).toHaveLength(g.edges.length - 1);
    const s2 = ok(applyAction(s1, { type: 'pass', player: 'A' }));
    expect(s2.edges).toHaveLength(g.edges.length - 1);
  });

  it('つなぐ1本＋切る1本を同じ手番に下書きでき、何度でも書き換え（元に戻す）できる', () => {
    const s1 = ok(applyAction(g, edit('A', [p(0, 0), p(1, 0)], [p(4, 3), p(4, 4)])));
    const s2 = ok(applyAction(s1, edit('A', [p(0, 1), p(1, 1)], [p(4, 3), p(4, 4)])));
    const s3 = ok(applyAction(s2, edit('A', null, null)));
    expect(s3.turnEdits).toEqual(NONE);
    const s4 = ok(applyAction(s2, { type: 'pass', player: 'A' }));
    expect(s4.edges).toHaveLength(g.edges.length);
    expect(s4.edges.at(-1)).toEqual({ a: p(0, 1), b: p(1, 1), owner: 'A' });
  });

  it('不正な操作を拒否する', () => {
    expect(applyAction(g, { type: 'pass', player: 'B' })).toEqual({ ok: false, error: 'not_your_turn' });
    expect(applyAction(g, edit('A', [p(0, 0), p(1, 1)]))).toEqual({ ok: false, error: 'not_adjacent' });
    expect(applyAction(g, edit('A', [p(8, 0), p(9, 0)]))).toEqual({ ok: false, error: 'out_of_bounds' });
    expect(applyAction(g, edit('A', null, [p(0, 0), p(1, 0)]))).toEqual({ ok: false, error: 'edge_not_found' });
    // ためていなければ、つなげるのは1本まで
    expect(
      applyAction(g, { type: 'edit', player: 'A', adds: [[p(0, 0), p(1, 0)], [p(0, 1), p(1, 1)]], removes: [] }),
    ).toEqual({ ok: false, error: 'too_many_adds' });
    // 切れるのも1本まで
    expect(
      applyAction(g, { type: 'edit', player: 'A', adds: [], removes: [[p(4, 3), p(4, 4)], [p(4, 2), p(4, 3)]] }),
    ).toEqual({ ok: false, error: 'too_many_removes' });
  });

  describe('重ね塗り', () => {
    // (4,3)-(4,4) は初期線（中央の列）
    const initial = [p(4, 3), p(4, 4)] as [Point, Point];
    const find = (s: GameState) => s.edges.find((e) => edgeKey(e.a, e.b) === edgeKey(initial[0], initial[1]));

    it('線がある場所につなぐと、重なりが増えて塗った人の線になる', () => {
      const s = ok(applyAction(ok(applyAction(g, edit('A', initial))), { type: 'pass', player: 'A' }));
      expect(find(s)).toEqual({ a: initial[0], b: initial[1], owner: 'A', layers: 2 });
      expect(s.edges).toHaveLength(g.edges.length);
    });

    it('重ね塗りした線は1回切られても残り、もう1回切ると消える', () => {
      let s = ok(applyAction(ok(applyAction(g, edit('A', initial))), { type: 'pass', player: 'A' }));
      s = ok(applyAction(ok(applyAction(s, edit('B', null, initial))), { type: 'pass', player: 'B' }));
      expect(find(s)).toEqual({ a: initial[0], b: initial[1], owner: 'A' });
      expect(layersOf(find(s)!)).toBe(1);
      s = ok(applyAction(ok(applyAction(s, edit('C', null, initial))), { type: 'pass', player: 'C' }));
      expect(find(s)).toBeUndefined();
    });

    it('同じ手番に同じ線を重ね塗りして切ることはできない', () => {
      expect(applyAction(g, edit('A', initial, initial))).toEqual({ ok: false, error: 'same_edge_twice' });
    });
  });

  describe('パスでつなぐ回数をためる', () => {
    const two = createStandardGame(['A', 'B']);
    /** A と B が順に手番を終え、次のラウンドへ進める */
    const round = (s: GameState, a: Parameters<typeof applyAction>[1] | null = null) => {
      let t = a ? ok(applyAction(s, a)) : s;
      t = ok(applyAction(t, { type: 'pass', player: currentPlayer(t)! }));
      t = ok(applyAction(t, { type: 'pass', player: currentPlayer(t)! }));
      return executeRound(t).state;
    };
    const twoAdds = [[p(0, 0), p(1, 0)], [p(0, 1), p(1, 1)]] as const;

    it('何もしないで手番を終えると +1 され、上限は maxSavedAdds', () => {
      let s = round(two);
      expect(s.savedAdds).toEqual({ A: 1, B: 1 });
      s = round(s);
      s = round(s);
      expect(s.savedAdds).toEqual({ A: 2, B: 2 });
      expect(addLimit(s, 'A')).toBe(3);
    });

    it('ためた分だけ多くつなげ、つなぐと（一部だけでも）0 に戻る', () => {
      let s = round(two); // A:1（2ラウンド目は B から）
      s = ok(applyAction(s, { type: 'pass', player: 'B' }));
      expect(currentPlayer(s)).toBe('A');
      s = ok(applyAction(s, { type: 'edit', player: 'A', adds: twoAdds, removes: [] }));
      s = ok(applyAction(s, { type: 'pass', player: 'A' }));
      expect(s.edges.filter((e) => e.owner === 'A')).toHaveLength(2);
      expect(s.savedAdds.A).toBe(0);
      expect(s.savedAdds.B).toBe(2);
    });

    it('切るだけの手番では、つなぐ回数は増えも減りもしない', () => {
      let s = round(two); // A:1, B:1
      s = ok(applyAction(s, { type: 'edit', player: 'B', adds: [], removes: [[p(4, 3), p(4, 4)]] }));
      s = ok(applyAction(s, { type: 'pass', player: 'B' }));
      expect(s.savedAdds.B).toBe(1);
      expect(s.savedCuts.B).toBe(0);
    });

    it('パスすると切る回数も +1 され、ためた分だけ多く切れる。切ると 0 に戻る', () => {
      let s = round(two);
      expect(s.savedCuts).toEqual({ A: 1, B: 1 });
      expect(cutLimit(s, 'B')).toBe(2);
      const cuts = [[p(4, 3), p(4, 4)], [p(4, 2), p(4, 3)]] as const;
      s = ok(applyAction(s, { type: 'edit', player: 'B', adds: [], removes: cuts }));
      s = ok(applyAction(s, { type: 'pass', player: 'B' }));
      expect(s.edges).toHaveLength(two.edges.length - 2);
      expect(s.savedCuts.B).toBe(0);
      // つなぐ回数はそのまま
      expect(s.savedAdds.B).toBe(1);
    });

    it('同じ線を2回つなぐことはできない', () => {
      const s = round(two);
      const dup = [[p(0, 0), p(1, 0)], [p(1, 0), p(0, 0)]] as const;
      expect(applyAction(ok(applyAction(s, { type: 'pass', player: 'B' })), { type: 'edit', player: 'A', adds: dup, removes: [] }))
        .toEqual({ ok: false, error: 'same_edge_twice' });
    });
  });

  it('元の state を変更しない', () => {
    const before = JSON.stringify(g);
    applyAction(g, edit('A', [p(0, 0), p(1, 0)]));
    expect(JSON.stringify(g)).toBe(before);
  });

  it('全員が手番を終えると実行フェーズになり、編集できなくなる', () => {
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

  it('手番でないプレイヤーも方向を選べる（手番は進まない）', () => {
    const s = ok(applyAction(g, { type: 'aim', player: 'B', dir: 'N' }));
    expect(s.plans).toEqual({ B: 'N' });
    expect(currentPlayer(s)).toBe('A');
  });

  it('配送を終えた人・参加していない人・不正な方向は拒否する', () => {
    const done: GameState = { ...g, packets: g.packets.map((pk) => (pk.player === 'B' ? { ...pk, status: 'delivered' } : pk)) };
    expect(applyAction(done, { type: 'aim', player: 'B', dir: 'N' })).toEqual({ ok: false, error: 'no_packet' });
    expect(applyAction(g, { type: 'aim', player: 'Z', dir: 'N' })).toEqual({ ok: false, error: 'no_packet' });
    expect(applyAction(g, { type: 'aim', player: 'A', dir: 'X' as 'N' })).toEqual({ ok: false, error: 'bad_direction' });
  });

  it('選んだ方向で実行され、実行後は選択が消えて向きだけが残る', () => {
    // A は (0,0) 東向き。南に線を足してから南を選ぶ
    let s = ok(applyAction(g, { type: 'aim', player: 'A', dir: 'S' }));
    s = ok(applyAction(s, { type: 'edit', player: 'A', adds: [[p(0, 0), p(0, 1)]], removes: [] }));
    s = ok(applyAction(s, { type: 'pass', player: 'A' }));
    s = ok(applyAction(s, { type: 'pass', player: 'B' }));
    const { state } = executeRound(s);
    expect(state.packets[0]).toMatchObject({ position: p(0, 1), heading: 'S' });
    expect(state.plans).toEqual({});

    // 次のラウンドは選ばなくても南へ進もうとする（線がないので留まる）
    const { state: next } = executeRound(passAll(state));
    expect(next.packets[0]).toMatchObject({ position: p(0, 1), heading: 'S' });
  });
});

describe('executeRound', () => {
  it('既定では1ラウンドに1マス。全パケットを同時に進め、手番をローテーションする', () => {
    const g = createStandardGame(['A', 'B', 'C', 'D']);
    expect(g.config).toMatchObject({ stepsPerExecution: 1, maxRounds: 20 });
    // A だけ右に線をつなぐ
    const edited = ok(applyAction(g, { type: 'edit', player: 'A', adds: [[p(0, 0), p(1, 0)]], removes: [] }));
    const { state, frames } = executeRound(passAll(edited));
    expect(frames).toHaveLength(1);
    expect(frames[0]!.moves).toHaveLength(4);
    // 線のある A は右へ1マス進み、線のない人は留まる
    expect(state.packets.map((pk) => pk.position)).toEqual([p(1, 0), p(0, 4), p(0, 1), p(0, 3)]);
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
    g = ok(applyAction(g, { type: 'edit', player: 'A', adds: [], removes: [[p(2, 2), p(3, 2)]] }));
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
