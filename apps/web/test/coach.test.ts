import { describe, expect, it } from 'vitest';
import {
  COACH_DONE,
  COACH_STEPS,
  coachAcknowledge,
  coachAfterEdit,
  coachAfterTurn,
  parseCoachStage,
} from '../src/game/coach';

const none = { adds: 0, removing: false, aimChanged: false };

describe('操作の案内の進み方', () => {
  it('案内は4つ', () => {
    expect(COACH_STEPS).toHaveLength(COACH_DONE);
  });

  it('つなぐ → 向き → 手番終了と、操作に合わせて進む', () => {
    expect(coachAfterEdit(0, none)).toBe(0);
    expect(coachAfterEdit(0, { ...none, adds: 1 })).toBe(1);
    expect(coachAfterEdit(1, { ...none, adds: 1 })).toBe(1);
    expect(coachAfterEdit(1, { ...none, aimChanged: true })).toBe(2);
    // 手番終了の案内は、手番が終わるまで進まない
    expect(coachAfterEdit(2, { adds: 1, removing: true, aimChanged: true })).toBe(2);
  });

  it('手番が終わると、次の手番で「切る」の案内。それを見た手番が終わればおしまい', () => {
    expect(coachAfterTurn(1)).toBe(3);
    expect(coachAfterTurn(2)).toBe(3);
    expect(coachAfterTurn(3)).toBe(COACH_DONE);
  });

  it('つなぐ前に手番を終えたら、次の手番でもう一度つなぐ案内', () => {
    expect(coachAfterTurn(0)).toBe(0);
  });

  it('「切る」の案内は、切ればおしまい', () => {
    expect(coachAfterEdit(3, { ...none, removing: true })).toBe(COACH_DONE);
  });

  it('「わかった」は、向きなら手番終了へ、切るならおしまい', () => {
    expect(coachAcknowledge(1)).toBe(2);
    expect(coachAcknowledge(3)).toBe(COACH_DONE);
  });

  it('保存した値が壊れていたら最初から', () => {
    expect(parseCoachStage(null)).toBe(0);
    expect(parseCoachStage('2')).toBe(2);
    expect(parseCoachStage('4')).toBe(COACH_DONE);
    expect(parseCoachStage('9')).toBe(0);
    expect(parseCoachStage('abc')).toBe(0);
    expect(parseCoachStage('1.5')).toBe(0);
  });
});
