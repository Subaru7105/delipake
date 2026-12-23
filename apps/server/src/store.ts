import { createHash, randomBytes, randomInt } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { dailyXp, jstDay, type AccountProfile, type AccountSession, type RewardNote } from '@delipake/protocol';

/**
 * アカウントの保存先（SQLite）。データの読み書きはここに集める（ほかのデータベースへ移すときは、ここだけ書き換える）。
 *
 * - 端末の秘密の鍵（token）は、そのまま保存せずハッシュだけ持つ
 * - 引継ぎコードは本人がプロフィールで見るので、そのまま持つ。使うと、鍵もコードも新しくなる（前の端末の鍵は使えなくなる）
 * - 最後に来た日（last_seen）で、アクティブユーザー数を数える
 * - 管理ページのグラフのため、日本時間の日ごとに「来た人」（activity）と「オンライン対戦の数」（match_days）を数える
 * - 経験値の1日の上限のため、日本時間の日付（xp_day）と、その日に経験値の対象になった試合数（xp_day_games）を持つ
 * - CPU対戦の経験値を最後に受け取った日本時間の日付（cpu_bonus_day）を持つ（今は記録だけ。以前は1日1回の判定に使った）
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

/** 試合の結果を記録したときの返事 */
export interface RecordedResult {
  readonly before: StoredUser;
  readonly after: StoredUser;
  /** 1日の上限を当てたあとの、実際に足した経験値 */
  readonly gained: number;
  readonly note?: Extract<RewardNote, 'half' | 'capped'>;
}

/** CPU対戦の経験値を受け取ったときの返事 */
export interface ClaimedBonus {
  readonly before: StoredUser;
  readonly after: StoredUser;
  readonly gained: number;
}

/** 日本時間の1日の数字（管理ページのグラフ用） */
/** アイテムごとの選ばれた回数と1位の回数（人数・遊び方ごと。管理ページ） */
export interface ItemStat {
  /** online：人が2人以上の試合。cpu：自分とCPUだけ（端末の中のCPU対戦と、人1人のオンライン対戦） */
  readonly mode: 'online' | 'cpu';
  readonly item: 'trap' | 'signature' | 'vpn';
  readonly players: number;
  readonly picks: number;
  readonly wins: number;
}

export interface DailyStats {
  /** YYYY-MM-DD（日本時間） */
  readonly day: string;
  /** その日に来た人数（アカウントを使った人） */
  readonly active: number;
  /** その日に作られたアカウントの数 */
  readonly newUsers: number;
  /** その日に終わったオンライン対戦の数 */
  readonly matches: number;
}

