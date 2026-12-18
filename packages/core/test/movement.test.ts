import { describe, expect, it } from 'vitest';
import { simulateExecution } from '../src/movement.js';
import {
  createGame,
  previewPath,
  runPacket,
  movementContext,
  type Edge,
  type Point,
} from '../src/index.js';

const p = (x: number, y: number): Point => ({ x, y });
const e = (a: Point, b: Point): Edge => ({ a, b, owner: null });

/** 5×5 盤面。A は (0,2) から東へ、宛先 (4,2)。B の宛先は (2,0)。 */
function lineGame(edges: [Point, Point][], steps = 3) {
  return createGame({
    config: { width: 5, height: 5, stepsPerExecution: steps },
    players: [
      { id: 'A', source: p(0, 2), heading: 'E', destination: p(4, 2) },
      { id: 'B', source: p(0, 4), heading: 'E', destination: p(2, 0) },
    ],
    initialEdges: edges,
  });
}

const LINE: [Point, Point][] = [[p(0, 2), p(1, 2)], [p(1, 2), p(2, 2)], [p(2, 2), p(3, 2)], [p(3, 2), p(4, 2)]];

describe('runPacket（矢印の方向へ進む）', () => {
  it('向いている方向に線があれば、その方向へ指定歩数だけ進む', () => {
    const run = previewPath(lineGame(LINE), 'A');
    expect(run.moves.map((m) => m.to)).toEqual([p(1, 2), p(2, 2), p(3, 2)]);
    expect(run.final).toMatchObject({ position: p(3, 2), heading: 'E', status: 'moving' });
  });

  it('1ラウンド1マスの設定では1歩だけ進む', () => {
    const run = previewPath(lineGame(LINE, 1), 'A');
    expect(run.moves).toEqual([{ player: 'A', from: p(0, 2), to: p(1, 2), heading: 'E', outcome: 'moved' }]);
  });

  it('自動では曲がらない：向いている方向に線がなければ、ほかに線があってもその場に留まる', () => {
    // (1,2) から北にしか線がない
    const g = lineGame([[p(0, 2), p(1, 2)], [p(1, 2), p(1, 1)]]);
    const run = previewPath(g, 'A');
    expect(run.moves.map((m) => m.outcome)).toEqual(['moved', 'stuck']);
    expect(run.final.position).toEqual(p(1, 2));
  });

  it('矢印で選んだ方向へ進み、向きが更新される', () => {
    const g = lineGame([[p(0, 2), p(0, 1)], [p(0, 1), p(0, 0)]]);
    const run = runPacket(g.packets[0]!, movementContext(g), 'N');
    expect(run.moves.map((m) => m.outcome)).toEqual(['moved', 'moved', 'stuck']);
    expect(run.final).toMatchObject({ position: p(0, 0), heading: 'N' });
  });

  it('選んだ方向に線がなければ留まり、向きは選んだ方向になる', () => {
    const g = lineGame(LINE);
    const run = runPacket(g.packets[0]!, movementContext(g), 'S');
    expect(run.moves).toEqual([{ player: 'A', from: p(0, 2), to: p(0, 2), heading: 'S', outcome: 'stuck' }]);
    expect(run.final).toMatchObject({ position: p(0, 2), heading: 'S' });
  });

  it('自分の宛先に着いたら残り歩数を破棄して配送完了', () => {
    const run = previewPath(lineGame(LINE, 10), 'A');
    expect(run.moves).toHaveLength(4);
    expect(run.moves.at(-1)?.outcome).toBe('delivered');
    expect(run.final.status).toBe('delivered');
  });

  it('他人の宛先に着いたら誤配送で停止し、次は向きを保って再出発する', () => {
    // B の宛先 (2,0) へ北向きに入る
    const g = lineGame([[p(2, 2), p(2, 1)], [p(2, 1), p(2, 0)]], 10);
    const ctx = movementContext(g);
    const run = runPacket({ player: 'A', position: p(2, 2), heading: 'N', status: 'moving' }, ctx);
    expect(run.moves.map((m) => m.outcome)).toEqual(['moved', 'misdelivered']);
    expect(run.final).toMatchObject({ position: p(2, 0), heading: 'N', status: 'misdelivered' });

    const g2 = lineGame([[p(2, 0), p(3, 0)]]);
    const again = runPacket(run.final, movementContext(g2), 'E');
    expect(again.moves[0]).toMatchObject({ from: p(2, 0), to: p(3, 0), outcome: 'moved' });
  });

  it('送信元サーバーは素通りする', () => {
    // B の送信元 (0,4) を A が南向きに通過する
    const g = lineGame([[p(0, 2), p(0, 3)], [p(0, 3), p(0, 4)]]);
    const run = runPacket({ player: 'A', position: p(0, 2), heading: 'S', status: 'moving' }, movementContext(g));
    expect(run.moves.map((m) => m.outcome)).toEqual(['moved', 'moved', 'stuck']);
    expect(run.final.position).toEqual(p(0, 4));
  });

  it('配送完了済みのパケットは動かない', () => {
    const g = lineGame([[p(4, 2), p(3, 2)]]);
    const run = runPacket({ player: 'A', position: p(4, 2), heading: 'W', status: 'delivered' }, movementContext(g));
    expect(run.moves).toEqual([]);
  });
});

describe('simulateExecution', () => {
  it('矢印を選んだ人はその方向、選んでいない人は前回の向きで進む', () => {
    const g = lineGame([...LINE, [p(0, 4), p(1, 4)], [p(0, 2), p(0, 1)]], 1);
    const { packets } = simulateExecution({ ...g, plans: { A: 'N' } });
    expect(packets.find((pk) => pk.player === 'A')).toMatchObject({ position: p(0, 1), heading: 'N' });
    expect(packets.find((pk) => pk.player === 'B')).toMatchObject({ position: p(1, 4), heading: 'E' });
  });
});
