import { applyAction, createStandardGame, currentPlayer, type GameState } from '@delipake/core';
import { describe, expect, it } from 'vitest';
import { applied, BOTS, botPlan } from '../src/cpu/bots';

/** 決まった値を順に返す乱数（テストで結果を固定する） */
function seeded(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/** あなた（P1）がパスして、最初のボット（P2）の番にする */
function botTurn(players = 4): GameState {
  const g = createStandardGame(['P1', 'P2', 'P3', 'P4'].slice(0, players));
  const r = applyAction(g, { type: 'pass', player: 'P1' });
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

describe('botPlan（ボットの1手番の予定）', () => {
  it('考える間を置いて向きを決め、最後は必ず手番終了', () => {
    const game = botTurn();
    const plan = botPlan('k', game, 'P2', seeded());
    expect(plan.steps[0]![0]).toBeGreaterThanOrEqual(900);
    expect(plan.steps[0]![0]).toBeLessThanOrEqual(1900);
    expect(plan.steps.at(-1)![1]).toEqual({ type: 'pass', player: 'P2' });
    expect(plan.next).toBe(0);
  });

  it('予定の操作はすべて、順に適用できる', () => {
    for (let seed = 1; seed <= 30; seed++) {
      let game: GameState | null = botTurn();
      const plan = botPlan('k', game, 'P2', seeded(seed));
      for (const [wait, action] of plan.steps) {
        expect(wait).toBeGreaterThanOrEqual(0);
        const r = applyAction(game!, action);
        expect(r.ok, `seed ${seed}: ${JSON.stringify(action)}`).toBe(true);
        game = applied(action)(game);
      }
      // 手番終了で次の人へ移る
      expect(currentPlayer(game!)).toBe('P3');
    }
  });

  it('つなぐ線は1本ずつ増やして見せる', () => {
    const game: GameState = { ...botTurn(), savedAdds: { P2: 2 } };
    for (let seed = 1; seed <= 30; seed++) {
      const edits = botPlan('k', game, 'P2', seeded(seed))
        .steps.map(([, a]) => a)
        .filter((a) => a.type === 'edit');
      edits.forEach((a, i) => {
        if (a.type !== 'edit' || a.removes.length > 0) return;
        expect(a.adds).toHaveLength(i + 1);
      });
    }
  });

  it('ボットは3人ぶん、名前と性格がある', () => {
    expect(BOTS).toHaveLength(3);
    for (const b of BOTS) expect(b.aggression).toBeGreaterThan(0);
  });
});

describe('applied', () => {
  it('無効な手は無視して、元の状態のまま', () => {
    const game = botTurn();
    expect(applied({ type: 'pass', player: 'P4' })(game)).toBe(game);
    expect(applied({ type: 'pass', player: 'P1' })(null)).toBeNull();
  });
});
