import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createStandardGame,
  currentPlayer,
  upcomingTurns,
  type GameState,
  type ScheduleEntry,
} from '../src/index.js';

function ok(result: ReturnType<typeof applyAction>): GameState {
  if (!result.ok) throw new Error(`action failed: ${result.error}`);
  return result.state;
}

const pass = (s: GameState) => ok(applyAction(s, { type: 'pass', player: currentPlayer(s)! }));

/** 予定を読みやすい文字列にする（手番はプレイヤーID、ラウンドの終わりは「/R」） */
const show = (entries: readonly ScheduleEntry[]) =>
  entries.map((e) => (e.kind === 'turn' ? e.player : `/${e.round}${e.last ? '!' : ''}`)).join(' ');

describe('upcomingTurns', () => {
  const game = createStandardGame(['P1', 'P2', 'P3', 'P4']);

  it('今のラウンドの手番順に続けて、先のラウンドを座席を1つずらした順で並べる', () => {
    expect(show(upcomingTurns(game, 2))).toBe('P1 P2 P3 P4 /1 P2 P3 P4 P1 /2 P3 P4 P1 P2 /3');
  });

  it('手番を終えた人は今のラウンドから消える', () => {
    const s = pass(pass(game));
    expect(show(upcomingTurns(s, 1))).toBe('P3 P4 /1 P2 P3 P4 P1 /2');
  });

  it('実行フェーズ中は今のラウンドの終わりから始まる', () => {
    let s = game;
    while (s.phase === 'edit') s = pass(s);
    expect(s.phase).toBe('execute');
    expect(show(upcomingTurns(s, 1))).toBe('/1 P2 P3 P4 P1 /2');
  });

  it('最終ラウンドより先は出さず、最終ラウンドの終わりに印をつける', () => {
    const short = createStandardGame(['P1', 'P2'], { maxRounds: 2 });
    expect(show(upcomingTurns(short, 5))).toBe('P1 P2 /1 P2 P1 /2!');
  });

  it('配送完了者は先のラウンドから除く', () => {
    const s: GameState = { ...game, deliveries: [{ player: 'P3', round: 1, step: 1 }] };
    expect(show(upcomingTurns(s, 1))).toBe('P1 P2 P3 P4 /1 P2 P4 P1 /2');
  });

  it('先を見ないとき（0）は今のラウンドだけ', () => {
    expect(show(upcomingTurns(game, 0))).toBe('P1 P2 P3 P4 /1');
  });

  it('試合が終わっていれば空', () => {
    expect(upcomingTurns({ ...game, phase: 'finished' }, 3)).toEqual([]);
  });
});
