import { TIMING } from '@delipake/protocol';
import { useEffect, useMemo, useRef, useState } from 'react';
import { packetsAt, trapsAt, virusesAt } from '../race/controller';
import { RaceBoard } from '../race/RaceBoard';
import { PLAYER_STYLES } from '../theme';
import { simulateDemoMatch, type DemoTurn } from './demoMatch';

/** 1歩の間（対戦と同じ速さ） */
const STEP_MS = TIMING.stepMs;
/** ターンの最初（線と道が出た盤面）を見せておく時間 */
const TURN_LEAD_MS = 900;
/** 実行が終わってから次のターンまで */
const SETTLE_MS = 700;
/** 試合が終わってから、次の試合を作り直すまで */
const END_HOLD_MS = 3000;
/** タイトルの最初の表示を待ってから試合を作る */
const CREATE_DELAY_MS = 400;

const PLAYERS = PLAYER_STYLES.slice(0, 4).map((p) => p.id);
const noop = () => {};

const reducedMotion = (): boolean => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

/**
 * タイトル画面のいちばん下で、CPUどうしの試合（盤面だけ）を自動で流す。
 * 試合はその場で作るので毎回ちがう。画面の外にあるとき・別のタブのときは止める。
 * 動きを減らす設定の端末（Windows の「アニメーション効果」オフなど）では、勝手には動かさず、
 * 試合の終わりの盤面を止めた絵で出して「▶ 再生」を置く（押したら流す）。
 */
export function TitleReplay() {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useMemo(reducedMotion, []);
  // 動きを減らす設定の端末では、押されるまで止めておく
  const [playing, setPlaying] = useState(() => !reducedMotion());
  const [round, setRound] = useState(0);
  const [match, setMatch] = useState<readonly DemoTurn[] | null>(null);
  const [pos, setPos] = useState({ turn: 0, played: 0 });
  const [visible, setVisible] = useState(false);

  // 試合を作る（最初はタイトルが出てから少し待つ）
  useEffect(() => {
    const id = setTimeout(
      () => {
        const turns = simulateDemoMatch(PLAYERS, Math.floor(Math.random() * 2 ** 31));
        setMatch(turns.length > 0 ? turns : null);
        setPos({ turn: 0, played: 0 });
      },
      round === 0 ? CREATE_DELAY_MS : 0,
    );
    return () => clearTimeout(id);
  }, [round]);

  // 画面に見えている間だけ動かす
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    let inView = false;
    const update = () => setVisible(inView && !document.hidden);
    const io = new IntersectionObserver((entries) => {
      inView = entries.some((e) => e.isIntersecting);
      update();
    });
    io.observe(el);
    document.addEventListener('visibilitychange', update);
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  // 1歩ずつ進める
  useEffect(() => {
    if (!match || !visible || !playing) return;
    const turn = match[pos.turn]!;
    let delay: number;
    let step: () => void;
    if (pos.played < turn.frames.length) {
      delay = pos.played === 0 ? TURN_LEAD_MS : STEP_MS;
      step = () => setPos({ turn: pos.turn, played: pos.played + 1 });
    } else if (pos.turn + 1 < match.length) {
      delay = SETTLE_MS;
      step = () => setPos({ turn: pos.turn + 1, played: 0 });
    } else {
      delay = END_HOLD_MS;
      step = () => setRound((r) => r + 1);
    }
    const id = setTimeout(step, delay);
    return () => clearTimeout(id);
  }, [match, pos, visible, playing]);

  const last = match ? match.length - 1 : 0;
  const shown = match ? (playing ? pos : { turn: last, played: match[last]!.frames.length }) : null;
  const turn = match && shown ? match[shown.turn]! : null;
  const executing = !!turn && !!shown && shown.played < turn.frames.length;

  return (
    <section className="title-replay" ref={ref} aria-label="CPUどうしの対戦（デモ）">
      <div className="title-replay-head">
        <span className="title-replay-tag" aria-hidden="true">
          DEMO
        </span>
        <span aria-hidden="true">CPUどうしの対戦</span>
        {reduced && !playing && match && (
          <button
            className="small title-replay-play"
            onClick={() => {
              setPos({ turn: 0, played: 0 });
              setPlaying(true);
            }}
          >
            ▶ 再生
          </button>
        )}
        {turn && (
          <span className="title-replay-turn" aria-hidden="true">
            ターン {turn.base.turn}
          </span>
        )}
      </div>
      <div className="title-replay-board" aria-hidden="true">
        {turn && shown && (
          <RaceBoard
            key={round}
            race={turn.base}
            packets={packetsAt(turn.base, turn.frames, shown.played)}
            me={null}
            mode="view"
            build={null}
            route={null}
            routes={executing ? turn.routes : null}
            traps={trapsAt(turn.base, turn.frames, shown.played).traps}
            {...virusesProps(turn, shown.played)}
            onDraw={noop}
            onCancelAdds={noop}
            onTrap={noop}
            onRoute={noop}
          />
        )}
      </div>
    </section>
  );
}

function virusesProps(turn: DemoTurn, played: number) {
  const v = virusesAt(turn.base, turn.frames, played);
  return { viruses: v.viruses, infected: v.infected, shields: v.shields, shielded: v.shielded, signatures: v.signatures, signed: v.signed.map((s) => s.player) };
}
