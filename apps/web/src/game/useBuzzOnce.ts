import { useEffect, useRef } from 'react';

/** when が true になったとき、key ごとに1回だけ端末を振動させる（振動に対応しない端末では何もしない） */
export function useBuzzOnce(when: boolean, key: string, pattern: number[]) {
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!when || done.current === key) return;
    done.current = key;
    navigator.vibrate?.(pattern);
  }, [when, key, pattern]);
}
