import { createHash, randomBytes, randomInt } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import type { AccountProfile, AccountSession } from '@delipake/protocol';

/**
 * アカウントの保存先（SQLite）。データの読み書きはここに集める（ほかのデータベースへ移すときは、ここだけ書き換える）。
 *
 * - 端末の秘密の鍵（token）は、そのまま保存せずハッシュだけ持つ
 * - 引継ぎコードは本人がプロフィールで見るので、そのまま持つ。使うと、鍵もコードも新しくなる（前の端末の鍵は使えなくなる）
 * - 最後に来た日（last_seen）で、アクティブユーザー数を数える
 */

/** 引継ぎコードの文字（読み間違えやすい 0/O, 1/I/L を除く）。4文字×3組＝12文字 */
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const DAY_MS = 24 * 60 * 60 * 1000;

/** 最初の名前（形容詞＋名詞）。プロフィールで変えられる */
const NAME_HEADS = ['すばやい', 'げんきな', 'まじめな', 'ねむい', 'ひかる', 'しずかな', 'いそぎの', 'まよわない', 'のんきな', 'かしこい'];
const NAME_TAILS = ['パケット', 'ハコ', 'ルーター', 'ケーブル', 'ビット', 'サーバー', 'メール', 'データ', 'アンテナ', 'ポスト'];

export interface StoredUser {
  /** データベースの中の番号（外には出さない） */
  readonly id: number;
  readonly profile: AccountProfile;
}

export interface UserStats {
  readonly users: number;
  /** 最後に来たのが、この日数以内の人数 */
  readonly day: number;
  readonly week: number;
  readonly month: number;
}

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');
const newToken = (): string => randomBytes(32).toString('base64url');
const newTransferCode = (): string =>
  Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('')).join('-');

/** 引継ぎコードの入力を、保存している形（大文字・4文字ずつハイフン区切り）にそろえる */
export function normalizeTransferCode(input: string): string | null {
  const chars = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (chars.length !== 12) return null;
  return chars.match(/.{4}/g)!.join('-');
}

export function randomUserName(): string {
  return NAME_HEADS[randomInt(NAME_HEADS.length)]! + NAME_TAILS[randomInt(NAME_TAILS.length)]!;
}

interface Row {
  id: number;
  public_id: string;
  name: string;
  xp: number;
  games: number;
  wins: number;
  transfer_code: string;
}

const toUser = (row: Row): StoredUser => ({
  id: row.id,
  profile: {
    userId: row.public_id,
    name: row.name,
    xp: row.xp,
    games: row.games,
    wins: row.wins,
    transferCode: row.transfer_code,
  },
});

export class UserStore {
  private readonly db: Database.Database;

  /** path は SQLite のファイル。':memory:' ならメモリだけ（テスト用） */
  constructor(path: string, private readonly now: () => number = Date.now) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path);
    // 書き込み中に落ちても壊れにくく、読み書きが重なっても待たされにくくする
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY,
        public_id TEXT NOT NULL UNIQUE,
        token_hash TEXT NOT NULL UNIQUE,
        transfer_code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        xp INTEGER NOT NULL DEFAULT 0,
        games INTEGER NOT NULL DEFAULT 0,
        wins INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        last_seen INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS users_last_seen ON users (last_seen);
    `);
  }

  /** 新しいアカウントを作る（名前は自動で決める） */
  create(): AccountSession {
    const token = newToken();
    const now = this.now();
    // 番号やコードがたまたま重なったら、作り直す
    for (;;) {
      const publicId = String(randomInt(10_000_000, 100_000_000));
      try {
        const info = this.db
          .prepare(
            'INSERT INTO users (public_id, token_hash, transfer_code, name, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)',
          )
          .run(publicId, hashToken(token), newTransferCode(), randomUserName(), now, now);
        return { token, profile: this.byId(Number(info.lastInsertRowid))!.profile };
      } catch (e) {
        if (!(e instanceof Error) || !/UNIQUE/.test(e.message)) throw e;
      }
    }
  }

  /** 端末の鍵から、アカウントを探す。見つかったら「最後に来た日時」を更新する */
  byToken(token: string): StoredUser | null {
    if (!token) return null;
    const row = this.db.prepare('SELECT * FROM users WHERE token_hash = ?').get(hashToken(token)) as Row | undefined;
    if (!row) return null;
    this.db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(this.now(), row.id);
    return toUser(row);
  }

  byId(id: number): StoredUser | null {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Row | undefined;
    return row ? toUser(row) : null;
  }

  rename(id: number, name: string): StoredUser | null {
    this.db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, id);
    return this.byId(id);
  }

  /**
   * 引継ぎコードで、この端末へアカウントを移す。鍵と引継ぎコードを新しくする（前の端末の鍵は使えなくなる）。
   * コードが違えば null
   */
  redeemTransfer(input: string): AccountSession | null {
    const code = normalizeTransferCode(input);
    if (!code) return null;
    const row = this.db.prepare('SELECT * FROM users WHERE transfer_code = ?').get(code) as Row | undefined;
    if (!row) return null;
    const token = newToken();
    for (;;) {
      try {
        this.db
          .prepare('UPDATE users SET token_hash = ?, transfer_code = ?, last_seen = ? WHERE id = ?')
          .run(hashToken(token), newTransferCode(), this.now(), row.id);
        return { token, profile: this.byId(row.id)!.profile };
      } catch (e) {
        if (!(e instanceof Error) || !/UNIQUE/.test(e.message)) throw e;
      }
    }
  }

  /** 試合の結果を記録する（経験値を足し、対戦数と1位の回数を数える） */
  addResult(id: number, xp: number, won: boolean): StoredUser | null {
    this.db
      .prepare('UPDATE users SET xp = xp + ?, games = games + 1, wins = wins + ?, last_seen = ? WHERE id = ?')
      .run(xp, won ? 1 : 0, this.now(), id);
    return this.byId(id);
  }

  /** アクティブユーザー数（最後に来たのが1日・7日・30日以内の人数）と、アカウントの総数 */
  stats(): UserStats {
    const now = this.now();
    const count = (sinceMs: number): number =>
      (this.db.prepare('SELECT COUNT(*) AS n FROM users WHERE last_seen >= ?').get(now - sinceMs) as { n: number }).n;
    const users = (this.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
    return { users, day: count(DAY_MS), week: count(7 * DAY_MS), month: count(30 * DAY_MS) };
  }

  close(): void {
    this.db.close();
  }
}
