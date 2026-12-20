import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';

/**
 * エラーの記録（画面とサーバーの両方）。利用者からの報告がなくても異常に気づけるようにする。
 *
 * - 同じエラー（同じ場所・同じ文言）は1行にまとめ、回数と最初・最後の日時を数える
 * - 新しいエラーと、しばらく知らせていなかったエラーは Discord の Webhook に知らせる（ALERT_WEBHOOK_URL）
 * - 一覧は GET /api/errors?key=<STATS_KEY> で見る
 * - 端末の鍵・名前などの個人の情報は受け取らない（文言・スタック・画面の場所・ブラウザの種類・版だけ）
 */

export type ErrorSource = 'client' | 'server';

export interface ErrorReport {
  readonly source: ErrorSource;
  readonly message: string;
  readonly stack?: string | undefined;
  /** 画面の場所（クエリは含めない） */
  readonly path?: string | undefined;
  /** ブラウザの種類（User-Agent） */
  readonly ua?: string | undefined;
  /** 画面の版（ビルドした日時） */
  readonly version?: string | undefined;
}

export interface ErrorEntry {
  readonly fingerprint: string;
  readonly source: ErrorSource;
  readonly message: string;
  readonly stack: string;
  readonly path: string;
  readonly ua: string;
  readonly version: string;
  readonly count: number;
  readonly firstSeen: number;
  readonly lastSeen: number;
}

/** 文字数の上限（大きすぎる報告で保存先や通知があふれないように） */
export const ERROR_LIMITS = { message: 500, stack: 4000, path: 200, ua: 300, version: 40 } as const;
/** 残しておくエラーの種類の数（古いものから消す） */
const MAX_ROWS = 300;
/** 同じエラーを、もう一度知らせるまでの間隔 */
export const RENOTIFY_MS = 6 * 60 * 60 * 1000;

const clip = (s: string | undefined, max: number): string => (s ?? '').slice(0, max);

/**
 * 同じエラーかどうかの目印。文言と、スタックの上の3行（行・列の番号は除く）から作る。
 * 行の番号はデプロイのたびに変わるので除き、同じ所で起きたものをまとめる
 */
export function fingerprintOf(r: Pick<ErrorReport, 'source' | 'message' | 'stack'>): string {
  const frames = (r.stack ?? '')
    .split('\n')
    .slice(1, 4)
    .map((l) => l.replace(/:\d+:\d+/g, '').replace(/-[A-Za-z0-9_-]{8}\.js/g, '.js').trim());
  return createHash('sha256').update([r.source, r.message, ...frames].join('\n')).digest('hex').slice(0, 16);
}

interface Row {
  fingerprint: string;
  source: ErrorSource;
  message: string;
  stack: string;
  path: string;
  ua: string;
  version: string;
  count: number;
  first_seen: number;
  last_seen: number;
  notified_at: number | null;
}

const toEntry = (r: Row): ErrorEntry => ({
  fingerprint: r.fingerprint,
  source: r.source,
  message: r.message,
  stack: r.stack,
  path: r.path,
  ua: r.ua,
  version: r.version,
  count: r.count,
  firstSeen: r.first_seen,
  lastSeen: r.last_seen,
});

/** エラーの保存先（SQLite。アカウントと同じファイルの別の表） */
export class ErrorLog {
  private readonly db: Database.Database;

