import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AccountProfile, AccountSession } from '@delipake/protocol';
import { WindowLimiter } from './limits.js';
import type { UserStore } from './store.js';
import { normalizeName } from './validate.js';

/**
 * アカウントの HTTP API（/api/*。Web クライアントと同じオリジン）。
 *
 *   POST /api/account          アカウントを作る → AccountSession
 *   GET  /api/me               自分のプロフィール（Authorization: Bearer <token>）→ AccountProfile
 *   PUT  /api/me/name          名前を変える { name } → AccountProfile
 *   POST /api/transfer         引継ぎコードで、この端末へ移す { code } → AccountSession
 *   GET  /api/stats?key=...    アクティブユーザー数（STATS_KEY を設定したときだけ）
 */

/** 本文の上限（名前・コード程度なので小さくてよい） */
const MAX_BODY = 1024;

export interface ApiLimits {
  /** 1つの接続元が windowMs のあいだに作れるアカウントの数 */
  readonly accountsPerClient: number;
  /** 1つの接続元が windowMs のあいだに試せる引継ぎコードの回数（総当たりを防ぐ） */
  readonly transfersPerClient: number;
  readonly windowMs: number;
}

export const DEFAULT_API_LIMITS: ApiLimits = {
  accountsPerClient: 20,
  transfersPerClient: 10,
  windowMs: 10 * 60_000,
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export function createApiHandler(
  store: UserStore,
  opts: { readonly statsKey?: string | undefined; readonly limits?: Partial<ApiLimits> } = {},
): (req: IncomingMessage, res: ServerResponse, client: string) => Promise<void> {
  const limits = { ...DEFAULT_API_LIMITS, ...opts.limits };
  const accounts = new WindowLimiter(limits.accountsPerClient, limits.windowMs);
  const transfers = new WindowLimiter(limits.transfersPerClient, limits.windowMs);

  const route = async (req: IncomingMessage, client: string): Promise<[number, unknown]> => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const method = req.method ?? 'GET';

    if (path === '/api/account' && method === 'POST') {
      if (!accounts.take(client)) throw new HttpError(429, 'rate_limited');
      const created: AccountSession = store.create();
      return [201, created];
    }
    if (path === '/api/me' && method === 'GET') {
      return [200, authorize(req).profile satisfies AccountProfile];
    }
    if (path === '/api/me/name' && method === 'PUT') {
      const user = authorize(req);
      const body = await readJson(req);
      const name = typeof body.name === 'string' ? normalizeName(body.name) : null;
      if (!name) throw new HttpError(400, 'invalid_name');
      return [200, store.rename(user.id, name)!.profile];
    }
    if (path === '/api/transfer' && method === 'POST') {
      if (!transfers.take(client)) throw new HttpError(429, 'rate_limited');
      const body = await readJson(req);
      const moved = typeof body.code === 'string' ? store.redeemTransfer(body.code) : null;
      if (!moved) throw new HttpError(404, 'transfer_not_found');
      return [200, moved];
    }
    if (path === '/api/stats' && method === 'GET') {
      if (!opts.statsKey || !sameSecret(url.searchParams.get('key') ?? '', opts.statsKey)) throw new HttpError(404, 'not_found');
      return [200, store.stats()];
    }
    throw new HttpError(404, 'not_found');
  };

  const authorize = (req: IncomingMessage) => {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const user = store.byToken(token);
    if (!user) throw new HttpError(401, 'unauthorized');
    return user;
  };

  return async (req, res, client) => {
    let status: number;
    let body: unknown;
    try {
      [status, body] = await route(req, client);
    } catch (e) {
      if (e instanceof HttpError) {
        status = e.status;
        body = { error: e.code };
      } else {
        console.error('api error', e);
        status = 500;
        body = { error: 'server_error' };
      }
    }
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
  };
}

/** 本文を JSON として読む（大きすぎる・壊れているときは 400） */
async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, 'too_large');
    chunks.push(chunk as Buffer);
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('not an object');
    return value as Record<string, unknown>;
  } catch {
    throw new HttpError(400, 'bad_json');
  }
}

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
