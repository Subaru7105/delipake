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
    // 開始直後は交代の待機。手番の人が「すぐ始める」で切り上げてから操作する
    expect(started.room.handoverRemainingMs).toBeGreaterThan(0);
    a.send({ t: 'ready' });
    a.send({ t: 'action', action: { type: 'edit', adds: [[{ x: 0, y: 0 }, { x: 1, y: 0 }]], remove: null } });
    a.send({ t: 'action', action: { type: 'pass' } });
    const updated = await b.waitFor(
      (m): m is Extract<ServerMessage, { t: 'room' }> => m.t === 'room' && (m.room.game?.turnIndex ?? 0) === 1,
    );
    expect(updated.room.game?.edges.at(-1)?.owner).toBe('P1');

    a.ws.close();
    b.ws.close();
  });

  it('不正なメッセージには bad_message を返す', async () => {
    const c = await connect();
    c.ws.send('{"t":"hack"}');
    expect((await c.waitFor(isError)).code).toBe('bad_message');
    c.ws.close();
  });
});
