/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ONLINE?: string;
  readonly VITE_WS_URL?: string;
}

/** 画面の版（ビルドした日時。vite.config.ts の define で埋め込む）。エラーの報告に付ける */
declare const __APP_VERSION__: string;

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
