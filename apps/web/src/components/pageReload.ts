import { useEffect } from 'react';

/**
 * 引っぱって更新（ページを下へ引くと再読み込み）の切り替えと、試合中の再読み込みボタンの処理。
 * - ふだん（タイトルなど）は、ブラウザの「引っぱって更新」をそのまま使える
 * - 試合中とチュートリアルは、盤面をなぞる指で更新されないよう止める（html に no-pull を付ける）
 */
export function useNoPullToRefresh(): void {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('no-pull');
    return () => root.classList.remove('no-pull');
  }, []);
}

const RESUME_KEY = 'delipake.reloadResume';

/** 試合中の再読み込みボタン：読み込み直したあと、タイトルを挟まずに試合へ戻れるよう印を付けてから読み込み直す */
export function reloadPage(): void {
  try {
    sessionStorage.setItem(RESUME_KEY, '1');
  } catch {
    // 印を残せなくても、タイトルの「続きから」で戻れる
  }
  location.reload();
}

/** 再読み込みボタンで読み込み直した直後なら true（印は一度読んだら消す） */
export function takeReloadResume(): boolean {
  try {
    const v = sessionStorage.getItem(RESUME_KEY) === '1';
    sessionStorage.removeItem(RESUME_KEY);
    return v;
  } catch {
    return false;
  }
}
