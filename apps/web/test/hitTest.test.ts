import { createStandardGame } from '@delipake/core';
import { describe, expect, it } from 'vitest';
import {
  bubbleFor,
  dragTarget,
  nearestEdge,
  normalizeSlot,
  pressTarget,
  SELECT_R,
} from '../src/components/board/hitTest';
import { CELL, toPx } from '../src/geometry';

const game = createStandardGame(['P1', 'P2']);
const pt = (x: number, y: number) => ({ x, y });
/** 盤面上の点 (x, y) の SVG 座標 */
const px = (x: number, y: number) => ({ x: toPx(x), y: toPx(y) });

describe('pressTarget（押した場所）', () => {
  it('点の近くならなぞり始めの点になり、線の候補にはしない', () => {
    const at = px(3, 3);
    expect(pressTarget(game.config, game.edges, { x: at.x + 5, y: at.y })).toEqual({ node: pt(3, 3), slot: null });
  });

  it('線の途中を押すと、その線を選ぶ候補になる', () => {
    const r = pressTarget(game.config, game.edges, { x: toPx(3) + 4, y: toPx(0) + CELL / 2 });
    expect(r.node).toBeNull();
    expect(r.slot).toEqual({ a: pt(3, 0), b: pt(3, 1) });
  });

  it('盤面の外の点は選ばない', () => {
    expect(pressTarget(game.config, game.edges, px(-1, 0)).node).toBeNull();
  });
});

describe('nearestEdge', () => {
  it('SELECT_R より遠い線は選ばない', () => {
    const at = { x: toPx(3) + SELECT_R + 1, y: toPx(0) + CELL / 2 };
    expect(nearestEdge(game.edges, at)).toBeNull();
  });
});

describe('dragTarget（なぞる先）', () => {
  it('半マス以上引くと、引いた向きの隣の点に届く', () => {
    const from = pt(2, 2);
    expect(dragTarget(game, from, { x: toPx(2) + CELL * 0.6, y: toPx(2) + 10 })).toEqual(pt(3, 2));
    expect(dragTarget(game, from, { x: toPx(2) + 10, y: toPx(2) - CELL * 0.6 })).toEqual(pt(2, 1));
  });

  it('半マス未満ならまだ届かない', () => {
    expect(dragTarget(game, pt(2, 2), { x: toPx(2) + CELL * 0.4, y: toPx(2) })).toBeNull();
  });

  it('盤面の外へは届かない', () => {
    expect(dragTarget(game, pt(0, 0), { x: toPx(0) - CELL, y: toPx(0) })).toBeNull();
  });
});

describe('bubbleFor（選んだ線の吹き出し）', () => {
  const horizontal = normalizeSlot(pt(1, 3), pt(0, 3));
  const vertical = normalizeSlot(pt(3, 1), pt(3, 0));

  it('向きをそろえる（左上が a）', () => {
    expect(horizontal).toEqual({ a: pt(0, 3), b: pt(1, 3) });
  });

  it('横線は上、縦線は右に出す。盤面の端では反対側', () => {
    expect(bubbleFor(game, horizontal, [], []).side).toBe('up');
    expect(bubbleFor(game, vertical, [], []).side).toBe('right');
    expect(bubbleFor(game, { a: pt(0, 0), b: pt(1, 0) }, [], []).side).toBe('down');
    expect(bubbleFor(game, { a: pt(6, 0), b: pt(6, 1) }, [], []).side).toBe('left');
  });

  it('線の状態で文言を変える', () => {
    expect(bubbleFor(game, vertical, [], [])).toMatchObject({ label: '✂ 切る', tone: 'cut' });
    expect(bubbleFor(game, vertical, [], [[pt(3, 1), pt(3, 0)]])).toMatchObject({ label: '切るのをやめる', tone: 'undo' });
    const empty = { a: pt(0, 0), b: pt(1, 0) };
    expect(bubbleFor(game, empty, [[pt(0, 0), pt(1, 0)]], [])).toMatchObject({ label: 'つなぐのをやめる' });
    expect(bubbleFor(game, vertical, [[pt(3, 0), pt(3, 1)]], [])).toMatchObject({ label: '重ね塗りをやめる' });
  });

  it('吹き出しの位置は線の中央', () => {
    const b = bubbleFor(game, vertical, [], []);
    expect([b.x, b.y]).toEqual([toPx(3), (toPx(0) + toPx(1)) / 2]);
  });
});
