import { useCallback, useEffect, useState } from 'react';
import { BarChart, dayLabel } from './BarChart';

/**
 * 管理ページ（/admin）。ゲームサーバーの数字を、鍵（STATS_KEY）を入れて見る。
 * 鍵はこの端末にだけ保存する（URL には残さない）
 */

const KEY_STORAGE = 'delipake.admin.key';

interface Stats {
  readonly users: number;
  readonly day: number;
  readonly week: number;
  readonly month: number;
}
interface Daily {
  readonly day: string;
  readonly active: number;
  readonly newUsers: number;
  readonly matches: number;
}
interface ErrorEntry {
  readonly fingerprint: string;
  readonly source: 'client' | 'server';
  readonly message: string;
  readonly path: string;
  readonly ua: string;
  readonly version: string;
  readonly count: number;
  readonly firstSeen: number;
  readonly lastSeen: number;
}
interface ItemStat {
  readonly mode: 'online' | 'cpu';
  readonly item: 'trap' | 'signature' | 'vpn';
  readonly players: number;
  readonly picks: number;
  readonly wins: number;
}
interface Data {
  readonly stats: Stats;
  readonly daily: readonly Daily[];
  readonly errors: readonly ErrorEntry[];
  readonly items: readonly ItemStat[];
  readonly loadedAt: number;
}

const RANGES = [14, 30, 90] as const;

const loadKey = (): string => {
  try {
    return localStorage.getItem(KEY_STORAGE) ?? '';
  } catch {
    return '';
  }
};

async function fetchAll(key: string, days: number): Promise<Data | 'bad_key'> {
  const q = `key=${encodeURIComponent(key)}`;
  const get = async <T,>(path: string): Promise<T | 'bad_key'> => {
    const res = await fetch(path, { cache: 'no-store' });
    if (res.status === 404) return 'bad_key';
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  };
  const [stats, daily, errors, items] = await Promise.all([
    get<Stats>(`/api/stats?${q}`),
    get<Daily[]>(`/api/stats/daily?${q}&days=${days}`),
    get<ErrorEntry[]>(`/api/errors?${q}`),
    get<ItemStat[]>(`/api/stats/items?${q}&days=${days}`),
  ]);
  if (stats === 'bad_key' || daily === 'bad_key' || errors === 'bad_key' || items === 'bad_key') return 'bad_key';
  return { stats, daily, errors, items, loadedAt: Date.now() };
}

