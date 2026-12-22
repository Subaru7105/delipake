import { isSigner, suggestRaceTrap, type Point } from '@delipake/core';
import { lazy, Suspense, useState } from 'react';
import { draftTrap } from './draft';
import type { RaceController } from './controller';

/** くわしいルール（今までのチュートリアルのカード）は、開いたときに読み込む */
const RulesGuide = lazy(() => import('../components/RulesGuide').then((m) => ({ default: m.RulesGuide })));

/** 最初の構築で、まずつないでもらう線の本数 */
export const PRACTICE_LINES = 3;

export type PracticeStep = 'line' | 'trap' | 'ready' | 'route' | 'decide' | 'execute' | 'done' | null;

/**
 * 練習試合の、いまの課題。最初のターンだけ1つずつ案内し、2ターン目の構築で「基本はこれだけ」を出す。
 * 課題は盤面の下書きから決めるので、順番どおりでなくても（先に検問を置いても）先へ進める
 */
export function practiceStep(ctl: RaceController, phase: string): PracticeStep {
  if (!ctl.practice || ctl.finishedMe) return null;
  const { race } = ctl;
  if (race.turn === 1) {
    if (phase === 'build') {
      if (ctl.build.adds.length < PRACTICE_LINES) return 'line';
      if (!isSigner(race, ctl.me) && !draftTrap(race, ctl.me, ctl.build)) return 'trap';
      return 'ready';
    }
    if (phase === 'route') return ctl.route.length <= 1 ? 'route' : 'decide';
    if (phase === 'execute') return 'execute';
    return null;
  }
  return race.turn === 2 && phase === 'build' ? 'done' : null;
}

/** 検問の課題のとき、置くとよい点（相手が通りそうな点）を盤面で光らせる */
export function practiceHint(ctl: RaceController, step: PracticeStep): Point | null {
  return step === 'trap' ? suggestRaceTrap(ctl.race, ctl.me) : null;
}

const TEXTS: Record<Exclude<PracticeStep, 'done' | null>, { no: string; title: string; text: string }> = {
  line: {
    no: '1',
    title: '線をつなごう',
    text: `点から点へ指でなぞると、線がつながります。中継局 1（あなたの色の旗）のほうへ${PRACTICE_LINES}本以上つないでみよう。`,
  },
  trap: {
    no: '2',
    title: '検問を置こう',
    text: '光っている点をタップして、吹き出しの「🛡 検問を置く」を押そう。相手（ピンク）がそこを通ると、そのターンはそこで止まります。',
  },
  ready: {
    no: '3',
    title: '「準備OK」を押そう',
    text: '下の「準備OK」で構築を締め切ります。練習なので時間制限はありません。',
  },
  route: {
    no: '4',
    title: '進む道を描こう',
    text: '自分のコマから、線の上をなぞって進む道を描こう。相手の線も通れます。',
  },
  decide: {
    no: '5',
    title: '「この道で決定」を押そう',
    text: '道が描けたら、下の「この道で決定」を押そう。',
  },
  execute: {
    no: '6',
    title: '実行！',
    text: '全員が描いた道を同時に進みます。検問を踏んだ人は、そこで止まります。',
  },
};

/** 練習試合のコーチ：盤面の上に、いまの課題を1つだけ出す */
export function PracticeCoach({ step, onRules, onEnd }: { step: PracticeStep; onRules: () => void; onEnd: () => void }) {
  const [continued, setContinued] = useState(false);
  if (step === null) return null;
  if (step === 'done') {
    if (continued) return null;
    return (
      <div className="coach done" role="status">
        <p className="coach-title">基本はこれだけ！</p>
        <p className="coach-text">
          毎ターン「構築 → 決定 → 実行」をくり返して、中継局 1 → 2 → ゴールの順に、先に届けた人の勝ち。ウイルスや盾などは「くわしいルール」で見られます。
        </p>
        <div className="coach-buttons">
          <button className="primary" onClick={() => setContinued(true)}>
            このまま続ける
          </button>
          <button onClick={onRules}>くわしいルール</button>
          <button onClick={onEnd}>練習を終える</button>
        </div>
      </div>
    );
  }
  const t = TEXTS[step];
  return (
    <div className={`coach step-${step}`} role="status" aria-live="polite">
      <p className="coach-title">
        <span className="coach-no">{t.no}</span>
        {t.title}
      </p>
      <p className="coach-text">{t.text}</p>
    </div>
  );
}

/** 練習中に開く、くわしいルール（今までのカード） */
export function PracticeRules({ onClose }: { onClose: () => void }) {
  return (
    <div className="pause-overlay rules-overlay" role="dialog" aria-modal="true" aria-label="くわしいルール">
      <div className="rules-card">
        <header className="tutorial-head">
          <h2 className="title small">くわしいルール</h2>
          <button className="ghost" onClick={onClose}>
            練習にもどる
          </button>
        </header>
        <Suspense fallback={<p className="hint">読み込み中…</p>}>
          {/* 使命とターンの流れは最初の説明で見たので、「線をつなぐ」から */}
          <RulesGuide initial={2} />
        </Suspense>
      </div>
    </div>
  );
}
