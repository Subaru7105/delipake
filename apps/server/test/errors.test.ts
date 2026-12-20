import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDiscordNotifier,
  discordMessage,
  ErrorLog,
  ErrorMonitor,
  fingerprintOf,
  isDiscordWebhook,
  RENOTIFY_MS,
  type ErrorEntry,
} from '../src/errors.js';
import { createGameServer } from '../src/server.js';
import { UserStore } from '../src/store.js';

const stackAt = (file: string, line: number) => `TypeError: x is undefined\n    at draw (${file}:${line}:12)\n    at render (${file}:${line + 40}:3)`;

describe('エラーの記録', () => {
  let now = 1_000_000;
  let log: ErrorLog;
  beforeEach(() => {
    now = 1_000_000;
    log = new ErrorLog(':memory:', () => now);
  });
  afterEach(() => log.close());

  it('同じ所で起きた同じエラーは、行の番号やビルドの印が違っても1つにまとめる', () => {
    const a = fingerprintOf({ source: 'client', message: 'x is undefined', stack: stackAt('/assets/index-AbC12345.js', 10) });
    const b = fingerprintOf({ source: 'client', message: 'x is undefined', stack: stackAt('/assets/index-ZzZ98765.js', 99) });
    const c = fingerprintOf({ source: 'client', message: 'y is undefined', stack: stackAt('/assets/index-AbC12345.js', 10) });
    const d = fingerprintOf({ source: 'server', message: 'x is undefined', stack: stackAt('/assets/index-AbC12345.js', 10) });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toBe(d);
  });

  it('回数を数え、新しいときと、前に知らせてから6時間たったときだけ知らせる', () => {
    const report = { source: 'client' as const, message: 'boom', stack: stackAt('/a.js', 1), path: '/', ua: 'iPhone', version: 'v1' };
    expect(log.record(report)).toMatchObject({ notify: true, entry: { count: 1 } });
    now += 1000;
    expect(log.record({ ...report, ua: 'Android' })).toMatchObject({ notify: false, entry: { count: 2, ua: 'Android' } });
    now += RENOTIFY_MS;
    expect(log.record(report)).toMatchObject({ notify: true, entry: { count: 3, firstSeen: 1_000_000 } });
    expect(log.list()).toHaveLength(1);
  });

  it('長すぎる文言やスタックは切り詰め、文言が空でも記録する', () => {
    const { entry } = log.record({ source: 'client', message: 'a'.repeat(5000), stack: 'b'.repeat(50_000) });
    expect(entry.message).toHaveLength(500);
    expect(entry.stack).toHaveLength(4000);
    expect(log.record({ source: 'server', message: '' }).entry.message).toBe('(no message)');
  });

  it('一覧は最近起きた順', () => {
    log.record({ source: 'client', message: 'old' });
    now += 10;
    log.record({ source: 'client', message: 'new' });
    expect(log.list().map((e) => e.message)).toEqual(['new', 'old']);
  });
});

