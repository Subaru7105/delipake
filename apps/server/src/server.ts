import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { ServerMessage } from '@delipake/protocol';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ErrorMonitor } from './errors.js';
import { createApiHandler, type ApiLimits } from './api.js';
import { TokenBucket } from './limits.js';
import { RoomManager, type ManagerLimits } from './manager.js';
import { Residents, type ResidentOptions } from './residents.js';
import { DEFAULT_ROOM_OPTIONS, type RoomOptions } from './room.js';
import { createStaticHandler } from './static.js';
import type { UserStore } from './store.js';
import { parseClientMessage } from './validate.js';

export const WS_PATH = '/ws';
/** 1メッセージの上限。編集操作程度なら十分。 */
const MAX_PAYLOAD = 4 * 1024;
const HEARTBEAT_MS = 25_000;
/**
 * 1接続の受信の上限：ふだんは毎秒 MESSAGE_RATE 通まで、短い連打は MESSAGE_BURST 通まで。
 * 構築を一筆書きでなぞると1マスごとに送るので、指を速く動かしても引っかからない余裕を持たせる。
 */
const MESSAGE_RATE = 20;
const MESSAGE_BURST = 60;
/** 送りすぎの知らせは、この間隔より頻繁には送らない */
const RATE_NOTICE_MS = 1_000;

export interface ServerOptions {
  /** ビルド済み Web クライアントの場所。省略時は配信しない。 */
  readonly webRoot?: string;
  readonly room?: Partial<RoomOptions>;
  readonly limits?: Partial<ManagerLimits>;
  /**
   * リバースプロキシの後ろで動かすとき true：接続元を X-Forwarded-For の先頭から取る。
   * 直接公開するときは false（ヘッダーは偽れるので信用しない）。
   */
  readonly trustProxy?: boolean;
  /** アカウントの保存先。省略時はアカウントなし（/api/* も使えない） */
  readonly store?: UserStore;
  /** /api/stats を見るための鍵（省略時は /api/stats を使えない） */
  readonly statsKey?: string;
  /** 開発者のアカウントのユーザID（8桁。プロフィールに dev を付ける） */
  readonly devUserIds?: readonly string[];
  readonly apiLimits?: Partial<ApiLimits>;
  /** エラーの記録と通知。省略時は記録しない */
  readonly errors?: ErrorMonitor;
  /** 常駐CPU（公開の部屋を開いたり入ったりする）。省略時は動かさない */
  readonly residents?: Partial<ResidentOptions>;
}

export function createGameServer(opts: ServerOptions = {}): { http: Server; manager: RoomManager } {
  const manager = new RoomManager({ ...DEFAULT_ROOM_OPTIONS, ...opts.room }, opts.limits, Date.now, opts.store ?? null);
  const residents = opts.residents ? new Residents(manager, opts.residents) : null;
  residents?.start();
  const serveStatic = opts.webRoot ? createStaticHandler(opts.webRoot) : null;
  const api = opts.store ? createApiHandler(opts.store, { statsKey: opts.statsKey, devUserIds: opts.devUserIds, limits: opts.apiLimits ?? {}, errors: opts.errors }) : null;

  /** 接続元。プロキシの後ろなら X-Forwarded-For の先頭（直接公開ならヘッダーは偽れるので信用しない） */
  const clientOf = (req: IncomingMessage): string => {
    const forwarded = opts.trustProxy ? req.headers['x-forwarded-for'] : undefined;
    return (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim() || req.socket.remoteAddress || '';
  };

  const http = createServer((req, res) => {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, rooms: manager.roomCount }));
      return;
    }
    // 公開ルームの一覧（タイトル画面の「募集中の部屋」。WebSocket につながずに見られるように）
    if (req.method === 'GET' && req.url?.split('?')[0] === '/api/rooms') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(manager.listPublicRooms()));
      return;
    }
    if (req.url?.startsWith('/api/')) {
      if (api) void api(req, res, clientOf(req));
      else res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'not_found' }));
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

  wss.on('connection', (ws, req) => {
    alive.set(ws, true);
    ws.on('pong', () => alive.set(ws, true));

    const send = (msg: ServerMessage) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    };
    const session = manager.connect(send, clientOf(req));
    const bucket = new TokenBucket(MESSAGE_BURST, MESSAGE_RATE);
    let noticedAt = -Infinity;

    ws.on('message', (data, isBinary) => {
      if (!bucket.take()) {
        const now = Date.now();
        if (now - noticedAt >= RATE_NOTICE_MS) {
          noticedAt = now;
          send({ t: 'error', code: 'rate_limited' });
        }
        return;
      }
      const msg = isBinary ? null : parseClientMessage(data.toString());
      if (!msg) {
        send({ t: 'error', code: 'bad_message' });
        return;
      }
      try {
        session.handle(msg);
      } catch (e) {
        // 1通の処理の失敗でサーバー全体を落とさない（記録して知らせ、接続はそのまま）
        if (opts.errors) void opts.errors.reportServer(e, `ws ${msg.t}`);
        else console.error('message handling failed', e);
        send({ t: 'error', code: 'bad_message' });
      }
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
    residents?.stop();
    clearInterval(heartbeat);
    wss.close();
  });

  return { http, manager };
}
