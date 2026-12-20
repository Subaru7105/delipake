import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { WS_PATH, createGameServer } from './server.js';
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

const { http } = createGameServer({ ...(existsSync(webRoot) ? { webRoot } : {}), trustProxy, store, ...(statsKey ? { statsKey } : {}) });

http.listen(port, host, () => {
  console.log(`DELIPAKE server listening on http://${host}:${port} (ws: ${WS_PATH})`);
  if (!existsSync(webRoot)) console.log(`web client not found at ${webRoot}; serving WebSocket only`);
});

const shutdown = () => {
  http.close(() => {
    store.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