describe('Discord への通知', () => {
  const entry: ErrorEntry = {
    fingerprint: 'f',
    source: 'client',
    message: '@everyone x is undefined',
    stack: stackAt('/a.js', 1),
    path: '/',
    ua: 'Mozilla/5.0 (iPhone)',
    version: '2026-12-20T09:00:00Z',
    count: 3,
    firstSeen: Date.parse('2026-12-20T00:00:00Z'),
    lastSeen: Date.parse('2026-12-20T01:30:00Z'),
  };

  it('Discord の Webhook の URL だけを受け付ける', () => {
    expect(isDiscordWebhook('https://discord.com/api/webhooks/123/abc')).toBe(true);
    expect(isDiscordWebhook('https://discordapp.com/api/webhooks/123/abc')).toBe(true);
    expect(isDiscordWebhook('http://discord.com/api/webhooks/123/abc')).toBe(false);
    expect(isDiscordWebhook('https://example.com/api/webhooks/123/abc')).toBe(false);
    expect(isDiscordWebhook('https://discord.com/channels/1/2')).toBe(false);
    expect(isDiscordWebhook('')).toBe(false);
  });

  it('本文に、画面かサーバーか・文言・回数（日本時間）・端末・スタックを入れ、2000文字に収める', () => {
    const text = discordMessage(entry);
    expect(text).toContain('画面');
    expect(text).toContain('x is undefined');
    expect(text).toContain('3回');
    expect(text).toContain('9:00');
    expect(text).toContain('iPhone');
    expect(text).toContain('at draw');
    expect(discordMessage({ ...entry, stack: 'x\n'.repeat(5000), message: 'm'.repeat(500) }).length).toBeLessThanOrEqual(2000);
  });

  it('人を呼び出さない設定で送り、1時間に20通までにする', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    let now = 0;
    const notify = createDiscordNotifier('https://discord.com/api/webhooks/1/x', { fetch: fetchMock as unknown as typeof fetch, now: () => now });
    for (let i = 0; i < 25; i++) await notify(entry);
    expect(fetchMock).toHaveBeenCalledTimes(20);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://discord.com/api/webhooks/1/x');
    expect(JSON.parse(init.body as string)).toMatchObject({ allowed_mentions: { parse: [] } });
    now += 60 * 60 * 1000;
    await notify(entry);
    expect(fetchMock).toHaveBeenCalledTimes(21);
  });

  it('送れなくても例外を投げない', async () => {
    const notify = createDiscordNotifier('https://discord.com/api/webhooks/1/x', {
      fetch: (async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch,
    });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(notify(entry)).resolves.toBeUndefined();
    spy.mockRestore();
  });

  it('記録して、知らせるべきときだけ通知を呼ぶ', async () => {
    const log = new ErrorLog(':memory:');
    const notify = vi.fn(async () => {});
    const monitor = new ErrorMonitor(log, notify);
    await monitor.report({ source: 'client', message: 'a' });
    await monitor.report({ source: 'client', message: 'a' });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await monitor.reportServer(new Error('b'), 'ws action');
    spy.mockRestore();
    expect(notify).toHaveBeenCalledTimes(2);
    expect(log.list().map((e) => e.message)).toEqual(['ws action: b', 'a']);
    log.close();
  });
});

describe('エラーの HTTP API', () => {
  let base: string;
  let close: () => Promise<void>;
  let store: UserStore;
  let log: ErrorLog;
  beforeEach(async () => {
    store = new UserStore(':memory:');
    log = new ErrorLog(':memory:');
    const { http } = createGameServer({ store, statsKey: 'secret', errors: new ErrorMonitor(log), apiLimits: { errorsPerClient: 3 } });
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
    close = () => new Promise((r) => http.close(() => r()));
  });
  afterEach(async () => {
    await close();
    store.close();
    log.close();
  });

  const post = (body: unknown) =>
    fetch(`${base}/api/errors`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('画面のエラーを受け取り、鍵を付けたときだけ一覧を見せる', async () => {
    expect((await post({ message: 'boom', stack: 'Error: boom\n  at x', path: '/', ua: 'iPhone', version: 'v1', token: 'ignored' })).status).toBe(204);
    expect((await fetch(`${base}/api/errors`)).status).toBe(404);
    expect((await fetch(`${base}/api/errors?key=wrong`)).status).toBe(404);
    const list = (await (await fetch(`${base}/api/errors?key=secret`)).json()) as ErrorEntry[];
    expect(list).toMatchObject([{ source: 'client', message: 'boom', path: '/', ua: 'iPhone', version: 'v1', count: 1 }]);
    expect(Object.keys(list[0]!)).not.toContain('token');
  });

  it('文言がなければ 400、上限を超えた分は黙って捨てる', async () => {
    expect((await post({ stack: 'x' })).status).toBe(400);
    for (let i = 0; i < 5; i++) expect((await post({ message: `e${i}` })).status).toBe(204);
    // 上の 400 も1回に数えるので、記録されるのは2件
    expect(log.list()).toHaveLength(2);
  });
});
