import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { WS_PATH, createGameServer } from './server.js';
import { createDiscordNotifier, ErrorLog, ErrorMonitor, isDiscordWebhook } from './errors.js';
import { UserStore } from './store.js';

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? '0.0.0.0';
// 既定では apps/web/dist を配信する（src からでも dist からでも同じ相対位置）
const webRoot = process.env.WEB_ROOT ?? fileURLToPath(new URL('../../web/dist/', import.meta.url));

// リバースプロキシ（ホスティングの入口など）の後ろで動かすときは TRUST_PROXY=1
const trustProxy = process.env.TRUST_PROXY === '1';

// アカウントの保存先（SQLite のファイル）。Fly.io ではボリュームを /data に付けて DATA_DIR=/data にする
const dataDir = process.env.DATA_DIR ?? fileURLToPath(new URL('../data/', import.meta.url));
const store = new UserStore(join(dataDir, 'delipake.db'));
// /api/stats（アクティブユーザー数）を見る鍵。設定しなければ /api/stats は使えない
const statsKey = process.env.STATS_KEY;
/** 開発者のアカウントのユーザID（カンマ区切り。プロフィールの顔の絵が黒い段ボールになる） */
const devUserIds = (process.env.DEV_USER_IDS ?? '').split(',').map((s) => s.trim()).filter((s) => /^\d{8}$/.test(s));

// エラーの記録（同じファイルの errors 表）と、Discord への通知（ALERT_WEBHOOK_URL に Webhook の URL を設定したときだけ）
const webhook = process.env.ALERT_WEBHOOK_URL ?? '';
if (webhook && !isDiscordWebhook(webhook)) console.error('ALERT_WEBHOOK_URL is not a Discord webhook URL; notifications are off');
const errors = new ErrorMonitor(
  new ErrorLog(join(dataDir, 'delipake.db')),
  isDiscordWebhook(webhook) ? createDiscordNotifier(webhook) : null,
);

// 取りこぼした例外も記録する。投げっぱなしの例外は状態が壊れているかもしれないので、知らせてから終了する（Fly.io が起動し直す）
process.on('uncaughtException', (e) => {
  void errors
    .reportServer(e, 'uncaught exception')
    .finally(() => process.exit(1));
  setTimeout(() => process.exit(1), 3000).unref();
});
process.on('unhandledRejection', (e) => {
  void errors.reportServer(e, 'unhandled rejection');
});

// 試合をしていないルームを閉じるまでの時間（E2E テストで短くする。ふだんは指定しない）
const lobbyMs = Number(process.env.LOBBY_MS);
const room = Number.isFinite(lobbyMs) && lobbyMs > 0 ? { lobbyMs } : undefined;

// 常駐CPUの数（公開の部屋を開いたり入ったりして、オンラインをにぎやかにする）。0 で止める（E2E テストなど）
const residentCount = Number(process.env.RESIDENT_BOTS ?? 8);
const residents = Number.isFinite(residentCount) && residentCount > 0 ? { count: residentCount } : undefined;

const { http } = createGameServer({
  ...(existsSync(webRoot) ? { webRoot } : {}),
  trustProxy,
  store,
  errors,
  devUserIds,
  ...(statsKey ? { statsKey } : {}),
  ...(room ? { room } : {}),
  ...(residents ? { residents } : {}),
});

http.listen(port, host, () => {
  console.log(`DELIPAKE server listening on http://${host}:${port} (ws: ${WS_PATH})`);
  if (!existsSync(webRoot)) console.log(`web client not found at ${webRoot}; serving WebSocket only`);
});

const shutdown = () => {
  http.close(() => {
    store.close();
    errors.log.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
