import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CPU_BONUS_XP, CPU_XP_MIN_INTERVAL_MS, levelOf, type AccountProfile, type AccountSession, type CpuBonus } from '@delipake/protocol';
import type { ErrorMonitor } from './errors.js';
import { WindowLimiter } from './limits.js';
import type { UserStore } from './store.js';
import { normalizeName } from './validate.js';

/**
 * アカウントの HTTP API（/api/*。Web クライアントと同じオリジン）。
 *
 *   POST /api/account          アカウントを作る → AccountSession
 *   GET  /api/me               自分のプロフィール（Authorization: Bearer <token>）→ AccountProfile
 *   PUT  /api/me/name          名前を変える { name } → AccountProfile
 *   POST /api/me/cpu-bonus     CPU対戦を最後まで遊んだボーナス（1日1回）→ CpuBonus
 *   POST /api/transfer         引継ぎコードで、この端末へ移す { code } → AccountSession
 *   GET  /api/stats?key=...    アクティブユーザー数（STATS_KEY を設定したときだけ）
 *   GET  /api/stats/daily?key=...&days=30   日ごとの来た人数・新しいアカウント・オンライン対戦の数（管理ページのグラフ）
 *   GET  /api/stats/items?key=...&days=30   アイテムごとの選ばれた回数と1位の回数（管理ページ）
 *   POST /api/errors           画面で起きたエラーを知らせる { message, stack?, path?, ua?, version? } → 204
 *   GET  /api/errors?key=...   記録したエラーの一覧（最近起きた順。STATS_KEY を設定したときだけ）
 */

/** 本文の上限（名前・コード程度なので小さくてよい） */
const MAX_BODY = 1024;
/** エラーの報告の本文の上限（スタックを含むので少し大きい） */
const MAX_ERROR_BODY = 16 * 1024;

export interface ApiLimits {
  /** 1つの接続元が windowMs のあいだに作れるアカウントの数 */
  readonly accountsPerClient: number;
  /** 1つの接続元が windowMs のあいだに試せる引継ぎコードの回数（総当たりを防ぐ） */
  readonly transfersPerClient: number;
  /** 1つの接続元が windowMs のあいだに送れるエラーの報告の数（同じ所で大量に起きても、保存先があふれないように） */
  readonly errorsPerClient: number;
  readonly windowMs: number;
}

