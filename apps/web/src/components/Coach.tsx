import type { GameState, PlayerId } from '@delipake/core';
import { useEffect, useRef, useState } from 'react';
import {
  COACH_DONE,
  COACH_STEPS,
  coachAcknowledge,
  coachAfterEdit,
  coachAfterTurn,
  parseCoachStage,
} from '../game/coach';

/**
 * 初めて遊ぶ人への操作の案内。自分の手番の間だけ、盤面とスティックの間に1つずつ出す。
 * 進み具合は端末に保存し、一度最後まで見る（または「とじる」）と出さない。進み方の決まりは game/coach.ts。
 */
const STORAGE_KEY = 'delipake.coach.v1';

function loadStage(): number {
  try {
    return parseCoachStage(localStorage.getItem(STORAGE_KEY));
  } catch {
    return 0;
  }
}

function saveStage(stage: number) {
  try {
    localStorage.setItem(STORAGE_KEY, String(stage));
  } catch {
    // 保存できない環境（プライベートモードなど）では、この画面の間だけ覚えておく
  }
}

/** 案内を最初から出し直す（タイトル画面から使う） */
export function resetCoach() {
  saveStage(0);
}

export function Coach({ game, me, canEdit }: { game: GameState; me: PlayerId | null; canEdit: boolean }) {
  const [stage, setStageState] = useState(loadStage);
  const setStage = (next: number) => {
    saveStage(next);
    setStageState(next);
  };

  const adds = game.phase === 'edit' ? game.turnEdits.adds.length : 0;
  const removing = game.phase === 'edit' && game.turnEdits.removes.length > 0;
  const aim = me ? game.plans[me] : undefined;

  // 向きの案内は、案内に入った時点の向きから変えたら進める（先に記録してから下で比べる）
  const aimAtStart = useRef(aim);
  useEffect(() => {
    aimAtStart.current = aim;
  }, [stage]); // eslint-disable-line react-hooks/exhaustive-deps

  // 手番の中で条件を満たしたら次へ
  useEffect(() => {
    if (!canEdit) return;
    const next = coachAfterEdit(stage, { adds, removing, aimChanged: aim !== aimAtStart.current });
    if (next !== stage) setStage(next);
  });

  // 自分の手番が終わったら：向き・手番終了の案内の途中なら次の手番で「切る」へ、「切る」の案内ならおしまい。
  // 一時停止でも操作できなくなるので、操作できた手番から別の手番に移ったことで判定する
  const turnKey = `${game.round}-${game.turnIndex}-${game.phase}`;
  const editedTurn = useRef<string | null>(null);
  useEffect(() => {
    if (canEdit) {
      editedTurn.current = turnKey;
      return;
    }
    if (editedTurn.current === null || editedTurn.current === turnKey) return;
    editedTurn.current = null;
    const next = coachAfterTurn(stage);
    if (next !== stage) setStage(next);
  });

  if (!canEdit || stage >= COACH_DONE) return null;
  const step = COACH_STEPS[stage]!;
  return (
    <div className="coach" role="status" aria-live="polite">
      <p className="coach-body">
        <span className="coach-step">
          案内 {stage + 1}/{COACH_STEPS.length}
        </span>
        <b className="coach-title">{step.title}</b>
        {step.body}
      </p>
      <div className="coach-actions">
        {step.next && (
          <button className="coach-next" onClick={() => setStage(coachAcknowledge(stage))}>
            わかった
          </button>
        )}
        <button className="coach-close" onClick={() => setStage(COACH_DONE)} aria-label="案内をとじる">
          とじる
        </button>
      </div>
    </div>
  );
}