const timeText = (ms: number) =>
  new Date(ms).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export function AdminApp() {
  const [key, setKey] = useState(loadKey);
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const [data, setData] = useState<Data | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'bad_key' | 'error'>('idle');

  const load = useCallback(async (k: string, d: number) => {
    if (!k) return;
    setState('loading');
    try {
      const result = await fetchAll(k, d);
      if (result === 'bad_key') {
        setState('bad_key');
        setData(null);
        return;
      }
      setData(result);
      setState('idle');
    } catch {
      setState('error');
    }
  }, []);

  useEffect(() => {
    void load(key, days);
  }, [key, days, load]);

  if (!key || state === 'bad_key') {
    return <KeyForm wrong={state === 'bad_key'} onSubmit={(k) => {
      try {
        localStorage.setItem(KEY_STORAGE, k);
      } catch {
        // 保存できなくても、この表示のあいだは使える
      }
      setState('idle');
      setKey(k);
    }} />;
  }

  return (
    <div className="admin">
      <header className="admin-head">
        <h1>DELIPAKE 管理ページ</h1>
        <div className="admin-actions">
          <button onClick={() => void load(key, days)} disabled={state === 'loading'}>
            {state === 'loading' ? '読み込み中…' : '更新'}
          </button>
          <button
            className="ghost"
            onClick={() => {
              try {
                localStorage.removeItem(KEY_STORAGE);
              } catch {
                // なにもしない
              }
              setKey('');
              setData(null);
            }}
          >
            鍵を消す
          </button>
        </div>
      </header>
      {state === 'error' && <p className="admin-error">読み込めませんでした。少し待ってから「更新」を押してください。</p>}
      {data && (
        <>
          <section className="kpis" aria-label="アカウントとアクティブユーザー">
            <Kpi label="アカウント" value={data.stats.users} note="これまでの合計" />
            <Kpi label="24時間" value={data.stats.day} note="来た人数" />
            <Kpi label="7日" value={data.stats.week} note="来た人数" />
            <Kpi label="30日" value={data.stats.month} note="来た人数" />
          </section>

          <div className="range" role="group" aria-label="グラフの期間">
            {RANGES.map((r) => (
              <button key={r} className={r === days ? 'on' : ''} aria-pressed={r === days} onClick={() => setDays(r)}>
                {r}日
              </button>
            ))}
          </div>

          <ChartCard title="日ごとのアクティブユーザー" note="その日に来た人数（日本時間）。期間の合計は、毎日来た人を日数分数えた「のべ人数」" totalLabel="のべ" unit="人" values={data.daily.map((d) => ({ day: d.day, value: d.active }))} />
          <ChartCard title="日ごとの新しいアカウント" note="その日に作られたアカウントの数" unit="件" values={data.daily.map((d) => ({ day: d.day, value: d.newUsers }))} />
          <ChartCard title="日ごとのオンライン対戦" note="その日に最後まで終わった試合の数" unit="試合" values={data.daily.map((d) => ({ day: d.day, value: d.matches }))} />

          <details className="admin-card">
            <summary>表で見る（{data.daily.length}日分）</summary>
            <table className="admin-table">
              <thead>
                <tr>
                  <th>日付</th>
                  <th>アクティブ</th>
                  <th>新しいアカウント</th>
                  <th>対戦</th>
                </tr>
              </thead>
              <tbody>
                {[...data.daily].reverse().map((d) => (
                  <tr key={d.day}>
                    <td>{dayLabel(d.day)}</td>
                    <td>{d.active}</td>
                    <td>{d.newUsers}</td>
                    <td>{d.matches}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>

          <ItemCard items={data.items} days={days} />

          <section className="admin-card">
            <h2>最近のエラー</h2>
            {data.errors.length === 0 ? (
              <p className="hint">記録されたエラーはありません。</p>
            ) : (
              <ul className="error-list">
                {data.errors.slice(0, 15).map((e) => (
                  <li key={e.fingerprint}>
                    <div className="error-meta">
                      <span className={`error-src src-${e.source}`}>{e.source === 'client' ? '画面' : 'サーバー'}</span>
                      <span>{e.count}回</span>
                      <span>最後 {timeText(e.lastSeen)}</span>
                    </div>
                    <div className="error-msg">{e.message}</div>
                    {e.ua && <div className="error-ua">{e.ua}</div>}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <p className="hint admin-foot">{timeText(data.loadedAt)} に読み込み</p>
        </>
      )}
    </div>
  );
}

const ITEM_NAMES: readonly (readonly [ItemStat['item'], string])[] = [
  ['trap', '検問'],
  ['signature', '電子署名'],
  ['vpn', 'VPN'],
];
const PLAYER_COUNTS = [2, 3, 4] as const;
const MODES: readonly (readonly [ItemStat['mode'], string, string])[] = [
  ['online', '人どうしの対戦', '人が2人以上いたオンライン対戦。人の席だけを数える'],
  ['cpu', 'CPUとの対戦', 'CPU対戦（アカウントのある人）と、人が1人だけのオンライン対戦'],
];

/** 選ばれた回数と1位率のセル（回数が0なら「—」） */
function RateCell({ picks, wins, even }: { picks: number; wins: number; even?: number }) {
  if (picks === 0) return <td className="muted">—</td>;
  const rate = Math.round((wins / picks) * 100);
  // 全員が同じ強さのときの1位率より、はっきり高い・低いときだけ色を付ける（数が少ないうちは付けない）
  const tone = even === undefined || picks < 20 ? '' : rate >= even + 8 ? ' high' : rate <= even - 8 ? ' low' : '';
  return (
    <td>
      <span className={`item-rate${tone}`}>{rate}%</span>
      <span className="item-picks">{picks}回</span>
    </td>
  );
}

/** アイテムごとの選ばれた回数と1位率（遊び方ごと、人数ごと） */
function ItemCard({ items, days }: { items: readonly ItemStat[]; days: number }) {
  const sum = (mode: ItemStat['mode'], item: ItemStat['item'] | null, players: number | null) =>
    items
      .filter((r) => r.mode === mode && (item === null || r.item === item) && (players === null || r.players === players))
      .reduce((a, r) => ({ picks: a.picks + r.picks, wins: a.wins + r.wins }), { picks: 0, wins: 0 });
  return (
    <section className="admin-card">
      <h2>アイテムの選択回数と1位率（{days}日）</h2>
      <p className="hint">
        試合を最後まで遊んだ人の席ごとに数える。全員が同じ強さなら、1位率は 2人 50%・3人 33%・4人 25%。それより8ポイント以上高いと赤、低いと青（20回以上のとき）。
      </p>
      {MODES.map(([mode, title, note]) => {
        const total = sum(mode, null, null).picks;
        return (
          <div key={mode} className="item-block">
            <h3>
              {title} <span className="hint">（{total}回）</span>
            </h3>
            <p className="hint">{note}</p>
            <div className="item-scroll">
            <table className="admin-table item-table">
              <thead>
                <tr>
                  <th>アイテム</th>
                  <th>合計</th>
                  {PLAYER_COUNTS.map((n) => (
                    <th key={n}>{n}人</th>
                  ))}
                  <th>割合</th>
                </tr>
              </thead>
              <tbody>
                {ITEM_NAMES.map(([item, name]) => {
                  const all = sum(mode, item, null);
                  return (
                    <tr key={item}>
                      <td>{name}</td>
                      <RateCell {...all} />
                      {PLAYER_COUNTS.map((n) => (
                        <RateCell key={n} {...sum(mode, item, n)} even={Math.round(100 / n)} />
                      ))}
                      <td>{total === 0 ? '—' : `${Math.round((all.picks / total) * 100)}%`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </div>
        );
      })}
    </section>
  );
}

function Kpi({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      <div className="kpi-note">{note}</div>
    </div>
  );
}

function ChartCard(props: { title: string; note: string; unit: string; totalLabel?: string; values: { day: string; value: number }[] }) {
  const total = props.values.reduce((s, v) => s + v.value, 0);
  return (
    <section className="admin-card">
      <div className="chart-head">
        <h2>{props.title}</h2>
        <span className="chart-total">
          期間の合計{props.totalLabel ? `（${props.totalLabel}）` : ''} <strong>{total}</strong>
          {props.unit}
        </span>
      </div>
      <p className="hint">{props.note}</p>
      <BarChart data={props.values} unit={props.unit} label={props.title} />
    </section>
  );
}

function KeyForm({ wrong, onSubmit }: { wrong: boolean; onSubmit: (key: string) => void }) {
  const [value, setValue] = useState('');
  return (
    <form
      className="admin key-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) onSubmit(value.trim());
      }}
    >
      <h1>DELIPAKE 管理ページ</h1>
      <p className="hint">鍵（STATS_KEY）を入れてください。この端末に保存し、次からは入れずに開けます。</p>
      <input type="password" value={value} onChange={(e) => setValue(e.target.value)} placeholder="鍵" autoComplete="current-password" aria-label="鍵" />
      {wrong && <p className="admin-error">鍵が違います。</p>}
      <button className="primary" type="submit" disabled={!value.trim()}>
        開く
      </button>
    </form>
  );
}
