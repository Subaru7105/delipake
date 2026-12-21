import { levelOf } from '@delipake/protocol';
import { useEffect, useState } from 'react';

/**
 * 経験値が増えるときの演出：バーを「もらう前」から「もらった後」まで伸ばす（数字も数え上げる）。
 * レベルが上がるときは、バーが満タンになってから0に戻り、続きが伸びる（levelOf で途中の値を出すので自然にそうなる）。
 * 動きを減らす設定の端末では、すぐ最後の値を出す。
 */

/** 伸ばす時間。増えた量が多いほど少し長く（レベルをまたぐと長め） */
export function xpAnimMs(from: number, to: number): number {
  const levels = levelOf(to).level - levelOf(from).level;
  return Math.min(2600, 900 + 600 * levels + Math.min(600, (to - from) * 8));
}

/** 進み具合 t（0〜1）のときの経験値。終わりに向けてゆっくりにする */
export function xpAt(from: number, to: number, t: number): number {
  const p = Math.min(1, Math.max(0, t));
  const eased = 1 - (1 - p) ** 3;
  return Math.round(from + (to - from) * eased);
}

const reducedMotion = (): boolean => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

/** from から to まで、表示する経験値を時間とともに増やす（delayMs 待ってから始める） */
export function useAnimatedXp(from: number, to: number, delayMs = 0): number {
  const [shown, setShown] = useState(() => (reducedMotion() ? to : from));
  useEffect(() => {
    if (to <= from || reducedMotion()) {
      setShown(to);
      return;
    }
    setShown(from);
    const ms = xpAnimMs(from, to);
    let raf = 0;
    let start = 0;
    const step = (time: number) => {
      if (!start) start = time;
      const t = (time - start) / ms;
      setShown(xpAt(from, to, t));
      if (t < 1) raf = requestAnimationFrame(step);
    };
    const timer = setTimeout(() => {
      raf = requestAnimationFrame(step);
    }, delayMs);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(raf);
    };
  }, [from, to, delayMs]);
  return shown;
}

// ---------- プロフィールで「前回見たときから」伸ばすための記録（端末ごと） ----------

const SEEN_KEY = 'delipake.xp-seen.v1';

/** 前にプロフィールで見たときの経験値（同じアカウントのときだけ。なければ null） */
export function loadSeenXp(userId: string, storage: Pick<Storage, 'getItem'> | null = safeStorage()): number | null {
  try {
    const saved = JSON.parse(storage?.getItem(SEEN_KEY) ?? 'null') as { userId?: unknown; xp?: unknown } | null;
    if (!saved || saved.userId !== userId || typeof saved.xp !== 'number' || !Number.isFinite(saved.xp)) return null;
    return saved.xp;
  } catch {
    return null;
  }
}

export function saveSeenXp(userId: string, xp: number, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try {
    storage?.setItem(SEEN_KEY, JSON.stringify({ userId, xp }));
  } catch {
    // 保存できない環境では、毎回伸ばさずに表示するだけ
  }
}

/** プロフィールで伸ばし始める値：前回見た値が今より少なければそこから、なければ（初めて・別のアカウント）今の値 */
export function xpStartFor(seen: number | null, now: number): number {
  return seen !== null && seen < now ? seen : now;
}

function safeStorage(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}
