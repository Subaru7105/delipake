import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ONLINE_ENABLED } from './config';
import { installErrorReporting } from './errors/report';
import './styles.css';

// 再読み込みしても、ブラウザに前のスクロール位置を戻させない（いつも一番上から表示する）
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
window.scrollTo(0, 0);

// 画面で起きたエラーをゲームサーバーへ知らせる（サーバーのない CPU 対戦だけのサイトでは送らない）
if (ONLINE_ENABLED) installErrorReporting(__APP_VERSION__);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
