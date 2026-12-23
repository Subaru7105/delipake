import type { RaceFrame } from '@delipake/core';
import { describe, expect, it } from 'vitest';
import { commentText, frameEvents } from './commentary';

const p = (x: number, y: number) => ({ x, y });
const move = (player: string, extra: Record<string, unknown> = {}) => ({
  player,
  from: p(0, 0),
  to: p(1, 0),
  checkpoint: null,
  finished: false,
  trapped: null,
  ...extra,
});
const names: Record<string, string> = { P1: 'あなた', P2: 'ガムテ', P3: 'クラフト', P4: 'ポスト' };
const nameOf = (id: string) => names[id] ?? id;

describe('実況：1歩ぶんの出来事を拾う', () => {
  it('検問の足止め・電子署名の素通り・ゴールを、起きた点と一緒に拾う。自分が関わるものは mine', () => {
    const frame = {
      step: 1,
      moves: [move('P2', { trapped: 'P1', to: p(3, 2) }), move('P3', { signed: 'P4', to: p(5, 1) }), move('P4', { finished: true, to: p(24, 5) })],
    } as unknown as RaceFrame;
    const ev = frameEvents(frame, 'P1', new Set());
    expect(ev.map((e) => [e.kind, e.at, e.mine])).toEqual([
      ['trap', p(3, 2), true],
      ['signature', p(5, 1), false],
      ['goal', p(24, 5), false],
    ]);
    expect(ev.map((e) => commentText(e, nameOf))).toEqual(['おっと、ガムテがあなたの検問に捕まった！', 'クラフト、電子署名で検問をすり抜けた！', 'ポスト、ゴールイン！']);
  });

  it('VPN の特急は1ターンに1人1回だけ', () => {
    const seen = new Set<string>();
    const frame = { step: 1, moves: [move('P2', { vpn: true })] } as unknown as RaceFrame;
    expect(frameEvents(frame, 'P1', seen).map((e) => e.kind)).toEqual(['vpn']);
    expect(frameEvents(frame, 'P1', seen)).toEqual([]);
  });

  it('ウイルス：検問で足止め・盾ではじく（はじかれた点）・ぶつかって再送', () => {
    const frame = {
      step: 2,
      moves: [],
      viruses: [
        { id: 1, from: p(9, 2), to: p(10, 2), hits: [], trapped: 'P4' },
        { id: 2, from: p(14, 3), to: p(13, 3), hits: [], shielded: ['P1'], bounce: p(14, 3) },
        { id: 3, from: p(18, 2), to: p(18, 3), hits: ['P3'] },
      ],
    } as unknown as RaceFrame;
    const ev = frameEvents(frame, 'P1', new Set());
    expect(ev.map((e) => [e.kind, e.at, e.mine])).toEqual([
      ['virusTrap', p(10, 2), false],
      ['shield', p(14, 3), true],
      ['virus', p(18, 3), false],
    ]);
    expect(ev.map((e) => commentText(e, nameOf))).toEqual(['ポストの検問、ウイルスをがっちりブロック！', 'あなたの盾がウイルスをはね返した！', 'あーっと！クラフトがウイルスに捕まって再送！']);
  });

  it('観戦（me がいない）では、どれも mine にならない', () => {
    const frame = { step: 1, moves: [move('P2', { trapped: 'P1' })] } as unknown as RaceFrame;
    expect(frameEvents(frame, null, new Set())[0]!.mine).toBe(false);
  });
});
