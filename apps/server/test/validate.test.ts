import { describe, expect, it } from 'vitest';
import { normalizeName, parseClientMessage } from '../src/validate.js';

describe('parseClientMessage', () => {
  it('正しいメッセージを受け付ける', () => {
    expect(parseClientMessage('{"t":"create","name":"a"}')).toEqual({ t: 'create', name: 'a' });
    expect(parseClientMessage('{"t":"action","action":{"type":"done"}}')).toEqual({ t: 'action', action: { type: 'done' } });
    expect(parseClientMessage('{"t":"course","course":"wide"}')).toBeNull();
    expect(parseClientMessage('{"t":"addBot"}')).toEqual({ t: 'addBot' });
    expect(parseClientMessage('{"t":"setItem","item":"signature"}')).toEqual({ t: 'setItem', item: 'signature' });
    expect(parseClientMessage('{"t":"setItem","item":"trap"}')).toEqual({ t: 'setItem', item: 'trap' });
    expect(parseClientMessage('{"t":"setItem","item":"vpn"}')).toEqual({ t: 'setItem', item: 'vpn' });
    expect(parseClientMessage('{"t":"setItem","item":"bomb"}')).toBeNull();
    expect(parseClientMessage('{"t":"create","name":"a","visibility":"public"}')).toEqual({ t: 'create', name: 'a', visibility: 'public' });
    expect(parseClientMessage('{"t":"create","name":"a","visibility":"secret"}')).toBeNull();
    expect(parseClientMessage('{"t":"listRooms"}')).toEqual({ t: 'listRooms' });
    expect(parseClientMessage('{"t":"setVisibility","visibility":"private"}')).toEqual({ t: 'setVisibility', visibility: 'private' });
    expect(parseClientMessage('{"t":"setVisibility","visibility":1}')).toBeNull();
    expect(parseClientMessage('{"t":"removeBot","playerId":"P3"}')).toEqual({ t: 'removeBot', playerId: 'P3' });
    expect(parseClientMessage('{"t":"removeBot"}')).toBeNull();
    expect(
      parseClientMessage('{"t":"action","action":{"type":"build","adds":[[{"x":0,"y":1},{"x":1,"y":1}]],"removes":[],"player":"P2"}}'),
    ).toEqual({ t: 'action', action: { type: 'build', adds: [[{ x: 0, y: 1 }, { x: 1, y: 1 }]] } });
    expect(parseClientMessage('{"t":"action","action":{"type":"build","adds":[],"trap":{"x":2,"y":3}}}')).toEqual({
      t: 'action',
      action: { type: 'build', adds: [], trap: { x: 2, y: 3 } },
    });
    expect(parseClientMessage('{"t":"action","action":{"type":"build","adds":[],"trap":null}}')).toEqual({
      t: 'action',
      action: { type: 'build', adds: [], trap: null },
    });
    expect(parseClientMessage('{"t":"action","action":{"type":"route","route":[{"x":0,"y":0},{"x":1,"y":0}]}}')).toEqual({
      t: 'action',
      action: { type: 'route', route: [{ x: 0, y: 0 }, { x: 1, y: 0 }] },
    });
  });

  it('クライアントが送ったプレイヤーIDは無視する', () => {
    const msg = parseClientMessage('{"t":"action","action":{"type":"done","player":"P2"}}');
    expect(msg).toEqual({ t: 'action', action: { type: 'done' } });
  });

  it('不正な形式を拒否する', () => {
    for (const raw of [
      'not json',
      '[]',
      '{"t":"unknown"}',
      '{"t":"ready"}',
      '{"t":"course","course":"huge"}',
      '{"t":"join","code":1,"name":"a"}',
      '{"t":"action","action":{"type":"build","adds":[[{"x":0.5,"y":0},{"x":1,"y":0}]]}}',
      '{"t":"action","action":{"type":"build","adds":[[{"x":"0","y":0},{"x":1,"y":0}]]}}',
      '{"t":"action","action":{"type":"build","adds":[[{"x":0,"y":0}]]}}',
      '{"t":"action","action":{"type":"build","adds":null}}',
      '{"t":"action","action":{"type":"build","adds":[],"trap":"here"}}',
      '{"t":"action","action":{"type":"build","adds":[[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}],[{"x":0,"y":0},{"x":1,"y":0}]]}}',
      '{"t":"action","action":{"type":"route","route":[{"x":0}]}}',
      '{"t":"action","action":{"type":"route","route":null}}',
      '{"t":"action","action":{"type":"pass"}}',
      '{"t":"action","action":{"type":"aim","dir":"N"}}',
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
