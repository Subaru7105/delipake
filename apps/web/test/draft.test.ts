import { createStandardGame, type GameState, type TurnEdits } from '@delipake/core';
import { describe, expect, it } from 'vitest';
import { cutEdit, drawEdit, EMPTY_EDITS, sameEdits, usedAny } from '../src/game/draft';
import type { Slot } from '../src/geometry';

const slot = (ax: number, ay: number, bx: number, by: number): Slot => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } });
const game = createStandardGame(['P1', 'P2']);
/** 初期配置の中央の十字にある線 */
const existing = slot(4, 0, 4, 1);
const empty1 = slot(0, 0, 1, 0);
const empty2 = slot(1, 0, 2, 0);
const empty3 = slot(0, 1, 1, 1);

function drawn(g: GameState, current: TurnEdits, s: Slot): TurnEdits {
  const r = drawEdit(g, 'P1', current, s);
  if (!r.ok) throw new Error(r.notice);
  return r.next;
}

describe('drawEdit（なぞってつなぐ）', () => {
  it('空いている場所はつなぐ予定になる', () => {
    expect(drawn(game, EMPTY_EDITS, empty1).adds).toEqual([[empty1.a, empty1.b]]);
  });

  it('つなげる本数を超えると、最後の1本と入れ替える', () => {
    const once = drawn(game, EMPTY_EDITS, empty1);
    expect(drawn(game, once, empty2).adds).toEqual([[empty2.a, empty2.b]]);
  });

  it('パスでためていると、その分だけ多くつなげる', () => {
    const saved: GameState = { ...game, savedAdds: { P1: 1 } };
    const two = drawn(saved, drawn(saved, EMPTY_EDITS, empty1), empty2);
    expect(two.adds).toHaveLength(2);
    // 上限（1 + 1 本）に達した後は、2本目と入れ替わる
    expect(drawn(saved, two, empty3).adds).toEqual([[empty1.a, empty1.b], [empty3.a, empty3.b]]);
  });

  it('すでに線がある場所は重ね塗りの予定になる', () => {
    expect(drawn(game, EMPTY_EDITS, existing).adds).toEqual([[existing.a, existing.b]]);
  });

  it('切る予定の線は重ね塗りできず、理由を返す', () => {
    const r = drawEdit(game, 'P1', cutEdit(game, 'P1', EMPTY_EDITS, existing), existing);
    expect(!r.ok && r.notice).toContain('切る予定です');
  });

  it('もうつなぐ予定の場所は理由を返す', () => {
    const once = drawn({ ...game, savedAdds: { P1: 1 } }, EMPTY_EDITS, empty1);
    const r = drawEdit({ ...game, savedAdds: { P1: 1 } }, 'P1', once, empty1);
    expect(!r.ok && r.notice).toBe('その線はもうつなぐ予定です');
  });
});

describe('cutEdit（選んだ線の吹き出し）', () => {
  const cut = (g: GameState, current: TurnEdits, s: Slot) => cutEdit(g, 'P1', current, s);
  const other = slot(4, 1, 4, 2);

  it('普通の線は切る予定にする', () => {
    expect(cut(game, EMPTY_EDITS, existing).removes).toEqual([[existing.a, existing.b]]);
  });

  it('切る予定の線をもう一度選ぶと取りやめる', () => {
    expect(cut(game, cut(game, EMPTY_EDITS, existing), existing)).toEqual(EMPTY_EDITS);
  });

  it('切れる本数を超えると、最後の1本と入れ替わる', () => {
    expect(cut(game, cut(game, EMPTY_EDITS, existing), other).removes).toEqual([[other.a, other.b]]);
  });

  it('パスでためていると、その分だけ多く切れる', () => {
    const saved: GameState = { ...game, savedCuts: { P1: 1 } };
    expect(cut(saved, cut(saved, EMPTY_EDITS, existing), other).removes).toEqual([
      [existing.a, existing.b],
      [other.a, other.b],
    ]);
  });

  it('この手番でつなぐ予定の線は、つなぐのを取りやめる', () => {
    const once = drawn(game, EMPTY_EDITS, empty1);
    expect(cut(game, once, empty1)).toEqual(EMPTY_EDITS);
  });
});

describe('sameEdits / usedAny', () => {
  it('同じ下書きかを比べる', () => {
    const once = drawn(game, EMPTY_EDITS, empty1);
    expect(sameEdits(once, { adds: [[empty1.a, empty1.b]], removes: [] })).toBe(true);
    expect(sameEdits(once, EMPTY_EDITS)).toBe(false);
  });

  it('つなぐか切るかを1つでも下書きしていれば true', () => {
    expect(usedAny(game)).toBe(false);
    expect(usedAny({ ...game, turnEdits: cutEdit(game, 'P1', EMPTY_EDITS, existing) })).toBe(true);
  });
});