export const DEFAULT_API_LIMITS: ApiLimits = {
  accountsPerClient: 20,
  transfersPerClient: 10,
  errorsPerClient: 30,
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
  opts: {
    readonly statsKey?: string | undefined;
    /** 開発者のアカウントのユーザID（プロフィールに dev を付ける） */
    readonly devUserIds?: readonly string[] | undefined;
    readonly limits?: Partial<ApiLimits>;
    readonly errors?: ErrorMonitor | undefined;
  } = {},
): (req: IncomingMessage, res: ServerResponse, client: string) => Promise<void> {
  const limits = { ...DEFAULT_API_LIMITS, ...opts.limits };
  const accounts = new WindowLimiter(limits.accountsPerClient, limits.windowMs);
  const transfers = new WindowLimiter(limits.transfersPerClient, limits.windowMs);
  /** CPU対戦の経験値は、アカウントごとに CPU_XP_MIN_INTERVAL_MS に1回まで */
  const cpuClaims = new WindowLimiter(1, CPU_XP_MIN_INTERVAL_MS);
  const errorReports = new WindowLimiter(limits.errorsPerClient, limits.windowMs);
  const devIds = new Set(opts.devUserIds ?? []);
  /** 本人に返すプロフィール（開発者なら dev を付ける） */
  const present = (profile: AccountProfile): AccountProfile => (devIds.has(profile.userId) ? { ...profile, dev: true } : profile);
  const presentSession = (s: AccountSession): AccountSession => ({ ...s, profile: present(s.profile) });
  const keyOk = (url: URL) => !!opts.statsKey && sameSecret(url.searchParams.get('key') ?? '', opts.statsKey);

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
      return [200, present(authorize(req).profile) satisfies AccountProfile];
    }
    if (path === '/api/me/name' && method === 'PUT') {
      const user = authorize(req);
      const body = await readJson(req);
      const name = typeof body.name === 'string' ? normalizeName(body.name) : null;
      if (!name) throw new HttpError(400, 'invalid_name');
      return [200, present(store.rename(user.id, name)!.profile)];
    }
    if (path === '/api/me/cpu-bonus' && method === 'POST') {
      const user = authorize(req);
      const body = await readJson(req);
      // 連打で稼げないように、前の受け取りから CPU_XP_MIN_INTERVAL_MS たつまでは0
      if (!cpuClaims.take(String(user.id))) {
        const level = levelOf(user.profile.xp).level;
        return [200, { gained: 0, xp: user.profile.xp, levelBefore: level, levelAfter: level, note: 'cpu_wait' } satisfies CpuBonus];
      }
      // 使ったアイテムと順位（管理ページの集計。画面から送られてくる値なので、形だけ確かめる）
      const item = body.item === 'trap' || body.item === 'signature' || body.item === 'vpn' ? body.item : null;
      const players = typeof body.players === 'number' && Number.isInteger(body.players) && body.players >= 2 && body.players <= 4 ? body.players : null;
      const rank = typeof body.rank === 'number' && Number.isInteger(body.rank) ? body.rank : null;
      if (item && players && rank !== null) store.countItem('cpu', item, players, rank === 1);
      const claimed = store.claimCpuBonus(user.id, CPU_BONUS_XP)!;
      const bonus: CpuBonus = {
        gained: claimed.gained,
        xp: claimed.after.profile.xp,
        levelBefore: levelOf(claimed.before.profile.xp).level,
        levelAfter: levelOf(claimed.after.profile.xp).level,
      };
      return [200, bonus];
    }
    if (path === '/api/transfer' && method === 'POST') {
      if (!transfers.take(client)) throw new HttpError(429, 'rate_limited');
      const body = await readJson(req);
      const moved = typeof body.code === 'string' ? store.redeemTransfer(body.code) : null;
      if (!moved) throw new HttpError(404, 'transfer_not_found');
      return [200, presentSession(moved)];
    }
    if (path === '/api/stats' && method === 'GET') {
      if (!keyOk(url)) throw new HttpError(404, 'not_found');
      return [200, store.stats()];
    }
    if (path === '/api/stats/items' && method === 'GET') {
      if (!keyOk(url)) throw new HttpError(404, 'not_found');
      const days = Number(url.searchParams.get('days') ?? 30);
      return [200, store.itemStats(Number.isFinite(days) ? Math.min(180, days) : 30)];
    }
    if (path === '/api/stats/daily' && method === 'GET') {
      if (!keyOk(url)) throw new HttpError(404, 'not_found');
      const days = Number(url.searchParams.get('days') ?? 30);
      return [200, store.daily(Number.isFinite(days) ? Math.min(180, days) : 30)];
    }
    if (path === '/api/errors' && method === 'POST' && opts.errors) {
      // 上限を超えた分は、黙って捨てる（画面の側で知らせ直すことはしない）
      if (!errorReports.take(client)) return [204, null];
      const body = await readJson(req, MAX_ERROR_BODY);
      const text = (k: string) => (typeof body[k] === 'string' ? (body[k] as string) : undefined);
      const message = text('message');
      if (!message) throw new HttpError(400, 'invalid_error');
      void opts.errors.report({ source: 'client', message, stack: text('stack'), path: text('path'), ua: text('ua'), version: text('version') });
      return [204, null];
    }
    if (path === '/api/errors' && method === 'GET' && opts.errors) {
      if (!keyOk(url)) throw new HttpError(404, 'not_found');
      return [200, opts.errors.log.list()];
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
        void opts.errors?.reportServer(e, `api ${req.method} ${req.url?.split('?')[0]}`);
        if (!opts.errors) console.error('api error', e);
        status = 500;
        body = { error: 'server_error' };
      }
    }
    if (status === 204) res.writeHead(204, { 'cache-control': 'no-store' }).end();
    else res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
  };
}

/** 本文を JSON として読む（大きすぎる・壊れているときは 400） */
async function readJson(req: IncomingMessage, max = MAX_BODY): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) throw new HttpError(413, 'too_large');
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
