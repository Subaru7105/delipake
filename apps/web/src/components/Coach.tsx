import type { GameState, PlayerId } from '@delipake/core';
import { useEffect, useRef, useState } from 'react';

/**
 * 初めて遊ぶ人への操作の案内。自分の手番の間だけ、盤面の下側に1つずつ出す。
 * 進み具合は端末に保存し、一度最後まで見る（または「案内をとじる」）と出さない。
 *
 * 0 つなぐ → 1 向き → 2 手番終了 →（次の自分の手番で）3 切る → 4 おしまい
 */
const STORAGE_KEY = 'delipake.coach.v1';
const DONE = 4;

const STEPS: readonly { title: string; body: string; next?: boolean }[] = [
  { title: '線をつなぐ', body: '点から隣の点へ、指でなぞってみましょう。線がつながる予定になります' },
  { title: '進む方向を選ぶ', body: '下のスティックで、パケットが進む向きを選びます（他の人には見えません）', next: true },
  { title: '手番を終える', body: '「手番終了（確定）」で決まります。全員の番が終わると、全員が1マス進みます' },
  { title: '線を切る', body: '線をタップすると「✂ 切る」が出ます。相手の通り道を切ることもできます', next: true },
];

function loadStage(): number {
  try {
    const v = Number(localStorage.getItem(STORAGE_KEY));
    return Number.isInteger(v) && v >= 0 && v <= DONE ? v : 0;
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
  const removing = game.phase === 'edit' && game.turnEdits.remove !== null;
  const aim = me ? game.plans[me] : undefined;

  // 向きの案内は、案内に入った時点の向きから変えたら進める（先に記録してから下で比べる）
  const aimAtStart = useRef(aim);
  useEffect(() => {
    aimAtStart.current = aim;
  }, [stage]); // eslint-disable-line react-hooks/exhaustive-deps

  // 手番の中で条件を満たしたら次へ
  useEffect(() => {
    if (!canEdit) return;
    if (stage === 0 && adds > 0) setStage(1);
    else if (stage === 1 && aim !== aimAtStart.current) setStage(2);
    else if (stage === 3 && removing) setStage(DONE);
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
    if (stage === 1 || stage === 2) setStage(3);
    else if (stage === 3) setStage(DONE);
  });

  if (!canEdit || stage >= DONE) return null;
  const step = STEPS[stage]!;
  return (
    <div className="coach" role="status" aria-live="polite">
      <p className="coach-body">
        <span className="coach-step">
          案内 {stage + 1}/{STEPS.length}
        </span>
        <b className="coach-title">{step.title}</b>
        {step.body}
      </p>
      <div className="coach-actions">
        {step.next && (
          <button className="coach-next" onClick={() => setStage(stage === 1 ? 2 : DONE)}>
            わかった
          </button>
        )}
        <button className="coach-close" onClick={() => setStage(DONE)} aria-label="案内をとじる">
          とじる
        </button>
      </div>
    </div>
  );
}
