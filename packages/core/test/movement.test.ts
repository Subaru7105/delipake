import { describe, expect, it } from 'vitest';
import {
  EdgeIndex,
  chooseDirection,
  createGame,
  previewPath,
  runPacket,
  movementContext,
  type Edge,
  type Point,
} from '../src/index.js';

const p = (x: number, y: number): Point => ({ x, y });
const e = (a: Point, b: Point): Edge => ({ a, b, owner: null });

describe('chooseDirection（直進優先ルール）', () => {
  const center = p(2, 2);
  const N = e(center, p(2, 1));
  const E = e(center, p(3, 2));
  const S = e(center, p(2, 3));
  const W = e(center, p(1, 2));

  it('直進できるなら直進する', () => {
    expect(chooseDirection(new EdgeIndex([N, E, S, W]), center, 'N')).toBe('N');
  });
  it('直進できなければ右折を優先する', () => {
    expect(chooseDirection(new EdgeIndex([E, S, W]), center, 'N')).toBe('E');
  });
  it('直進も右折もできなければ左折する', () => {
    expect(chooseDirection(new EdgeIndex([S, W]), center, 'N')).toBe('W');
  });
  it('行き止まりでは引き返す', () => {
    expect(chooseDirection(new EdgeIndex([S]), center, 'N')).toBe('S');
  });
  it('どこにもエッジがなければ null', () => {
    expect(chooseDirection(new EdgeIndex([]), center, 'N')).toBeNull();
  });
  it('右折・左折は進行方向に対して相対的に決まる', () => {
    // 東向きの右は南、左は北
    expect(chooseDirection(new EdgeIndex([N, S]), center, 'E')).toBe('S');
    expect(chooseDirection(new EdgeIndex([N, W]), center, 'E')).toBe('N');
  });
});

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

describe('runPacket', () => {
  it('指定歩数だけ進む', () => {
    const g = lineGame([[p(0, 2), p(1, 2)], [p(1, 2), p(2, 2)], [p(2, 2), p(3, 2)], [p(3, 2), p(4, 2)]]);
    const run = previewPath(g, 'A');
    expect(run.moves.map((m) => m.to)).toEqual([p(1, 2), p(2, 2), p(3, 2)]);
    expect(run.final).toMatchObject({ position: p(3, 2), heading: 'E', status: 'moving' });
  });

  it('自分の宛先に着いたら残り歩数を破棄して配送完了', () => {
    const g = lineGame([[p(0, 2), p(1, 2)], [p(1, 2), p(2, 2)], [p(2, 2), p(3, 2)], [p(3, 2), p(4, 2)]], 10);
    const run = previewPath(g, 'A');
    expect(run.moves).toHaveLength(4);
    expect(run.moves.at(-1)?.outcome).toBe('delivered');
    expect(run.final.status).toBe('delivered');
  });

  it('他人の宛先に着いたら誤配送で停止する', () => {
    // A: (0,2)→(1,2)→(2,2) 直進できず右折(S)不可、左折(N)で (2,1)→(2,0)=Bの宛先
    const g = lineGame([[p(0, 2), p(1, 2)], [p(1, 2), p(2, 2)], [p(2, 2), p(2, 1)], [p(2, 1), p(2, 0)]], 10);
    const run = previewPath(g, 'A');
    expect(run.moves.map((m) => m.outcome)).toEqual(['moved', 'moved', 'moved', 'misdelivered']);
    expect(run.final).toMatchObject({ position: p(2, 0), heading: 'N', status: 'misdelivered' });
  });

  it('誤配送からは向きを保って再出発する', () => {
    const g = lineGame([[p(2, 0), p(2, 1)], [p(2, 0), p(3, 0)]]);
    const ctx = movementContext(g);
    // 北向きで (2,0) に停止中：直進(N)なし → 右折(E)で (3,0) へ
    const run = runPacket({ player: 'A', position: p(2, 0), heading: 'N', status: 'misdelivered' }, ctx);
    expect(run.moves[0]).toMatchObject({ from: p(2, 0), to: p(3, 0), heading: 'E', outcome: 'moved' });
  });

  it('送信元サーバーは素通りする', () => {
    // B の送信元 (0,4) を A が通過する
    const g = lineGame([[p(0, 2), p(0, 3)], [p(0, 3), p(0, 4)], [p(0, 4), p(1, 4)]]);
    const ctx = movementContext(g);
    const run = runPacket({ player: 'A', position: p(0, 2), heading: 'S', status: 'moving' }, ctx);
    expect(run.moves.map((m) => m.outcome)).toEqual(['moved', 'moved', 'moved']);
    expect(run.final.position).toEqual(p(1, 4));
  });

  it('孤立ノードではその場に留まる', () => {
    const g = lineGame([]);
    const run = previewPath(g, 'A');
    expect(run.moves).toEqual([{ player: 'A', from: p(0, 2), to: p(0, 2), heading: 'E', outcome: 'stuck' }]);
    expect(run.final.position).toEqual(p(0, 2));
  });

  it('配送完了済みのパケットは動かない', () => {
    const g = lineGame([[p(4, 2), p(3, 2)]]);
    const run = runPacket({ player: 'A', position: p(4, 2), heading: 'E', status: 'delivered' }, movementContext(g));
    expect(run.moves).toEqual([]);
  });
});