  constructor(path: string, private readonly now: () => number = Date.now) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS errors (
        fingerprint TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        message TEXT NOT NULL,
        stack TEXT NOT NULL,
        path TEXT NOT NULL,
        ua TEXT NOT NULL,
        version TEXT NOT NULL,
        count INTEGER NOT NULL,
        first_seen INTEGER NOT NULL,
        last_seen INTEGER NOT NULL,
        notified_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS errors_last_seen ON errors (last_seen);
    `);
  }

  /**
   * 記録する。知らせた方がよいとき（新しいエラー、または前に知らせてから RENOTIFY_MS 過ぎた）は、
   * 知らせた日時を付けて notify: true を返す
   */
  record(report: ErrorReport): { readonly entry: ErrorEntry; readonly notify: boolean } {
    const r = {
      source: report.source,
      message: clip(report.message, ERROR_LIMITS.message) || '(no message)',
      stack: clip(report.stack, ERROR_LIMITS.stack),
      path: clip(report.path, ERROR_LIMITS.path),
      ua: clip(report.ua, ERROR_LIMITS.ua),
      version: clip(report.version, ERROR_LIMITS.version),
    };
    const fingerprint = fingerprintOf(r);
    const now = this.now();
    return this.db.transaction(() => {
      const old = this.db.prepare('SELECT * FROM errors WHERE fingerprint = ?').get(fingerprint) as Row | undefined;
      const notify = !old || old.notified_at === null || now - old.notified_at >= RENOTIFY_MS;
      if (old) {
        // 最後に起きたときの様子（ブラウザ・版・場所）に書き換える
        this.db
          .prepare('UPDATE errors SET count = count + 1, last_seen = ?, stack = ?, path = ?, ua = ?, version = ?, notified_at = ? WHERE fingerprint = ?')
          .run(now, r.stack, r.path, r.ua, r.version, notify ? now : old.notified_at, fingerprint);
      } else {
        this.db
          .prepare(
            'INSERT INTO errors (fingerprint, source, message, stack, path, ua, version, count, first_seen, last_seen, notified_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)',
          )
          .run(fingerprint, r.source, r.message, r.stack, r.path, r.ua, r.version, now, now, now);
        this.db
          .prepare('DELETE FROM errors WHERE fingerprint NOT IN (SELECT fingerprint FROM errors ORDER BY last_seen DESC LIMIT ?)')
          .run(MAX_ROWS);
      }
      const row = this.db.prepare('SELECT * FROM errors WHERE fingerprint = ?').get(fingerprint) as Row;
      return { entry: toEntry(row), notify };
    })();
  }

  /** 最近起きた順 */
  list(limit = 50): ErrorEntry[] {
    return (this.db.prepare('SELECT * FROM errors ORDER BY last_seen DESC LIMIT ?').all(limit) as Row[]).map(toEntry);
  }

  close(): void {
    this.db.close();
  }
}

/** 通知の送り先（Discord の Webhook など）。失敗しても例外は投げない */
export type Notifier = (entry: ErrorEntry) => Promise<void>;

/** 1時間に送る通知の上限（エラーが大量に起きても、通知の送り先から止められないように） */
const NOTIFY_PER_HOUR = 20;

/** Discord の Webhook の URL か（書き間違いで、ほかの所へ送らないように） */
export function isDiscordWebhook(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /^(discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)$/.test(u.hostname) && u.pathname.startsWith('/api/webhooks/');
  } catch {
    return false;
  }
}

/** Discord に送る本文（2000文字まで） */
export function discordMessage(e: ErrorEntry, timeZone = 'Asia/Tokyo'): string {
  const time = (ms: number) => new Date(ms).toLocaleString('ja-JP', { timeZone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const where = e.source === 'client' ? '画面' : 'サーバー';
  const lines = [
    `🚨 **DELIPAKE のエラー（${where}）**`,
    `> ${e.message.replace(/\s+/g, ' ').slice(0, 300)}`,
    e.count > 1 ? `回数：${e.count}回（最初 ${time(e.firstSeen)}、最後 ${time(e.lastSeen)}）` : `日時：${time(e.lastSeen)}`,
  ];
  if (e.path) lines.push(`場所：${e.path}`);
  if (e.ua) lines.push(`端末：${e.ua.slice(0, 160)}`);
  if (e.version) lines.push(`版：${e.version}`);
  const stack = e.stack.split('\n').slice(0, 8).join('\n').replace(/```/g, "'''");
  const head = lines.join('\n');
  return stack ? `${head}\n\`\`\`\n${stack.slice(0, 1990 - head.length - 10)}\n\`\`\`` : head.slice(0, 2000);
}

export function createDiscordNotifier(url: string, opts: { fetch?: typeof fetch; now?: () => number } = {}): Notifier {
  const send = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now;
  let windowStart = 0;
  let sent = 0;
  return async (entry) => {
    const t = now();
    if (t - windowStart >= 60 * 60 * 1000) {
      windowStart = t;
      sent = 0;
    }
    if (sent >= NOTIFY_PER_HOUR) return;
    sent++;
    try {
      const res = await send(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        // 文言にどんな文字が入っていても、@everyone などで人を呼び出さない
        body: JSON.stringify({ content: discordMessage(entry), allowed_mentions: { parse: [] } }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) console.error(`error notification failed: HTTP ${res.status}`);
    } catch (e) {
      // 通知に失敗しても、記録はできている。ここで記録し直すと、失敗が続いたときに繰り返してしまう
      console.error('error notification failed', e);
    }
  };
}

/** 記録して、必要なら知らせる */
export class ErrorMonitor {
  constructor(
    readonly log: ErrorLog,
    private readonly notify: Notifier | null = null,
  ) {}

  /** 記録する（知らせる場合は、送り終わるのを待てる Promise を返す） */
  report(report: ErrorReport): Promise<void> {
    try {
      const { entry, notify } = this.log.record(report);
      if (notify && this.notify) return this.notify(entry);
    } catch (e) {
      console.error('failed to record error', e);
    }
    return Promise.resolve();
  }

  /** サーバーの中で投げられたもの（Error でないものも）を記録する */
  reportServer(e: unknown, context?: string): Promise<void> {
    const err = e instanceof Error ? e : new Error(String(e));
    console.error(context ?? 'server error', err);
    return this.report({ source: 'server', message: context ? `${context}: ${err.message}` : err.message, stack: err.stack });
  }
}
