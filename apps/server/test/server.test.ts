import type { AddressInfo } from 'node:net';
import type { ServerMessage } from '@delipake/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createGameServer, WS_PATH } from '../src/server.js';

let url: string;
let close: () => Promise<void>;

beforeAll(async () => {
  const { http } = createGameServer();
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}${WS_PATH}`;
  close = () => new Promise((r) => http.close(() => r()));
});
afterAll(async () => {
  await close();
});

/** 実際の WebSocket で接続し、条件に合うメッセージを待てるクライアント */
async function connect() {
  const ws = new WebSocket(url);
  const inbox: ServerMessage[] = [];
  const waiters: { pred: (m: ServerMessage) => boolean; resolve: (m: ServerMessage) => void }[] = [];
  ws.on('message', (data) => {
    const msg = JSON.parse(data.toString()) as ServerMessage;
    inbox.push(msg);
    for (const w of [...waiters]) {
      if (w.pred(msg)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.resolve(msg);
      }
    }
  });
  await new Promise((r) => ws.once('open', r));
  return {
    ws,
    send: (msg: unknown) => ws.send(JSON.stringify(msg)),
    waitFor: <T extends ServerMessage>(pred: (m: ServerMessage) => m is T) =>
      new Promise<T>((resolve) => {
        const hit = inbox.find(pred);
        if (hit) resolve(hit);
        else waiters.push({ pred, resolve: resolve as (m: ServerMessage) => void });
      }),
  };
}

const isWelcome = (m: ServerMessage): m is Extract<ServerMessage, { t: 'welcome' }> => m.t === 'welcome';
const isError = (m: ServerMessage): m is Extract<ServerMessage, { t: 'error' }> => m.t === 'error';
const isGameRoom = (m: ServerMessage): m is Extract<ServerMessage, { t: 'room' }> => m.t === 'room' && m.room.game !== null;

describe('WebSocket サーバー', () => {
  it('2人が接続して試合を始め、操作が相手に届く', async () => {
    const a = await connect();
    a.send({ t: 'create', name: 'Alice' });
    const { code } = await a.waitFor(isWelcome);

    const b = await connect();
    b.send({ t: 'join', code, name: 'Bob' });
    expect((await b.waitFor(isWelcome)).playerId).toBe('P2');

    a.send({ t: 'start' });
    const started = await b.waitFor(isGameRoom);
    expect(started.room.game?.phase).toBe('build');
    a.send({ t: 'action', action: { type: 'build', adds: [[{ x: 0, y: 0 }, { x: 1, y: 0 }]] } });
    a.send({ t: 'action', action: { type: 'done' } });
    b.send({ t: 'action', action: { type: 'done' } });
    const updated = await b.waitFor(
      (m): m is Extract<ServerMessage, { t: 'room' }> => m.t === 'room' && m.room.game?.phase === 'route',
    );
    expect(updated.room.game?.edges.some((e) => e.layers.includes('P1'))).toBe(true);

    a.ws.close();
    b.ws.close();
  });

  it('送りすぎると rate_limited を返し、そのメッセージは処理しない', async () => {
    const c = await connect();
    for (let i = 0; i < 100; i++) c.ws.send('{"t":"start"}');
    expect((await c.waitFor((m): m is Extract<ServerMessage, { t: 'error' }> => m.t === 'error' && m.code === 'rate_limited')).code).toBe('rate_limited');
    c.ws.close();
  });

  it('不正なメッセージには bad_message を返す', async () => {
    const c = await connect();
    c.ws.send('{"t":"hack"}');
    expect((await c.waitFor(isError)).code).toBe('bad_message');
    c.ws.close();
  });

  it('公開ルームの一覧は HTTP の /api/rooms でも見られる（アカウントの保存先がなくても）', async () => {
    const http = url.replace('ws://', 'http://').replace(WS_PATH, '');
    const a = await connect();
    a.send({ t: 'create', name: 'Alice', visibility: 'public' });
    const { code } = await a.waitFor(isWelcome);
    const res = await fetch(`${http}/api/rooms`);
    expect(res.status).toBe(200);
    const rooms = (await res.json()) as { code: string; hostName: string; players: number }[];
    expect(rooms.find((r) => r.code === code)).toMatchObject({ hostName: 'Alice', players: 1 });
    a.ws.close();
  });
});
