import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createGame,
  createStandardGame,
  currentPlayer,
  decideBotMove,
  executeRound,
  type GameState,
  type Point,
} from '../src/index.js';

const p = (x: number, y: number): Point => ({ x, y });

/** 再現できる乱数（線形合同法） */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function ok(result: ReturnType<typeof applyAction>): GameState {
  if (!result.ok) throw new Error(`action failed: ${result.error}`);
  return result.state;
}

/** ボットの判断どおりに手番を1つ進める */
function playBotTurn(state: GameState, rng: () => number, aggression = 0.6): GameState {
  const player = currentPlayer(state)!;
  const move = decideBotMove(state, player, { rng, aggression });
  expect(move).not.toBeNull();
  let s = ok(applyAction(state, { type: 'aim', player, dir: move!.aim }));
  s = ok(applyAction(s, { type: 'edit', player, adds: move!.adds, removes: move!.removes }));
  return ok(applyAction(s, { type: 'pass', player }));
}

describe('decideBotMove', () => {
  it('線がなければ宛先へ向かう1歩目に線をつなぎ、その方向に矢印を向ける', () => {
    const game = createGame({
      players: [
        { id: 'A', source: p(0, 0), heading: 'E', destination: p(3, 0) },
        { id: 'B', source: p(0, 3), heading: 'E', destination: p(3, 3) },
      ],
    });
    const move = decideBotMove(game, 'A', { rng: seeded(1), aggression: 0 })!;
    expect(move.aim).toBe('E');
    expect(move.adds).toEqual([[p(0, 0), p(1, 0)]]);
    expect(move.removes).toEqual([]);
  });

  it('1歩目に線があれば、その先のまだ線がない場所に先回りしてつなぐ', () => {
    const game = createGame({
      players: [
        { id: 'A', source: p(0, 0), heading: 'E', destination: p(3, 0) },
        { id: 'B', source: p(0, 3), heading: 'E', destination: p(3, 3) },
      ],
      initialEdges: [[p(0, 0), p(1, 0)]],
    });
    const move = decideBotMove(game, 'A', { rng: seeded(1), aggression: 0, saving: 0 })!;
    expect(move.aim).toBe('E');
    expect(move.adds).toEqual([[p(1, 0), p(2, 0)]]);
  });

  it('次の1歩に線があれば、パスしてためることがある。ためた分は先回りに使う', () => {
    const game = createGame({
      players: [
        { id: 'A', source: p(0, 0), heading: 'E', destination: p(4, 0) },
        { id: 'B', source: p(0, 3), heading: 'E', destination: p(3, 3) },
      ],
      initialEdges: [[p(0, 0), p(1, 0)]],
    });
    expect(decideBotMove(game, 'A', { rng: seeded(1), aggression: 0, saving: 1 })).toEqual({ aim: 'E', adds: [], removes: [] });
    const saved = { ...game, savedAdds: { A: 2 } };
    const move = decideBotMove(saved, 'A', { rng: seeded(1), aggression: 0, saving: 0 })!;
    expect(move.adds).toEqual([[p(1, 0), p(2, 0)], [p(2, 0), p(3, 0)], [p(3, 0), p(4, 0)]]);
  });

  it('つなぐ本数が余ったら、道筋の線を重ね塗りして守る', () => {
    const game = createGame({
      players: [
        { id: 'A', source: p(0, 0), heading: 'E', destination: p(2, 0) },
        { id: 'B', source: p(0, 3), heading: 'E', destination: p(3, 3) },
      ],
      initialEdges: [[p(0, 0), p(1, 0)]],
    });
    const move = decideBotMove({ ...game, savedAdds: { A: 1 } }, 'A', { rng: seeded(1), aggression: 0, saving: 0 })!;
    expect(move.adds).toEqual([[p(1, 0), p(2, 0)], [p(0, 0), p(1, 0)]]);
  });

  it('他人の宛先は避けて回り道をする', () => {
    const game = createGame({
      players: [
        { id: 'A', source: p(0, 0), heading: 'E', destination: p(2, 0) },
        { id: 'B', source: p(0, 3), heading: 'E', destination: p(1, 0) },
      ],
    });
    const move = decideBotMove(game, 'A', { rng: seeded(1), aggression: 0 })!;
    expect(move.aim).toBe('S');
  });

  it('邪魔をするときは、相手が次に通りそうな線を切る（自分の道筋は切らない）', () => {
    const game = createGame({
      players: [
        { id: 'A', source: p(0, 0), heading: 'S', destination: p(0, 3) },
        { id: 'B', source: p(3, 3), heading: 'N', destination: p(3, 0) },
      ],
      initialEdges: [
        [p(3, 3), p(3, 2)],
        [p(0, 0), p(0, 1)],
      ],
    });
    const move = decideBotMove(game, 'A', { rng: seeded(1), aggression: 1, saving: 0 })!;
    expect(move.aim).toBe('S');
    expect(move.removes).toEqual([[p(3, 3), p(3, 2)]]);
  });

  it('配送完了したプレイヤーには手を返さない', () => {
    const game = createStandardGame(['P1', 'P2']);
    const done: GameState = {
      ...game,
      packets: game.packets.map((pk) => (pk.player === 'P1' ? { ...pk, status: 'delivered' } : pk)),
    };
    expect(decideBotMove(done, 'P1')).toBeNull();
  });

  it('ボットだけで最後まで対戦でき、手はすべて有効', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const rng = seeded(seed);
      let s = createStandardGame(['P1', 'P2', 'P3', 'P4']);
      while (s.phase !== 'finished') {
        while (s.phase === 'edit') s = playBotTurn(s, rng);
        s = executeRound(s).state;
      }
      expect(s.ranking).not.toBeNull();
      // 邪魔があっても、誰かは宛先に届く
      expect(s.deliveries.length).toBeGreaterThan(0);
    }
  });

  it('邪魔をしなければ全員が最短に近いラウンドで届く', () => {
    const rng = seeded(7);
    let s = createStandardGame(['P1', 'P2', 'P3', 'P4']);
    while (s.phase !== 'finished') {
      while (s.phase === 'edit') s = playBotTurn(s, rng, 0);
      s = executeRound(s).state;
    }
    expect(s.deliveries).toHaveLength(4);
    // 宛先までの距離は 9。1ラウンド1マスなので 9〜数ラウンドで届く
    for (const d of s.deliveries) expect(d.round).toBeLessThanOrEqual(12);
  });
});
