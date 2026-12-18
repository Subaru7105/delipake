import {
  checkpointsOf,
  findRaceEdge,
  hasOwnLayer,
  isFinished,
  placedCount,
  raceStock,
  stockAfter,
  type PlayerId,
  type RaceState,
} from '@delipake/core';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PauseOverlay } from '../components/game/PauseOverlay';
import { ResultPanel } from '../components/game/ResultPanel';
import { TurnTimer, WARN_MS } from '../components/game/TurnTimer';
import { useBuzzOnce } from '../game/useBuzzOnce';
import { playerStyle } from '../theme';
import { checkpointsOnRoute } from './draft';
import { RaceBoard, type RaceBoardMode } from './RaceBoard';
import type { RaceController } from './useRaceGame';

const PHASES = [
  { id: 'build', label: '構築' },
  { id: 'route', label: 'ルート' },
  { id: 'execute', label: '実行' },
] as const;

export function RaceScreen({ ctl }: { ctl: RaceController }) {
  const { race, me, names } = ctl;
  const nameOf = useCallback((id: PlayerId) => names.get(id) ?? playerStyle(id).name, [names]);
  const executing = ctl.execution !== null;
  const finished = race.phase === 'finished' && !executing;
  const phase = executing ? 'execute' : race.phase;
  const mode: RaceBoardMode = ctl.finishedMe || ctl.pause?.paused ? 'view' : phase === 'build' ? 'build' : phase === 'route' ? 'route' : 'view';
  const color = playerStyle(me).color;

  // 自分のパケットが見える範囲から出そうになったら自動でスクロールする
  const myPos = ctl.packets.find((p) => p.player === me)?.position;
  const fx = myPos?.x ?? null;
  const fy = myPos?.y ?? null;
  const follow = useMemo(() => (fx !== null && fy !== null ? { x: fx, y: fy } : null), [fx, fy]);
  // ルートを描いている間は、道の先端を追いかける
  const head = phase === 'route' ? ctl.route.at(-1) : undefined;
  const hx = head?.x ?? null;
  const hy = head?.y ?? null;
  const followHead = useMemo(() => (hx !== null && hy !== null ? { x: hx, y: hy } : null), [hx, hy]);

  // 開始時の演出：ゴールまで流して見せてから戻る
  // （試合の最初の構築に入ったとき。再戦を含む）
  const [tourId, setTourId] = useState(0);
  const lastStep = useRef<string | null>(null);
  useEffect(() => {
    const step = `${race.turn}-${race.phase}`;
    if (step === '1-build' && lastStep.current !== step) setTourId((n) => n + 1);
    lastStep.current = step;
  }, [race.turn, race.phase]);
  const goal = checkpointsOf(race, me).at(-1)!;
  const tour = useMemo(
    () => (tourId > 0 && follow ? { id: tourId, goal, home: follow } : null),
    [tourId], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const lowTime = mode !== 'view' && ctl.remainingMs !== null && ctl.remainingMs > 0 && ctl.remainingMs <= WARN_MS;
  useBuzzOnce(lowTime, `low-${race.turn}-${phase}`, [120]);

  // キーボード：Ctrl+Z で元に戻す、Ctrl+Y（Ctrl+Shift+Z）でやり直す
  const { undo, redo } = ctl;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      const action = k === 'z' && !e.shiftKey ? undo : k === 'y' || (k === 'z' && e.shiftKey) ? redo : undefined;
      if (action === undefined) return;
      e.preventDefault();
      action?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  return (
    <div className="game race">
      <div className="head">
        <header className="topbar">
          <span className="logo">DELIPAKE</span>
          <span className="round compact" aria-label={`ターン ${race.turn}/${race.config.maxTurns}`}>
            T{race.turn}/{race.config.maxTurns}
          </span>
          {mode === 'build' && (
            <span className="history" role="group" aria-label="編集の履歴">
              <button disabled={!undo} onClick={() => undo?.()} title="元に戻す（Ctrl+Z）" aria-label="元に戻す">
                ↶<span className="history-text">戻す</span>
              </button>
              <button disabled={!redo} onClick={() => redo?.()} title="やり直す（Ctrl+Y）" aria-label="やり直す">
                ↷<span className="history-text">進む</span>
              </button>
            </span>
          )}
          {ctl.pause && !finished && (
            <button className="pause-btn" onClick={ctl.pause.toggle} title="一時停止" aria-label="一時停止">
              ⏸<span className="history-text">一時停止</span>
            </button>
          )}
        </header>
        {!finished && (
          <ol className="phase-steps" aria-label="ターンの流れ">
            {PHASES.map((p) => (
              <li key={p.id} className={p.id === phase ? 'now' : ''} aria-current={p.id === phase ? 'step' : undefined}>
                {p.label}
              </li>
            ))}
          </ol>
        )}
      </div>

      <div className="board-col">
        <div className="board-wrap">
          <RaceBoard
            race={race}
            packets={ctl.packets}
            me={me}
            mode={mode}
            build={phase === 'build' ? ctl.build : null}
            route={phase === 'build' ? null : executing ? (ctl.routes?.get(me) ?? null) : ctl.route}
            routes={ctl.routes}
            lost={phase === 'route' ? ctl.lost : null}
            onDraw={ctl.draw}
            onCut={ctl.cut}
            onRoute={ctl.setRoute}
            follow={phase === 'route' ? followHead : follow}
            tour={tour}
          />
        </div>
        {!finished && <PhasePanel ctl={ctl} phase={phase} color={color} />}
      </div>

      {ctl.pause?.paused && !finished && <PauseOverlay onResume={ctl.pause.toggle} onQuit={ctl.quit} />}

      <aside className="side">
        {finished ? (
          <ResultPanel
            ranking={race.ranking ?? []}
            nameOf={nameOf}
            me={me}
            onRestart={ctl.restart}
            waitingText={undefined}
            onQuit={ctl.quit}
          />
        ) : (
          <>
            {ctl.notice && <div className="message">{ctl.notice}</div>}
            <RacePlayerList race={race} nameOf={nameOf} me={me} />
          </>
        )}
      </aside>
    </div>
  );
}

/** 盤面の下：今のフェーズでできること・残り時間・ストック・ボタン */
function PhasePanel({ ctl, phase, color }: { ctl: RaceController; phase: string; color: string }) {
  const { race, me } = ctl;
  const timer = ctl.remainingMs !== null && <TurnTimer remainingMs={ctl.remainingMs} turnMs={ctl.phaseMs} color={color} />;

  if (ctl.finishedMe) {
    return (
      <div className="phase-panel">
        <p className="phase-title">ゴールしました！</p>
        <p className="hint">ほかの人のゴールを待っています。</p>
      </div>
    );
  }
  if (phase === 'execute') {
    return (
      <div className="phase-panel">
        <div className="phase-row">
          <p className="phase-title">実行</p>
          <span className="exec-count">
            {ctl.execution?.played ?? 0}/{ctl.execution?.total ?? 0} 歩
          </span>
        </div>
        <p className="route-info">全員が自分の道を同時に進んでいます</p>
        <p className="hint">点線はほかの人が選んだ道です。</p>
      </div>
    );
  }
  if (phase === 'build') {
    return (
      <div className="phase-panel">
        <div className="phase-row">
          <p className="phase-title">ルート構築</p>
          {timer}
        </div>
        <StockMeter race={race} me={me} ctl={ctl} />
        <p className="hint">
          点から隣の点へなぞるか、点と点の間をタップしてつなぐ。線をタップすると切れます（自分の線なら回収して再利用）。ほかの人の操作は締め切りまで見えません。
        </p>
        <button className="primary end-turn" onClick={ctl.ready}>
          準備OK（締め切る）
        </button>
      </div>
    );
  }
  // ルート決定
  const steps = ctl.route.length - 1;
  const hits = checkpointsOnRoute(race, me, ctl.route);
  const goalIndex = checkpointsOf(race, me).length - 1;
  return (
    <div className="phase-panel">
      <div className="phase-row">
        <p className="phase-title">ルート決定</p>
        {timer}
      </div>
      {ctl.lost.length > 0 && <p className="lost-note">✂ ほかの人に {ctl.lost.length} 本切られました（赤い点線）</p>}
      <p className="route-info">
        {steps === 0 ? (
          '自分のパケットから、線の上をなぞって道を描こう'
        ) : (
          <>
            <strong>{steps}</strong> 歩
            {hits.map((i) => (
              <span key={i} className="route-hit">{i === goalIndex ? 'GOAL！' : `地点${i + 1} ✓`}</span>
            ))}
          </>
        )}
      </p>
      <p className="hint">離しても、矢印の先から続けて描けます。道の途中の点を押すと、そこまで戻せます。</p>
      <div className="phase-buttons">
        <button onClick={ctl.clearRoute} disabled={steps === 0}>
          けす
        </button>
        <button className="primary" onClick={ctl.decide}>
          {steps === 0 ? 'ここで待つ' : 'この道で決定'}
        </button>
      </div>
    </div>
  );
}

/** 線のストック：手持ち（明るい）・盤面に置いている（暗い）・失った（×）。下書きを反映して数える */
function StockMeter({ race, me, ctl }: { race: RaceState; me: PlayerId; ctl: RaceController }) {
  const total = race.config.stock;
  const hand = Math.max(0, stockAfter(race, me, ctl.build));
  const cutsOthers = ctl.build.removes.filter(([a, b]) => {
    const e = findRaceEdge(race.edges, a, b);
    return !e || !hasOwnLayer(e, me);
  }).length;
  const spent = (race.spent[me] ?? 0) + cutsOthers;
  const placed = Math.max(0, total - hand - spent);
  const color = playerStyle(me).color;
  const pips = [
    ...Array.from({ length: hand }, () => 'hand'),
    ...Array.from({ length: placed }, () => 'placed'),
    ...Array.from({ length: spent }, () => 'spent'),
  ].slice(0, total);
  return (
    <div className="stock" aria-label={`線の手持ち ${hand}本、盤面 ${placed}本、失った ${spent}本`}>
      <span className="stock-pips" style={{ ['--pip' as string]: color }}>
        {pips.map((k, i) => (
          <span key={i} className={`pip ${k}`}>{k === 'spent' ? '×' : ''}</span>
        ))}
      </span>
      <span className="stock-text">
        手持ち <strong>{hand}</strong>
        <small>盤面 {placed}{spent > 0 ? `・失った ${spent}` : ''}</small>
      </span>
    </div>
  );
}

/** 参加者：進み具合（通った地点）と線の手持ち */
const RacePlayerList = memo(function RacePlayerList(props: {
  race: RaceState;
  nameOf: (id: PlayerId) => string;
  me: PlayerId;
}) {
  const { race, nameOf, me } = props;
  return (
    <ul className="players race-players">
      {race.players.map((id) => {
        const st = playerStyle(id);
        const packet = race.packets.find((p) => p.player === id)!;
        const done = isFinished(packet, race);
        const order = race.finishes.findIndex((f) => f.player === id);
        const course = checkpointsOf(race, id);
        return (
          <li key={id} className={done ? 'delivered' : ''}>
            <span className="chip" style={{ background: st.color }}>{st.symbol}</span>
            <span className="pname">
              {nameOf(id)}
              {id === me && <span className="you">あなた</span>}
            </span>
            <span className="progress" aria-label={`通った地点 ${packet.next}`}>
              {course.map((_, i) => (
                <span key={i} className={`cp ${packet.next > i ? 'done' : ''}`}>
                  {i === course.length - 1 ? 'G' : i + 1}
                </span>
              ))}
            </span>
            <span className="porder">
              {done ? `${order + 1}着` : `線 ${raceStock(race, id)}`}
              {!done && placedCount(race.edges, id) > 0 && <small>/{placedCount(race.edges, id)}</small>}
            </span>
          </li>
        );
      })}
    </ul>
  );
});
