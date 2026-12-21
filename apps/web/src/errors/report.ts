/**
 * 画面で起きたエラーを、ゲームサーバー（POST /api/errors）へ知らせる。
 * 利用者が報告しなくても、開発者が異常に気づけるようにする（サーバーが記録し、Discord に知らせる）。
 *
 * - 送るのは、文言・スタック・画面の場所（クエリ・ハッシュは除く）・ブラウザの種類・画面の版だけ。端末の鍵や名前は送らない
 * - 1回の表示で送るのは MAX_REPORTS 件まで。同じエラーは1回だけ
 * - ブラウザの拡張機能など、ゲームと関係ないものは送らない
 */

/** 1回の表示（読み込み）で送る上限 */
export const MAX_REPORTS = 5;

/** ゲームと関係ない・直しようのないエラー（送らない） */
const IGNORED = [
  /^Script error\.?$/i, // 別のオリジンのスクリプト（拡張機能など）。中身がわからない
  /ResizeObserver loop/i, // ブラウザの既知の警告で、害はない
  /^Load failed$/i, // 通信が切れたときの fetch（オンライン対戦はつなぎ直す）
  /^Failed to fetch$/i,
  /^NetworkError/i,
  /window\.ethereum/, // iPhone の Brave などが自分で差し込む暗号資産ウォレットの処理（このゲームとは関係ない）
];
const EXTENSION_URL = /(chrome|moz|safari(-web)?)-extension:\/\//;

export interface ClientErrorReport {
  readonly message: string;
  readonly stack?: string;
  readonly path: string;
  readonly ua: string;
  readonly version: string;
}

/** 送るかどうか（関係ないものを除く） */
export function shouldReport(message: string, stack = ''): boolean {
  if (!message.trim()) return false;
  if (IGNORED.some((re) => re.test(message.trim()))) return false;
  if (EXTENSION_URL.test(stack)) return false;
  return true;
}

/** 投げられたもの（Error でないものも）から、送る中身を作る */
export function toReport(thrown: unknown, fallbackMessage: string, version: string, location: Pick<Location, 'pathname'>, ua: string): ClientErrorReport {
  const err = thrown instanceof Error ? thrown : null;
  const message = err ? `${err.name}: ${err.message}` : typeof thrown === 'string' ? thrown : fallbackMessage;
  return {
    message: message.slice(0, 500),
    ...(err?.stack ? { stack: err.stack.slice(0, 4000) } : {}),
    path: location.pathname.slice(0, 200),
    ua: ua.slice(0, 300),
    version,
  };
}

/**
 * エラーを見張り始める（ゲームサーバーのあるサイトで、起動時に1回呼ぶ）。
 * send は送り方（テストで差し替える）
 */
export function installErrorReporting(
  version: string,
  send: (report: ClientErrorReport) => void = sendToServer,
  target: Pick<Window, 'addEventListener'> = window,
): void {
  const sent = new Set<string>();
  const report = (thrown: unknown, fallback: string) => {
    if (sent.size >= MAX_REPORTS) return;
    const r = toReport(thrown, fallback, version, location, navigator.userAgent);
    if (!shouldReport(r.message, r.stack)) return;
    const key = `${r.message}\n${r.stack?.split('\n')[1] ?? ''}`;
    if (sent.has(key)) return;
    sent.add(key);
    try {
      send(r);
    } catch {
      // 送れなくても、遊ぶのには影響させない
    }
  };
  target.addEventListener('error', (e) => {
    const ev = e as ErrorEvent;
    // 画像などの読み込み失敗（ErrorEvent でない）は送らない
    if (!(ev instanceof ErrorEvent)) return;
    report(ev.error ?? ev.message, ev.message || 'Unknown error');
  });
  target.addEventListener('unhandledrejection', (e) => {
    report((e as PromiseRejectionEvent).reason, 'Unhandled promise rejection');
  });
}

function sendToServer(report: ClientErrorReport): void {
  // ページを離れる直前でも届くように keepalive で送る（返事は待たない）
  void fetch('/api/errors', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(report),
    keepalive: true,
  }).catch(() => {});
}
