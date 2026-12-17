import { createServer, type Server } from 'node:http';
import type { ServerMessage } from '@delipake/protocol';
import { WebSocketServer, type WebSocket } from 'ws';
import { RoomManager } from './manager.js';
import { DEFAULT_ROOM_OPTIONS, type RoomOptions } from './room.js';
import { createStaticHandler } from './static.js';
import { parseClientMessage } from './validate.js';

export const WS_PATH = '/ws';
/** 1メッセージの上限。編集操作程度なら十分。 */
const MAX_PAYLOAD = 4 * 1024;
const HEARTBEAT_MS = 25_000;

export interface ServerOptions {
  /** ビルド済み Web クライアントの場所。省略時は配信しない。 */
  readonly webRoot?: string;
  readonly room?: Partial<RoomOptions>;
}

export function createGameServer(opts: ServerOptions = {}): { http: Server; manager: RoomManager } {
  const manager = new RoomManager({ ...DEFAULT_ROOM_OPTIONS, ...opts.room });
  const serveStatic = opts.webRoot ? createStaticHandler(opts.webRoot) : null;

  const http = createServer((req, res) => {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, rooms: manager.roomCount }));
      return;
    }
    if (serveStatic) {
      void serveStatic(req, res);
      return;
    }
    res.writeHead(404).end();
  });

  const wss = new WebSocketServer({ server: http, path: WS_PATH, maxPayload: MAX_PAYLOAD });
  const alive = new WeakMap<WebSocket, boolean>();

  wss.on('connection', (ws) => {
    alive.set(ws, true);
    ws.on('pong', () => alive.set(ws, true));

    const send = (msg: ServerMessage) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    };
    const session = manager.connect(send);

    ws.on('message', (data, isBinary) => {
      const msg = isBinary ? null : parseClientMessage(data.toString());
      if (!msg) {
        send({ t: 'error', code: 'bad_message' });
        return;
      }
      session.handle(msg);
    });
    ws.on('close', () => session.close());
    ws.on('error', () => ws.terminate());
  });

  // 応答のない接続（スマホのスリープ等）を検出して切断扱いにする
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.get(ws)) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      ws.ping();
    }
  }, HEARTBEAT_MS);
  http.on('close', () => {
    clearInterval(heartbeat);
    wss.close();
  });

  return { http, manager };
}
