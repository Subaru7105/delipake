import { defineConfig, devices } from '@playwright/test';

/**
 * 本物のブラウザで、本番用にビルドした Web クライアントを開く E2E テスト（`npm run e2e`）。
 * Vercel と同じく CPU 対戦だけのビルド（VITE_ONLINE=off）を dist-e2e に作り、vite preview で配信する。
 * オンライン対戦のテスト（online.e2e.ts）用に、オンライン対戦ありのビルドを dist-e2e-online に作り、
 * ゲームサーバー（apps/server）に配信させる（同じオリジンの /ws に WebSocket でつなぐ）。
 * 手元では入っている Google Chrome を使い、CI では Playwright の Chromium を使う。
 */
const PORT = 4173;
/** オンライン対戦のテスト用のゲームサーバー */
export const ONLINE_PORT = 4174;

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  timeout: 60_000,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    ...(process.env.CI ? {} : { channel: 'chrome' }),
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'], ...(process.env.CI ? {} : { channel: 'chrome' }) } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], ...(process.env.CI ? {} : { channel: 'chrome' }) } },
  ],
  webServer: [
    {
      command: `npx vite build --outDir dist-e2e && npx vite preview --outDir dist-e2e --port ${PORT} --strictPort`,
      env: { VITE_ONLINE: 'off' },
      url: `http://localhost:${PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: `npx vite build --outDir dist-e2e-online && npx tsx ../server/src/index.ts`,
      // アカウントの保存先は、テスト用の場所にする（開発用・本番用のデータと混ぜない）
      env: { VITE_ONLINE: 'on', PORT: String(ONLINE_PORT), HOST: '127.0.0.1', WEB_ROOT: 'dist-e2e-online', DATA_DIR: 'e2e-data', RESIDENT_BOTS: '0' },
      url: `http://localhost:${ONLINE_PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
