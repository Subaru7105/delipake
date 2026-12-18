import { describe, expect, it } from 'vitest';
import { normalizeName, parseClientMessage } from '../src/validate.js';

describe('parseClientMessage', () => {
  it('正しいメッセージを受け付ける', () => {
    expect(parseClientMessage('{"t":"create","name":"a"}')).toEqual({ t: 'create', name: 'a' });
    expect(parseClientMessage('{"t":"ready"}')).toEqual({ t: 'ready' });
    expect(parseClientMessage('{"t":"action","action":{"type":"aim","dir":"W"}}')).toEqual({
      t: 'action',
      action: { type: 'aim', dir: 'W' },
    });
    expect(
      parseClientMessage('{"t":"action","action":{"type":"edit","adds":[[{"x":0,"y":1},{"x":1,"y":1}]],"removes":[],"player":"P2"}}'),
    ).toEqual({ t: 'action', action: { type: 'edit', adds: [[{ x: 0, y: 1 }, { x: 1, y: 1 }]], removes: [] } });
  });

  it('クライアントが送ったプレイヤーIDは無視する', () => {
    const msg = parseClientMessage('{"t":"action","action":{"type":"pass","player":"P2"}}');
    expect(msg).toEqual({ t: 'action', action: { type: 'pass' } });
  });

  it('不正な形式を拒否する', () => {
    for (const raw of [
      'not json',
      '[]',
      '{"t":"unknown"}',
      '{"t":"join","code":1,"name":"a"}',
      '{"t":"action","action":{"type":"edit","adds":[[{"x":0.5,"y":0},{"x":1,"y":0}]],"removes":[]}}',
      '{"t":"action","action":{"type":"edit","adds":[[{"x":"0","y":0},{"x":1,"y":0}]],"removes":[]}}',
      '{"t":"action","action":{"type":"edit","adds":[[{"x":0,"y":0}]],"removes":[]}}',
      '{"t":"action","action":{"type":"edit","add":null}}',
      '{"t":"action","action":{"type":"edit","adds":[],"removes":null}}',
      '{"t":"action","action":{"type":"edit","adds":[],"remove":null}}',
      '{"t":"action","action":{"type":"edit","adds":null,"removes":[]}}',
      '{"t":"action","action":{"type":"edit","adds":[[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}]],"removes":[]}}',
      '{"t":"action","action":{"type":"add","a":{"x":0,"y":0},"b":{"x":1,"y":0}}}',
      '{"t":"action","action":{"type":"teleport"}}',
      '{"t":"action","action":{"type":"aim","dir":"NE"}}',
    ]) {
      expect(parseClientMessage(raw), raw).toBeNull();
    }
  });
});

describe('normalizeName', () => {
  it('前後の空白と制御文字を除く', () => {
    expect(normalizeName('  デリ\u0000パケ  ')).toBe('デリパケ');
  });
  it('空や長すぎる名前を拒否する', () => {
    expect(normalizeName('   ')).toBeNull();
    expect(normalizeName('あ'.repeat(13))).toBeNull();
    expect(normalizeName('あ'.repeat(12))).toBe('あ'.repeat(12));
  });
});
