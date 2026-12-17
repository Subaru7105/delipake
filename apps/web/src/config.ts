/**
 * ビルド時の設定（Vite の環境変数）。
 *
 * - VITE_ONLINE=off … オンライン対戦を無効化する（静的ホスティングのみでローカル対戦を公開する場合）
 * - VITE_WS_URL     … オンライン対戦サーバーの WebSocket URL（例: wss://example.com/ws）。
 *                     未指定なら同じオリジンの /ws に接続する。
 */
export const ONLINE_ENABLED = import.meta.env.VITE_ONLINE !== 'off';

export const WS_URL_OVERRIDE = import.meta.env.VITE_WS_URL?.trim() || null;
