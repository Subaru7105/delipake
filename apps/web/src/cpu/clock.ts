import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 一時停止できる時計。止めている間は進まない（再開すると止めた時刻から続く）。
 * CPU対戦の時間（構築・ルート決定の残り時間など）はこの時計で測る。
 */
export function usePausableClock() {
  const [paused, setPaused] = useState(false);
  const pausedTotal = useRef(0);
  const pausedAt = useRef<number | null>(null);
  const now = useCallback(() => (pausedAt.current ?? Date.now()) - pausedTotal.current, []);
  const setPause = useCallback((on: boolean) => {
    if (on && pausedAt.current === null) pausedAt.current = Date.now();
    if (!on && pausedAt.current !== null) {
      pausedTotal.current += Date.now() - pausedAt.current;
      pausedAt.current = null;
    }
    setPaused(on);
  }, []);
  return { paused, now, setPause };
}

/** running の間、100ms ごとに再描画する（残り時間の表示用） */
export function useTicker(running: boolean) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setTick((t) => t + 1), 100);
    return () => clearInterval(id);
  }, [running]);
}
