import { EMPTY_BUILD, type PlayerId, type Point, type RaceBuild, type RaceState } from '@delipake/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Slot } from '../geometry';
import {
  cancelAddsBuild,
  drawBuild,
  recycleAllBuild,
  recycleBuild,
  trapBuild,
  type DraftResult,
} from './draft';

/**
 * 構築の下書き（つなぐ・回収・トラップ）と、元に戻す／やり直しの履歴。CPU対戦とオンライン対戦で共通。
 * resetKey が変わる（フェーズやターンが替わる）と空に戻る。onChange は下書きが変わるたびに呼ぶ（オンラインでは送信）。
 */
export function useBuildDraft(
  race: RaceState | null,
  me: PlayerId,
  canBuild: boolean,
  resetKey: string,
  onChange?: (build: RaceBuild) => void,
) {
  const [build, setBuild] = useState<RaceBuild>(EMPTY_BUILD);
  const [history, setHistory] = useState<{ past: RaceBuild[]; future: RaceBuild[] }>({ past: [], future: [] });
  const [notice, setNotice] = useState<string | null>(null);
  const buildRef = useRef(build);
  buildRef.current = build;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    setBuild(EMPTY_BUILD);
    setHistory({ past: [], future: [] });
    setNotice(null);
  }, [resetKey]);

  const replace = useCallback((next: RaceBuild) => {
    setBuild(next);
    onChangeRef.current?.(next);
  }, []);

  const apply = useCallback(
    (edit: (race: RaceState, build: RaceBuild) => DraftResult) => {
      if (!race || !canBuild) return;
      const cur = buildRef.current;
      const r = edit(race, cur);
      if (!r.ok) {
        setNotice(r.notice);
        return;
      }
      setHistory((h) => ({ past: [...h.past, cur], future: [] }));
      setNotice(null);
      replace(r.next);
    },
    [race, canBuild, replace],
  );

  const draw = useCallback((slot: Slot) => apply((r, b) => drawBuild(r, me, b, slot)), [apply, me]);
  const recycle = useCallback((slot: Slot) => apply((r, b) => recycleBuild(r, me, b, slot)), [apply, me]);
  const recycleAll = useCallback(() => apply((r, b) => recycleAllBuild(r, me, b)), [apply, me]);
  const cancelAdds = useCallback(() => apply((_, b) => cancelAddsBuild(b)), [apply]);
  const trap = useCallback((at: Point) => apply((r, b) => trapBuild(r, me, b, at)), [apply, me]);

  const undo =
    canBuild && history.past.length > 0
      ? () => {
          setHistory((h) => ({ past: h.past.slice(0, -1), future: [build, ...h.future] }));
          replace(history.past.at(-1)!);
        }
      : null;
  const redo =
    canBuild && history.future.length > 0
      ? () => {
          setHistory((h) => ({ past: [...h.past, build], future: h.future.slice(1) }));
          replace(history.future[0]!);
        }
      : null;

  return { build, buildRef, notice, setNotice, draw, recycle, recycleAll, cancelAdds, trap, undo, redo };
}
