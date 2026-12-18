import { useEffect, useState } from 'react';

/**
 * 実行フェーズのフレームを stepMs ごとに1つずつ再生する。
 * key が変わると startAt から再生し直す（途中参加・再接続では途中から）。
 */
export function usePlayback(key: string | null, frames: readonly unknown[], stepMs: number, startAt = 0): number {
  const [state, setState] = useState<{ key: string | null; played: number }>({ key, played: startAt });
  const played = state.key === key ? state.played : startAt;

  useEffect(() => {
    if (key === null || played >= frames.length) return;
    const id = setTimeout(() => setState({ key, played: played + 1 }), stepMs);
    return () => clearTimeout(id);
  }, [key, played, frames.length, stepMs]);

  return Math.min(played, frames.length);
}

/** 期限までの残り時間を 100ms ごとに更新する */
export function useCountdown(deadline: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadline === null) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, [deadline]);
  return deadline === null ? null : Math.max(0, deadline - now);
}
