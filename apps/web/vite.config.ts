import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const src = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** 開発中の WebSocket はゲームサーバー（apps/server）へ中継する */
const proxy = {
  '/ws': { target: `ws://localhost:${process.env.SERVER_PORT ?? 8787}`, ws: true },
  // アカウントの API（プロフィール・引継ぎ）
  '/api': { target: `http://localhost:${process.env.SERVER_PORT ?? 8787}` },
};

export default defineConfig({
  plugins: [react()],
  // 画面の版（ビルドした日時・UTC）。エラーの報告に付けて、どの版で起きたかわかるようにする
  define: { __APP_VERSION__: JSON.stringify(new Date().toISOString().slice(0, 16) + 'Z') },
  resolve: {
    // 共有パッケージはビルドせずソースを直接参照する（開発中の変更が即座に反映される）
    alias: {
      '@delipake/core': src('../../packages/core/src/index.ts'),
      '@delipake/protocol': src('../../packages/protocol/src/index.ts'),
    },
  },
  build: {
    rollupOptions: {
      // 管理ページ（/admin）は、ゲームサーバーのあるサイト（オンライン対戦あり）でだけ作る。数字はサーバーから読むため
      input: {
        main: src('index.html'),
        ...(process.env.VITE_ONLINE === 'off' ? {} : { admin: src('admin.html') }),
      },
    },
  },
  server: { proxy },
  preview: { proxy },
});
