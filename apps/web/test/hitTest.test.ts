import { createStandardGame } from '@delipake/core';
import { describe, expect, it } from 'vitest';
import {
  bubbleFor,
  dragTarget,
  fitBubble,
  nearestEdge,
  normalizeSlot,
  pressTarget,
  SELECT_R,
} from '../src/components/board/hitTest';
import { allSlots, CELL, toPx } from '../src/geometry';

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
    const r = pressTarget(game.config, game.edges, { x: toPx(4) + 4, y: toPx(0) + CELL / 2 });
    expect(r.node).toBeNull();
    expect(r.slot).toEqual({ a: pt(4, 0), b: pt(4, 1) });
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

describe('pressTarget（線のない格子）', () => {
  it('すべての格子を候補にすれば、線のない場所もタップで選べる', () => {
    const r = pressTarget(game.config, allSlots(game.config), { x: (toPx(0) + toPx(1)) / 2, y: toPx(0) + 3 });
    expect(r.slot).toEqual({ a: pt(0, 0), b: pt(1, 0) });
  });
});

describe('bubbleFor（選んだ線の吹き出し）', () => {
  const horizontal = normalizeSlot(pt(1, 3), pt(0, 3));
  const vertical = normalizeSlot(pt(4, 1), pt(4, 0));

  it('向きをそろえる（左上が a）', () => {
    expect(horizontal).toEqual({ a: pt(0, 3), b: pt(1, 3) });
  });

  it('横線は上、縦線は右に出す。盤面の端では反対側', () => {
    expect(bubbleFor(game, horizontal, [], []).side).toBe('up');
    expect(bubbleFor(game, vertical, [], []).side).toBe('right');
    expect(bubbleFor(game, { a: pt(0, 0), b: pt(1, 0) }, [], []).side).toBe('down');
    expect(bubbleFor(game, { a: pt(8, 0), b: pt(8, 1) }, [], []).side).toBe('left');
  });

  it('場所の状態でボタンを変える', () => {
    const labels = (...args: Parameters<typeof bubbleFor>) => bubbleFor(...args).actions.map((a) => `${a.label}:${a.kind}`);
    const empty = { a: pt(0, 0), b: pt(1, 0) };
    expect(labels(game, empty, [], [])).toEqual(['＋ つなぐ:draw']);
    expect(labels(game, vertical, [], [])).toEqual(['✂ 切る:cut', '重ね塗り:draw']);
    expect(labels(game, vertical, [], [[pt(4, 1), pt(4, 0)]])).toEqual(['切るのをやめる:cut']);
    expect(labels(game, empty, [[pt(0, 0), pt(1, 0)]], [])).toEqual(['つなぐのをやめる:cut']);
    expect(labels(game, vertical, [[pt(4, 0), pt(4, 1)]], [])).toEqual(['重ね塗りをやめる:cut']);
  });

  it('吹き出しの位置は線の中央', () => {
    const b = bubbleFor(game, vertical, [], []);
    expect([b.x, b.y]).toEqual([toPx(4), (toPx(0) + toPx(1)) / 2]);
  });
});

describe('fitBubble（盤面からはみ出さない置き方）', () => {
  const size = { w: 160, h: 48 };
  it('入るならそのまま', () => {
    expect(fitBubble('right', { x: 50, y: 200 }, size, 375)).toEqual({ side: 'right', shift: 0 });
    expect(fitBubble('up', { x: 187, y: 200 }, size, 375)).toEqual({ side: 'up', shift: 0 });
  });

  it('右に入らなければ左へ、どちらにも入らなければ上へ', () => {
    expect(fitBubble('right', { x: 300, y: 200 }, size, 375)).toEqual({ side: 'left', shift: 0 });
    const wide = { w: 180, h: 48 };
    expect(fitBubble('right', { x: 187, y: 200 }, wide, 375)).toEqual({ side: 'up', shift: 0 });
    expect(fitBubble('left', { x: 187, y: 30 }, wide, 375)).toEqual({ side: 'down', shift: 0 });
  });

  it('上下に出すときは、はみ出す分だけ横にずらす', () => {
    expect(fitBubble('up', { x: 30, y: 200 }, size, 375)).toEqual({ side: 'up', shift: 54 });
    expect(fitBubble('down', { x: 360, y: 200 }, size, 375)).toEqual({ side: 'down', shift: -69 });
  });
});