/** 日ごとの記録を残す日数（それより古いものは起動時に消す） */
const KEEP_DAYS = 400;
/** SQL で、ミリ秒の日時を日本時間の日付（YYYY-MM-DD）にする */
const JST_DAY_SQL = (col: string) => `date(${col} / 1000 + 9 * 3600, 'unixepoch')`;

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
  xp_day: string;
  xp_day_games: number;
  cpu_bonus_day: string;
  sig_day: string;
  sig_used: number;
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
        last_seen INTEGER NOT NULL,
        xp_day TEXT NOT NULL DEFAULT '',
        xp_day_games INTEGER NOT NULL DEFAULT 0,
        cpu_bonus_day TEXT NOT NULL DEFAULT '',
        sig_day TEXT NOT NULL DEFAULT '',
        sig_used INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS users_last_seen ON users (last_seen);
    `);
    // 1日の上限の欄がない古いデータベースには、欄を足す（今あるデータはそのまま）
    const columns = new Set((this.db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).map((c) => c.name));
    if (!columns.has('xp_day')) this.db.exec("ALTER TABLE users ADD COLUMN xp_day TEXT NOT NULL DEFAULT ''");
    if (!columns.has('xp_day_games')) this.db.exec('ALTER TABLE users ADD COLUMN xp_day_games INTEGER NOT NULL DEFAULT 0');
    if (!columns.has('cpu_bonus_day')) this.db.exec("ALTER TABLE users ADD COLUMN cpu_bonus_day TEXT NOT NULL DEFAULT ''");
    if (!columns.has('sig_day')) this.db.exec("ALTER TABLE users ADD COLUMN sig_day TEXT NOT NULL DEFAULT ''");
    if (!columns.has('sig_used')) this.db.exec('ALTER TABLE users ADD COLUMN sig_used INTEGER NOT NULL DEFAULT 0');
    // 日ごとの記録。表がなかったら作り、今あるアカウントの「最後に来た日」「作った日」を来た日として入れておく
    const hadActivity = !!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'activity'").get();
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS activity (day TEXT NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY (day, user_id)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS match_days (day TEXT PRIMARY KEY, matches INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS item_results (
        day TEXT NOT NULL, mode TEXT NOT NULL, item TEXT NOT NULL, players INTEGER NOT NULL,
        picks INTEGER NOT NULL, wins INTEGER NOT NULL,
        PRIMARY KEY (day, mode, item, players)
      ) WITHOUT ROWID;
    `);
    if (!hadActivity) {
      this.db.exec(`
        INSERT OR IGNORE INTO activity (day, user_id) SELECT ${JST_DAY_SQL('last_seen')}, id FROM users;
        INSERT OR IGNORE INTO activity (day, user_id) SELECT ${JST_DAY_SQL('created_at')}, id FROM users;
      `);
    }
    const oldest = jstDay(this.now() - KEEP_DAYS * DAY_MS);
    this.db.prepare('DELETE FROM activity WHERE day < ?').run(oldest);
    this.db.prepare('DELETE FROM match_days WHERE day < ?').run(oldest);
    this.db.prepare('DELETE FROM item_results WHERE day < ?').run(oldest);
  }

  /** 今日（日本時間）来たことを記録する */
  private markActive(id: number): void {
    this.db.prepare('INSERT OR IGNORE INTO activity (day, user_id) VALUES (?, ?)').run(jstDay(this.now()), id);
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
        this.markActive(Number(info.lastInsertRowid));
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
    this.markActive(row.id);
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
        this.markActive(row.id);
        return { token, profile: this.byId(row.id)!.profile };
      } catch (e) {
        if (!(e instanceof Error) || !/UNIQUE/.test(e.message)) throw e;
      }
    }
  }

  /**
   * 試合の結果を記録する（経験値を足し、対戦数と1位の回数を数える）。
   * 経験値は1日の上限を当てる（今日の試合数が多いと半分、さらに多いと0）。base は順位で決まる満額
   */
  addResult(id: number, base: number, won: boolean): RecordedResult | null {
    return this.db.transaction((): RecordedResult | null => {
      const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Row | undefined;
      if (!row) return null;
      const now = this.now();
      const day = jstDay(now);
      const gamesToday = row.xp_day === day ? row.xp_day_games : 0;
      const { gained, note } = dailyXp(base, gamesToday);
      this.db
        .prepare(
          'UPDATE users SET xp = xp + ?, games = games + 1, wins = wins + ?, last_seen = ?, xp_day = ?, xp_day_games = ? WHERE id = ?',
        )
        .run(gained, won ? 1 : 0, now, day, gamesToday + 1, id);
      return { before: toUser(row), after: this.byId(id)!, gained, ...(note ? { note } : {}) };
    })();
  }

  /**
   * CPU対戦の経験値を渡す（何回でも。間隔の制限は API の側で見る）。
   * 対戦数・1位の回数には数えない（プロフィールの成績は人と遊んだオンライン対戦だけ）
   */
  claimCpuBonus(id: number, amount: number): ClaimedBonus | null {
    return this.db.transaction((): ClaimedBonus | null => {
      const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Row | undefined;
      if (!row) return null;
      const now = this.now();
      const day = jstDay(now);
      const before = toUser(row);
      this.db.prepare('UPDATE users SET xp = xp + ?, last_seen = ?, cpu_bonus_day = ? WHERE id = ?').run(amount, now, day, id);
      return { before, after: this.byId(id)!, gained: amount };
    })();
  }

  /** オンライン対戦で、今日あと何試合、電子署名を選んで始められるか（日本時間の1日に perDay 試合まで） */
  signaturesLeft(id: number, perDay: number): number {
    const row = this.db.prepare('SELECT sig_day, sig_used FROM users WHERE id = ?').get(id) as Pick<Row, 'sig_day' | 'sig_used'> | undefined;
    if (!row) return 0;
    const used = row.sig_day === jstDay(this.now()) ? row.sig_used : 0;
    return Math.max(0, perDay - used);
  }

  /** 電子署名を選んだ試合を1つ数える。今日の分が残っていなければ数えずに false */
  useSignature(id: number, perDay: number): boolean {
    return this.db.transaction((): boolean => {
      if (this.signaturesLeft(id, perDay) <= 0) return false;
      const day = jstDay(this.now());
      this.db
        .prepare('UPDATE users SET sig_used = CASE WHEN sig_day = ? THEN sig_used + 1 ELSE 1 END, sig_day = ? WHERE id = ?')
        .run(day, day, id);
      return true;
    })();
  }

  /** アクティブユーザー数（最後に来たのが1日・7日・30日以内の人数）と、アカウントの総数 */
  stats(): UserStats {
    const now = this.now();
    const count = (sinceMs: number): number =>
      (this.db.prepare('SELECT COUNT(*) AS n FROM users WHERE last_seen >= ?').get(now - sinceMs) as { n: number }).n;
    const users = (this.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
    return { users, day: count(DAY_MS), week: count(7 * DAY_MS), month: count(30 * DAY_MS) };
  }

  /** オンライン対戦が1つ終わったことを数える（アカウントがいなくても数える） */
  countMatch(): void {
    this.db
      .prepare('INSERT INTO match_days (day, matches) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET matches = matches + 1')
      .run(jstDay(this.now()));
  }

  /** 人が1人、そのアイテムで試合を最後まで遊んだことを数える（1位なら won） */
  countItem(mode: ItemStat['mode'], item: ItemStat['item'], players: number, won: boolean): void {
    this.db
      .prepare(
        'INSERT INTO item_results (day, mode, item, players, picks, wins) VALUES (?, ?, ?, ?, 1, ?) ' +
          'ON CONFLICT (day, mode, item, players) DO UPDATE SET picks = picks + 1, wins = wins + excluded.wins',
      )
      .run(jstDay(this.now()), mode, item, players, won ? 1 : 0);
  }

  /** 今日までの days 日分の、アイテムごとの合計（遊び方・アイテム・人数ごと） */
  itemStats(days: number): ItemStat[] {
    const n = Math.max(1, Math.min(KEEP_DAYS, Math.floor(days)));
    const from = jstDay(this.now() - (n - 1) * DAY_MS);
    return this.db
      .prepare(
        'SELECT mode, item, players, SUM(picks) AS picks, SUM(wins) AS wins FROM item_results WHERE day >= ? ' +
          'GROUP BY mode, item, players ORDER BY mode, item, players',
      )
      .all(from) as ItemStat[];
  }

  /** 今日までの days 日分（日本時間、古い順）。記録のない日も0で入れる */
  daily(days: number): DailyStats[] {
    const n = Math.max(1, Math.min(KEEP_DAYS, Math.floor(days)));
    const today = this.now();
    const list = Array.from({ length: n }, (_, i) => jstDay(today - (n - 1 - i) * DAY_MS));
    const from = list[0]!;
    const count = (sql: string) =>
      new Map((this.db.prepare(sql).all(from) as { day: string; n: number }[]).map((r) => [r.day, r.n]));
    const active = count('SELECT day, COUNT(*) AS n FROM activity WHERE day >= ? GROUP BY day');
    const created = count(`SELECT ${JST_DAY_SQL('created_at')} AS day, COUNT(*) AS n FROM users WHERE ${JST_DAY_SQL('created_at')} >= ? GROUP BY day`);
    const matches = count('SELECT day, matches AS n FROM match_days WHERE day >= ?');
    return list.map((day) => ({ day, active: active.get(day) ?? 0, newUsers: created.get(day) ?? 0, matches: matches.get(day) ?? 0 }));
  }

  close(): void {
    this.db.close();
  }
}
